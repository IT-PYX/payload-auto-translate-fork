import type { Payload } from 'payload'
import pg from 'pg'
const { Pool } = pg
import type {
  CollectionConfigOptions,
  FallbackRetryOptions,
  SchemaTranslationOptions,
  SlugChangeInfo,
  SlugTranslationOptions,
  TranslationJob,
} from '../types'
import {
  translateDocumentDetailed,
  mergePreservingExisting,
  buildLocalizedTextFieldPaths,
  type TranslationExtractionOptions,
} from '../engine/document-translator'
import { defaultSlugify } from '../engine/slugifier'
import { checkLibreTranslateHealth } from '../engine/libretranslate'
import { translateSchemaJSONLD } from '../engine/schema-translator'

/**
 * Fork 1.4.0 (§2): second loop guard for the afterChange hook.
 * The hook relies on `req.context.isAutoTranslating`, but Local-API
 * creates/updates with `context: { isAutoTranslating: true }` were PROVEN
 * (2026-11-16, CMS logs) to still enqueue jobs. This module-level set holds
 * the keys of docs currently being written by translateAndSaveSingleLocale;
 * the hook returns early while a doc's key is present. Keys are
 * `${entityType}:${slug}:${docId}:${targetLocale}`.
 */
export const inFlightTranslations = new Set<string>()

export function inFlightTranslationKey(
  entityType: 'collection' | 'global',
  slug: string,
  docId: string | number | undefined,
  locale: string,
): string {
  return `${entityType}:${slug}:${docId ?? 'global'}:${locale}`
}

export function isDocBeingTranslated(
  entityType: 'collection' | 'global',
  slug: string,
  docId?: string | number,
): boolean {
  const prefix = `${entityType}:${slug}:${docId ?? 'global'}:`
  for (const key of inFlightTranslations) {
    if (key.startsWith(prefix)) return true
  }
  return false
}

export interface QueueStats {
  queued: number
  active: number
  completed: number
  failed: number
  lastProcessedAt?: number
  lastError?: string
  persistent?: boolean
}

export interface TranslationQueueOptions {
  engineUrl?: string
  apiKey?: string
  concurrency?: number
  excludedFieldsMap?: Record<string, string[]>
  customFieldExclusions?: string[]
  customValueExclusions?: string[]
  customValuePatterns?: (string | RegExp)[]
  fallbackRetry?: FallbackRetryOptions
  slug?: SlugTranslationOptions
  schema?: SchemaTranslationOptions
  collections?: Record<string, boolean | CollectionConfigOptions>
  treatSourceMatchAsFallback?: boolean
  connectionString?: string
  sourceLocale?: string
  targetLocales?: string[]
  disablePersistentQueue?: boolean
  /**
   * Fork 1.4.0 (§2/§7): when true (default), a job that leaves any string
   * untranslated (engine echo / HTTP error / timeout) THROWS instead of
   * saving the source text into the target locale. The persistent queue
   * then retries with backoff and marks the job `failed` after maxAttempts.
   * Set false to restore the v1.3.3 behaviour (save source text as fallback).
   */
  failLoudly?: boolean
  /**
   * Fork 1.4.0 (§3/§7): when true (default), only fields that are
   * `localized: true` and text-like in the collection/global schema are
   * extracted and translated. When false, only the name-based rules apply.
   */
  schemaAwareFiltering?: boolean
  /**
   * Fork 1.4.0 (§4/§7): translate `layout` block fields. Default true.
   * When false, `layout` is excluded again (v1.3.3 behaviour).
   */
  translateLayoutBlocks?: boolean
}

export class TranslationQueue {
  private queue: TranslationJob[] = []
  private activeJobs = new Map<string, any>()
  private debounceTimers = new Map<string, NodeJS.Timeout>()
  private payload: Payload | null = null
  private engineUrl: string
  private apiKey?: string
  private excludedFieldsMap: Map<string, string[]> = new Map()
  private customFieldExclusions?: string[]
  private customValueExclusions?: string[]
  private customValuePatterns?: (string | RegExp)[]
  private fallbackRetry?: FallbackRetryOptions
  private slugOptions?: SlugTranslationOptions
  private schemaOptions?: SchemaTranslationOptions
  private collectionsConfig?: Record<string, boolean | CollectionConfigOptions>
  private treatSourceMatchAsFallback: boolean
  private concurrency: number
  private sourceLocale: string
  private targetLocales: string[]
  private pool: any | null = null
  private dbReady: Promise<void> | null = null
  // Fork 1.4.0 (§2/§3/§4/§7)
  private failLoudly: boolean
  private schemaAwareFiltering: boolean
  private translateLayoutBlocks: boolean
  // Fork 1.4.0 (§2) engine health gate state: cached probe result (30s)
  // plus a single recheck timer so jobs resume after the engine recovers.
  private engineHealthCache: { ok: boolean; error?: string; at: number } | null = null
  private engineDownLogged = false
  private healthRecheckTimer: NodeJS.Timeout | null = null

  public stats: QueueStats = {
    queued: 0,
    active: 0,
    completed: 0,
    failed: 0,
    persistent: false,
  }

  constructor(options: TranslationQueueOptions = {}) {
    this.engineUrl = options.engineUrl || 'http://127.0.0.1:5000'
    this.apiKey = options.apiKey
    this.concurrency = options.concurrency || 2
    this.customFieldExclusions = options.customFieldExclusions
    this.customValueExclusions = options.customValueExclusions
    this.customValuePatterns = options.customValuePatterns
    this.fallbackRetry = options.fallbackRetry
    this.slugOptions = options.slug
    this.schemaOptions = options.schema
    this.collectionsConfig = options.collections
    this.treatSourceMatchAsFallback = options.treatSourceMatchAsFallback ?? true
    this.failLoudly = options.failLoudly ?? true
    this.schemaAwareFiltering = options.schemaAwareFiltering ?? true
    this.translateLayoutBlocks = options.translateLayoutBlocks ?? true
    this.sourceLocale = options.sourceLocale || 'en'
    this.targetLocales = options.targetLocales || ['ru', 'uk']

    if (options.excludedFieldsMap) {
      for (const [key, fields] of Object.entries(options.excludedFieldsMap)) {
        this.excludedFieldsMap.set(key, fields)
      }
    }

    const connStr = options.connectionString || process.env.DATABASE_URL
    if (connStr && options.disablePersistentQueue !== true) {
      try {
        this.pool = new Pool({
          connectionString: connStr,
          max: 5,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 10000,
        })
        this.pool.on('error', (err: any) => {
          console.warn('[auto-translate] DB pool idle client error:', err.message)
        })
        this.stats.persistent = true
        this.dbReady = this.initDatabase()
      } catch (err: any) {
        console.warn('[auto-translate] Failed initializing pg pool for persistent queue:', err.message)
        this.pool = null
        this.stats.persistent = false
      }
    }
  }

  /**
   * Initializes the persistent queue schema and recovers any in-flight crashed tasks
   */
  private async initDatabase(): Promise<void> {
    if (!this.pool) return
    try {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS "_auto_translate_queue" (
          "id" SERIAL PRIMARY KEY,
          "job_key" VARCHAR(255) NOT NULL,
          "entity_type" VARCHAR(50) NOT NULL,
          "slug" VARCHAR(100) NOT NULL,
          "doc_id" VARCHAR(100) NOT NULL,
          "source_locale" VARCHAR(10) NOT NULL,
          "target_locale" VARCHAR(10) NOT NULL,
          "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
          "attempts" INT NOT NULL DEFAULT 0,
          "max_attempts" INT NOT NULL DEFAULT 3,
          "next_run_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "last_error" TEXT,
          "data" JSONB,
          "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "locked_at" TIMESTAMPTZ,
          CONSTRAINT "_auto_translate_queue_unique_task" UNIQUE ("entity_type", "slug", "doc_id", "target_locale")
        );
        CREATE INDEX IF NOT EXISTS "idx_auto_translate_queue_fetch" 
        ON "_auto_translate_queue" ("status", "next_run_at");
      `)

      // Crash recovery: resurrect any tasks left in 'processing' when server was interrupted
      const recovered = await this.pool.query(`
        UPDATE "_auto_translate_queue" 
        SET "status" = 'pending', "locked_at" = NULL 
        WHERE "status" = 'processing'
        RETURNING "id";
      `)

      if (recovered.rowCount && recovered.rowCount > 0) {
        console.log(`[auto-translate] 🔄 Resurrected ${recovered.rowCount} in-flight translation tasks after server restart.`)
      }
    } catch (err: any) {
      console.warn('[auto-translate] Could not initialize persistent queue table:', err.message)
    }
  }

  public setPayload(payload: Payload): void {
    this.payload = payload
    // If DB is ready, trigger background recovery and startup check
    if (this.pool) {
      if (this.dbReady) {
        this.dbReady.then(() => {
          this.processPersistentNext()
        })
      } else {
        this.processPersistentNext()
      }
    }
  }

  /**
   * Pushes a translation job with debouncing.
   * If PostgreSQL is configured, dispatches granular per-locale tasks to _auto_translate_queue.
   * Otherwise falls back safely to in-memory queue.
   */
  public add(job: TranslationJob): void {
    const jobKey = `${job.entityType}:${job.slug}:${job.docId || 'global'}`

    if (this.debounceTimers.has(jobKey)) {
      clearTimeout(this.debounceTimers.get(jobKey)!)
      this.debounceTimers.delete(jobKey)
    }

    const timer = setTimeout(async () => {
      this.debounceTimers.delete(jobKey)

      if (this.pool) {
        try {
          if (this.dbReady) await this.dbReady

          for (const targetLocale of job.targetLocales) {
            const taskKey = `${job.entityType}:${job.slug}:${job.docId || 'global'}:${targetLocale}`
            await this.pool.query(
              `
              INSERT INTO "_auto_translate_queue" 
                ("job_key", "entity_type", "slug", "doc_id", "source_locale", "target_locale", "status", "attempts", "next_run_at", "data", "updated_at")
              VALUES 
                ($1, $2, $3, $4, $5, $6, 'pending', 0, NOW(), $7, NOW())
              ON CONFLICT ("entity_type", "slug", "doc_id", "target_locale")
              DO UPDATE SET 
                "data" = EXCLUDED.data,
                "status" = 'pending',
                "attempts" = 0,
                "next_run_at" = NOW(),
                "updated_at" = NOW();
            `,
              [
                taskKey,
                job.entityType,
                job.slug,
                String(job.docId || 'global'),
                job.sourceLocale,
                targetLocale,
                JSON.stringify(job.data),
              ],
            )
          }

          this.processPersistentNext()
          return
        } catch (err: any) {
          console.warn('[auto-translate] Failed enqueueing to DB queue, falling back to memory queue:', err.message)
        }
      }

      // Memory Queue Fallback
      this.queue = this.queue.filter((j) => {
        const k = `${j.entityType}:${j.slug}:${j.docId || 'global'}`
        return k !== jobKey
      })
      this.queue.push(job)
      this.stats.queued = this.queue.length
      this.processMemoryNext()
    }, 1000)

    this.debounceTimers.set(jobKey, timer)
  }

  /**
   * Worker loop for PostgreSQL persistent queue
   */
  /**
   * Fork 1.4.0 (§2) engine health gate: probe the engine (cached 30s) before
   * picking up work. While it is down the job stays `pending` — its attempt
   * is NOT consumed and no source text is saved as a "translation". A single
   * 60s recheck timer resumes the queue once the engine recovers.
   */
  private async checkEngineHealthCached(): Promise<{ ok: boolean; error?: string }> {
    const now = Date.now()
    if (this.engineHealthCache && now - this.engineHealthCache.at < 30000) {
      return this.engineHealthCache
    }
    const health = await checkLibreTranslateHealth(this.engineUrl, this.apiKey)
    this.engineHealthCache = { ok: health.ok, error: health.error, at: now }
    return this.engineHealthCache
  }

  private async processPersistentNext(): Promise<void> {
    if (!this.pool || !this.payload) return
    if (this.activeJobs.size >= this.concurrency) return

    // Fork 1.4.0 (§2): engine health gate — see checkEngineHealthCached.
    const health = await this.checkEngineHealthCached()
    if (!health.ok) {
      if (!this.engineDownLogged) {
        console.error(
          `[auto-translate] Engine down (${health.error || 'unreachable'}) — pausing queue; jobs stay pending and will retry when the engine recovers.`,
        )
        this.engineDownLogged = true
      }
      if (!this.healthRecheckTimer) {
        this.healthRecheckTimer = setTimeout(() => {
          this.healthRecheckTimer = null
          void this.processPersistentNext()
        }, 60000)
        this.healthRecheckTimer.unref?.()
      }
      return
    }
    this.engineDownLogged = false

    try {
      const res = await this.pool.query(`
        UPDATE "_auto_translate_queue"
        SET "status" = 'processing', "locked_at" = NOW(), "attempts" = "attempts" + 1
        WHERE "id" = (
          SELECT "id" FROM "_auto_translate_queue"
          WHERE "status" = 'pending' AND "next_run_at" <= NOW()
          ORDER BY "id" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING *;
      `)

      if (!res.rows || res.rows.length === 0) {
        return
      }

      const task = res.rows[0]
      const taskKey = task.job_key || `${task.slug}:${task.doc_id}:${task.target_locale}`
      this.activeJobs.set(taskKey, task)
      this.stats.active = this.activeJobs.size

      // Execute asynchronously in background
      ;(async () => {
        try {
          await this.executeSingleLocaleTask(task)
          await this.pool.query(
            `UPDATE "_auto_translate_queue" SET "status" = 'completed', "updated_at" = NOW(), "last_error" = NULL WHERE "id" = $1`,
            [task.id],
          )
          this.stats.completed++
          this.stats.lastProcessedAt = Date.now()
        } catch (err: any) {
          console.error(`[auto-translate] Persistent task failed for ${taskKey}:`, err.message)
          const isFinal = task.attempts >= task.max_attempts
          await this.pool.query(
            `
            UPDATE "_auto_translate_queue" 
            SET "status" = $1, 
                "next_run_at" = NOW() + (INTERVAL '30 seconds' * "attempts"),
                "last_error" = $2,
                "updated_at" = NOW()
            WHERE "id" = $3
          `,
            [isFinal ? 'failed' : 'pending', err.message, task.id],
          )
          this.stats.failed++
          this.stats.lastError = err.message
        } finally {
          this.activeJobs.delete(taskKey)
          this.stats.active = this.activeJobs.size
          this.processPersistentNext()
        }
      })()

      // If concurrency headroom remains, poll again
      if (this.activeJobs.size < this.concurrency) {
        this.processPersistentNext()
      }
    } catch (err: any) {
      console.warn('[auto-translate] Error in persistent queue worker loop:', err.message)
    }
  }

  /**
   * In-memory worker loop (fallback)
   */
  private async processMemoryNext(): Promise<void> {
    if (this.activeJobs.size >= this.concurrency || this.queue.length === 0) {
      return
    }

    const job = this.queue.shift()
    if (!job) return

    const jobKey = `${job.entityType}:${job.slug}:${job.docId || 'global'}`
    this.activeJobs.set(jobKey, job)
    this.stats.queued = this.queue.length
    this.stats.active = this.activeJobs.size

    ;(async () => {
      try {
        await this.executeMemoryJob(job)
        this.stats.completed++
        this.stats.lastProcessedAt = Date.now()
      } catch (err: any) {
        console.error(`[auto-translate] Memory job failed for ${jobKey}:`, err.message)
        this.stats.failed++
        this.stats.lastError = err.message
      } finally {
        this.activeJobs.delete(jobKey)
        this.stats.active = this.activeJobs.size
        this.processMemoryNext()
      }
    })()
  }

  /**
   * Executes a single locale translation task (called by persistent queue worker)
   */
  private async executeSingleLocaleTask(task: any): Promise<void> {
    const data = typeof task.data === 'string' ? JSON.parse(task.data) : task.data
    const docId = task.entity_type === 'collection' && !isNaN(Number(task.doc_id)) ? Number(task.doc_id) : task.doc_id

    await this.translateAndSaveSingleLocale({
      entityType: task.entity_type,
      slug: task.slug,
      docId,
      sourceLocale: task.source_locale,
      targetLocale: task.target_locale,
      data,
    })
  }

  /**
   * Executes all locales for an in-memory job
   */
  private async executeMemoryJob(job: TranslationJob): Promise<void> {
    for (const targetLocale of job.targetLocales) {
      await this.translateAndSaveSingleLocale({
        entityType: job.entityType,
        slug: job.slug,
        docId: job.docId,
        sourceLocale: job.sourceLocale,
        targetLocale,
        data: job.data,
      })
    }
  }

  /**
   * Core execution unit: translates a document into ONE target locale and saves via Payload Local API
   */
  private async translateAndSaveSingleLocale(params: {
    entityType: 'collection' | 'global'
    slug: string
    docId?: string | number
    sourceLocale: string
    targetLocale: string
    data: Record<string, any>
  }): Promise<void> {
    if (!this.payload) {
      throw new Error('Payload instance not set on queue')
    }

    const { entityType, slug, docId, sourceLocale, targetLocale, data } = params

    const perCollectionExcluded = this.excludedFieldsMap.get(slug) || []
    const schemaFieldExclusions = this.schemaOptions?.enabled
      ? ['schema', 'overrideDefaultSchema', ...(this.schemaOptions.fieldPaths || ['meta.schema'])]
      : []

    const excludedFields = [
      ...perCollectionExcluded,
      ...(this.customFieldExclusions || []),
      ...schemaFieldExclusions,
    ]

    const colOpts = entityType === 'collection' ? this.collectionsConfig?.[slug] : undefined
    const translateSlugConfig =
      typeof colOpts === 'object' && colOpts !== null && 'translateSlug' in colOpts
        ? Boolean(colOpts.translateSlug)
        : Boolean(this.slugOptions?.enabled)

    // Fork 1.4.0 (§3): schema-aware allowlist — only `localized: true`
    // text-like fields are extracted/translated. The same schema fields are
    // reused by stripUnlocalizedFields below.
    let schemaFields: any[] | undefined
    if (entityType === 'collection') {
      schemaFields = this.payload.collections[slug]?.config?.fields
    } else {
      const globalConfig =
        (this.payload.globals as any)?.config?.find?.((g: any) => g.slug === slug) ||
        (this.payload as any).config?.globals?.find?.((g: any) => g.slug === slug)
      schemaFields = globalConfig?.fields
    }
    const extractionOpts: TranslationExtractionOptions = { translateLayoutBlocks: this.translateLayoutBlocks }
    if (this.schemaAwareFiltering && schemaFields) {
      const { allowlist, prefixes } = buildLocalizedTextFieldPaths(schemaFields)
      extractionOpts.allowlist = allowlist
      extractionOpts.allowlistPrefixes = prefixes
    }

    console.log(
      `[auto-translate] 🚀 Translating ${entityType} '${slug}' (ID: ${docId || 'global'}) into [${targetLocale}]...`,
    )

    // 1. Fetch existing document in target locale to detect already-translated fields
    let existingDoc: Record<string, any> = {}
    const isDraft = data?._status === 'draft'
    try {
      if (entityType === 'collection') {
        existingDoc = await this.payload.findByID({
          collection: slug as any,
          id: docId!,
          locale: targetLocale as any,
          fallbackLocale: false as any,
          draft: isDraft,
          depth: 0,
        })
      } else {
        const globals = await this.payload.findGlobal({
          slug: slug as any,
          locale: targetLocale as any,
          fallbackLocale: false as any,
          draft: isDraft,
          depth: 0,
        })
        existingDoc = globals || {}
      }
    } catch {
      existingDoc = {}
    }

    // 2. Translate from source locale (fail-explicit: `failed` holds every
    // string that echoed or errored — it is never returned as a translation).
    const { doc: translatedData, failed: failedStrings } = await translateDocumentDetailed(
      data,
      targetLocale,
      sourceLocale,
      this.engineUrl,
      this.apiKey,
      excludedFields,
      translateSlugConfig,
      this.customValueExclusions,
      this.customValuePatterns,
      this.fallbackRetry,
      extractionOpts,
    )

    // Fork 1.4.0 (§2): fail loudly instead of saving source text as a
    // "translation". Throwing here lets the persistent queue retry with
    // backoff and mark the job `failed` after maxAttempts; the in-memory
    // path reports the failure to the caller.
    if (this.failLoudly && failedStrings.size > 0) {
      throw new Error(
        `[auto-translate] ${failedStrings.size} string(s) failed to translate for ${entityType} '${slug}' (ID: ${docId || 'global'}) into [${targetLocale}] (engine echo / error). Not saving. First failures: ${Array.from(failedStrings)
          .slice(0, 3)
          .map((s) => JSON.stringify(s))
          .join(', ')}`,
      )
    }

    // 3. Merge: apply translations where target locale is empty or matches source doc fallback
    const mergedData = mergePreservingExisting(
      translatedData,
      existingDoc,
      data,
      this.treatSourceMatchAsFallback,
      { translateLayoutBlocks: this.translateLayoutBlocks, targetLocale },
    )

    // 4. Handle optional slug translation if enabled and field is localized
    // Fork 1.4.0 (§6) — slug freeze: an existing non-empty target slug is
    // NEVER regenerated (v1.3.3 regenerated it whenever it equalled the
    // source slug). Slugs are NFC-normalized, and every slug the plugin
    // writes that differs from the previously stored one is reported via
    // onSlugChange (default: a loud log) so a future auto-redirect step can
    // consume it. The fork itself creates no redirects.
    // NOTE: the merge in step 3 takes the slug from the translated doc
    // (source/engine slug), so the freeze MUST re-assert the stored slug
    // here — without this the merge alone would defeat the freeze. (Proven
    // by a direct merge test: merged.slug was the source slug even with a
    // different stored target slug.)
    const prevSlug = typeof existingDoc?.slug === 'string' ? existingDoc.slug : ''
    let slugGenerated = false
    if (translateSlugConfig && entityType === 'collection') {
      const collectionConfig = this.payload.collections[slug]?.config

      const findField = (fields: any[] = [], targetName: string): any => {
        for (const f of fields) {
          if (f?.name === targetName) return f
          if (Array.isArray(f?.fields)) {
            const sub = findField(f.fields, targetName)
            if (sub) return sub
          }
          if (Array.isArray(f?.tabs)) {
            for (const t of f.tabs) {
              if (Array.isArray(t?.fields)) {
                const sub = findField(t.fields, targetName)
                if (sub) return sub
              }
            }
          }
        }
        return null
      }

      const slugField = findField(collectionConfig?.fields, 'slug')

      if (slugField && 'localized' in slugField && slugField.localized) {
        const sourceSlug = data?.slug
        const existingSlug = existingDoc?.slug
        const freezeExisting = this.slugOptions?.freezeExisting ?? true
        const sourceSlugNFC =
          typeof sourceSlug === 'string' ? sourceSlug.normalize('NFC') : sourceSlug
        const existingSlugNFC =
          typeof existingSlug === 'string' ? existingSlug.normalize('NFC') : existingSlug

        if (!existingSlug || (!freezeExisting && existingSlugNFC === sourceSlugNFC)) {
          const configuredTitleField = this.slugOptions?.sourceField
          const sourceTitle =
            (configuredTitleField && (translatedData[configuredTitleField] || data?.[configuredTitleField])) ||
            translatedData.title ||
            translatedData.name ||
            data?.title ||
            data?.name ||
            ''

          let targetSlug = ''
          if (this.slugOptions?.slugify) {
            targetSlug = this.slugOptions.slugify(sourceTitle, targetLocale, sourceSlug)
          } else {
            targetSlug = defaultSlugify(sourceTitle, targetLocale, {
              latinLocalesOnly: this.slugOptions?.latinLocalesOnly ?? true,
            })
          }

          mergedData.slug = targetSlug || sourceSlug
          slugGenerated = true
        } else {
          // Freeze: keep the stored target slug.
          mergedData.slug = existingSlug
        }
      } else if (slugField) {
        // Slug field is NOT localized: the slug is shared across locales.
        // Never touch it from a locale job.
        delete mergedData.slug
      }
    } else if (prevSlug) {
      // Slug translation disabled: never touch the stored target slug.
      mergedData.slug = prevSlug
    }

    // NFC-normalize whatever slug will be written.
    if (typeof mergedData.slug === 'string') {
      mergedData.slug = mergedData.slug.normalize('NFC')
    }

    if (slugGenerated && typeof mergedData.slug === 'string' && mergedData.slug !== prevSlug) {
      const info: SlugChangeInfo = {
        collection: slug,
        docId: docId!,
        locale: targetLocale,
        oldSlug: prevSlug,
        newSlug: mergedData.slug,
      }
      try {
        if (this.slugOptions?.onSlugChange) {
          await this.slugOptions.onSlugChange(info)
        } else {
          console.log(
            `[auto-translate] slug changed for ${slug} (ID: ${docId}) [${targetLocale}]: "${prevSlug}" -> "${mergedData.slug}"`,
          )
        }
      } catch (err: any) {
        console.warn('[auto-translate] onSlugChange handler failed:', err?.message || err)
      }
    }

    // 5. Handle optional Schema.org JSON-LD translation and URL localization
    if (this.schemaOptions?.enabled) {
      const pathsToCheck =
        this.schemaOptions.fieldPaths && this.schemaOptions.fieldPaths.length > 0
          ? this.schemaOptions.fieldPaths
          : ['seo.schema', 'meta.schema', 'schema']

      const getNested = (obj: any, path: string) => {
        if (!obj) return undefined
        return path.split('.').reduce((acc, part) => (acc ? acc[part] : undefined), obj)
      }

      const setNested = (obj: any, path: string, val: any) => {
        const parts = path.split('.')
        let cur = obj
        for (let i = 0; i < parts.length - 1; i++) {
          if (!cur[parts[i]]) cur[parts[i]] = {}
          cur = cur[parts[i]]
        }
        cur[parts[parts.length - 1]] = val
      }

      for (const path of pathsToCheck) {
        const sourceSchema = getNested(data, path)
        const existingSchema = getNested(existingDoc, path)

        if (
          sourceSchema &&
          (!existingSchema ||
            this.schemaOptions.overwriteExisting ||
            JSON.stringify(existingSchema) === JSON.stringify(sourceSchema))
        ) {
          const localizedSchema = await translateSchemaJSONLD(
            sourceSchema,
            targetLocale,
            sourceLocale,
            this.engineUrl,
            this.apiKey,
            this.schemaOptions,
            this.customValueExclusions,
            this.customValuePatterns,
            this.fallbackRetry,
          )
          setNested(mergedData, path, localizedSchema)
        }
      }

      if (this.schemaOptions.syncOverrideFlag !== false) {
        const overridePaths = [
          'seo.overrideDefaultSchema',
          'meta.overrideDefaultSchema',
          'overrideDefaultSchema',
        ]
        for (const path of overridePaths) {
          const srcFlag = getNested(data, path)
          if (srcFlag !== undefined) {
            setNested(mergedData, path, Boolean(srcFlag))
          }
        }
      }
    }

    // Strip unlocalized or system properties before updating target locale
    delete mergedData.id
    delete mergedData.createdAt
    delete mergedData.updatedAt
    delete mergedData.publishedAt
    delete mergedData.published_at
    delete mergedData._status

    if (schemaFields) {
      stripUnlocalizedFields(mergedData, schemaFields)
    }

    localizeItemIds(mergedData, targetLocale)

    // Fork 1.4.1 (§7): normalize upload/relationship values before the
    // save-back. Payload's own beforeValidate turns a populated relation
    // object into NaN when the related collection uses numeric ids
    // (parseFloat(object)), which then fails upload validation
    // ("SEO > SEO > Meta Image") and kills the whole locale job even
    // though every translated string was fine. A translation write must
    // never fail because of a non-text field: ids are normalized here,
    // unusable values are dropped (omitting a field leaves the stored
    // value untouched), and a validation failure retries once with all
    // relationship fields removed.
    if (schemaFields) {
      const notes = sanitizeRelationshipValues(mergedData, schemaFields)
      for (const note of notes) {
        console.warn(`[auto-translate] sanitized relationship value at ${note}`)
      }
    }

    // Fork 1.4.0 (§2): mark this doc in-flight while the write happens so
    // the afterChange hook skips it even though the `req.context`
    // isAutoTranslating guard is unreliable on Local-API writes.
    const inFlightKey = inFlightTranslationKey(entityType, slug, docId, targetLocale)
    inFlightTranslations.add(inFlightKey)
    const payloadInstance = this.payload
    const writeLocale = async (data: Record<string, any>): Promise<void> => {
      if (entityType === 'collection') {
        await payloadInstance.update({
          collection: slug as any,
          id: docId!,
          locale: targetLocale as any,
          data,
          draft: isDraft,
          context: {
            isAutoTranslating: true, // Infinite loop guard
          },
        })
      } else {
        await payloadInstance.updateGlobal({
          slug: slug as any,
          locale: targetLocale as any,
          data,
          draft: isDraft,
          context: {
            isAutoTranslating: true, // Infinite loop guard
          },
        })
      }
    }
    try {
      try {
        await writeLocale(mergedData)
      } catch (err: any) {
        const detail = err?.data?.errors ? JSON.stringify(err.data.errors).slice(0, 1000) : ''
        console.error(
          `[auto-translate] save-back failed for ${slug} (ID: ${docId}) [${targetLocale}]: ${err?.message || err} ${detail}`,
        )
        console.error(
          `[auto-translate] failing payload meta: ${JSON.stringify((mergedData as any)?.meta ?? null).slice(0, 500)}`,
        )
        if (!schemaFields) throw err
        const stripped = JSON.parse(JSON.stringify(mergedData))
        const removed = stripRelationshipFields(stripped, schemaFields)
        console.warn(
          `[auto-translate] retrying save-back without relationship fields (removed: ${removed.join(', ') || 'none'})`,
        )
        await writeLocale(stripped)
      }
    } finally {
      inFlightTranslations.delete(inFlightKey)
    }

    // Fork 1.4.2: post-write verification. A save-back can "succeed" while
    // writing to the WRONG locale row (proven 2026-12-07: a CMS beforeChange
    // hook's nested findByID mutated req.locale to 'en', so every blog
    // translation write landed in the EN row and jobs completed silently
    // for hours). Re-read the target locale and fail the job loudly when
    // the values we just wrote are not there — a loud failure retries and
    // surfaces; a silent wrong-locale write corrupts the source.
    if (entityType === 'collection') {
      const verifyFields = ['title', 'name', 'slug'].filter(
        (f) => typeof (mergedData as any)?.[f] === 'string' && (mergedData as any)[f].length > 0,
      )
      if (verifyFields.length > 0) {
        let landed: Record<string, any> | null = null
        try {
          landed = await payloadInstance.findByID({
            collection: slug as any,
            id: docId!,
            locale: targetLocale as any,
            fallbackLocale: false as any,
            draft: isDraft,
            depth: 0,
          })
        } catch {
          landed = null
        }
        const missing = verifyFields.filter((f) => !landed?.[f])
        if (missing.length > 0) {
          throw new Error(
            `[auto-translate] save-back verification failed for ${slug} (ID: ${docId}) [${targetLocale}]: wrote ${verifyFields.join(', ')} but target locale still empty for ${missing.join(', ')} — the write may have landed in the wrong locale row`,
          )
        }
      }
    }

    console.log(`  ✓ [${targetLocale.toUpperCase()}] Updated ${slug} (ID: ${docId || 'global'})`)
  }

  /**
   * Self-Healing Reconciler:
   * Scans collections (e.g. blog) for published documents where source locale has content
   * but target locale has content IS NULL or row missing, and enqueues them for background repair.
   */
  public async reconcile(): Promise<{
    success: boolean
    enqueuedCount: number
    details: { slug: string; id: number; targetLocale: string }[]
  }> {
    if (!this.pool || !this.payload) {
      return { success: false, enqueuedCount: 0, details: [] }
    }

    const details: { slug: string; id: number; targetLocale: string }[] = []
    const translatableCollections = ['blog']

    try {
      if (this.dbReady) await this.dbReady

      for (const col of translatableCollections) {
        const localeTable = `${col}_locales`
        for (const targetLocale of this.targetLocales) {
          const q = `
            SELECT b.id, bl_en.slug 
            FROM "${col}" b
            JOIN "${localeTable}" bl_en ON bl_en._parent_id = b.id AND bl_en._locale = $1
            LEFT JOIN "${localeTable}" bl_tgt ON bl_tgt._parent_id = b.id AND bl_tgt._locale = $2
            WHERE b._status = 'published'
              AND bl_en.content IS NOT NULL
              AND (bl_tgt.content IS NULL OR bl_tgt._parent_id IS NULL)
            ORDER BY b.id DESC;
          `
          const res = await this.pool.query(q, [this.sourceLocale, targetLocale])
          for (const row of res.rows) {
            details.push({ slug: col, id: row.id, targetLocale })

            // Fetch English doc from Payload
            const enDoc = await this.payload.findByID({
              collection: col as any,
              id: row.id,
              locale: this.sourceLocale as any,
              depth: 0,
            })

            if (enDoc) {
              const taskKey = `collection:${col}:${row.id}:${targetLocale}`
              await this.pool.query(
                `
                INSERT INTO "_auto_translate_queue" 
                  ("job_key", "entity_type", "slug", "doc_id", "source_locale", "target_locale", "status", "attempts", "next_run_at", "data", "updated_at")
                VALUES 
                  ($1, 'collection', $2, $3, $4, $5, 'pending', 0, NOW(), $6, NOW())
                ON CONFLICT ("entity_type", "slug", "doc_id", "target_locale")
                DO UPDATE SET 
                  "data" = EXCLUDED.data,
                  "status" = 'pending',
                  "attempts" = 0,
                  "next_run_at" = NOW(),
                  "updated_at" = NOW();
              `,
                [
                  taskKey,
                  col,
                  String(row.id),
                  this.sourceLocale,
                  targetLocale,
                  JSON.stringify(enDoc),
                ],
              )
            }
          }
        }
      }

      if (details.length > 0) {
        console.log(`[auto-translate] 🩺 Self-healing reconciliation enqueued ${details.length} missing locale tasks.`)
        this.processPersistentNext()
      }

      return {
        success: true,
        enqueuedCount: details.length,
        details,
      }
    } catch (err: any) {
      console.error('[auto-translate] Error during reconciliation:', err.message)
      return { success: false, enqueuedCount: details.length, details }
    }
  }
}

export function localizeItemIds(item: any, targetLocale: string): void {
  if (!item || typeof item !== 'object') return

  if (typeof item.id === 'string' && item.id.length > 0) {
    const baseId = item.id.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, '')
    item.id = `${baseId}_${targetLocale}`
  } else if (typeof item.id === 'number') {
    delete item.id
  }

  for (const key of Object.keys(item)) {
    if (key === 'blockType' || key === 'blockName') continue
    const val = item[key]
    if (Array.isArray(val)) {
      for (const child of val) {
        localizeItemIds(child, targetLocale)
      }
    } else if (typeof val === 'object' && val !== null) {
      localizeItemIds(val, targetLocale)
    }
  }
}

/**
 * Fork 1.4.0 (§3): strips EVERY non-localized field from the update payload
 * (except `id` and `slug`) so a locale job can never overwrite a shared
 * column — select/enum values, relationship ids, numbers, dates, booleans.
 * v1.3.3 only deleted non-localized ARRAY/BLOCKS fields and left scalars
 * in the payload (a translated select value then failed save-back
 * validation, and shared seo.* columns were overwritten per locale).
 *
 * Localization is inherited: a field counts as localized when it has
 * `localized: true` itself OR any ancestor container (group / tab / array /
 * blocks field) is localized. Unknown keys (not in the schema) are left
 * alone — they are system-managed or plugin-managed, not field values.
 * Omitting a field from a Payload update leaves the stored value untouched,
 * so deleting non-localized fields here is safe.
 */
export function stripUnlocalizedFields(data: Record<string, any>, fields: any[] = []): void {
  if (!data || typeof data !== 'object') return

  const processFields = (
    fieldList: any[],
    targetObj: Record<string, any>,
    inheritedLocalized: boolean,
  ) => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== 'object') return

    for (const f of fieldList) {
      if (!f || typeof f !== 'object') continue

      if (f.type === 'tabs' && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          const tabLocalized = inheritedLocalized || tab?.localized === true
          if (tab?.name && targetObj[tab.name] && typeof targetObj[tab.name] === 'object') {
            processFields(tab.fields, targetObj[tab.name], tabLocalized)
          } else {
            processFields(tab.fields, targetObj, tabLocalized)
          }
        }
        continue
      }

      if ((f.type === 'row' || f.type === 'collapsible') && Array.isArray(f.fields)) {
        processFields(f.fields, targetObj, inheritedLocalized)
        continue
      }

      if (f.type === 'group' && f.name) {
        if (targetObj[f.name] && typeof targetObj[f.name] === 'object') {
          processFields(f.fields, targetObj[f.name], inheritedLocalized || f.localized === true)
        }
        continue
      }

      if (f.type === 'array' && f.name) {
        const localized = inheritedLocalized || f.localized === true
        if (!(f.name in targetObj)) continue
        if (!localized) {
          delete targetObj[f.name]
        } else if (Array.isArray(targetObj[f.name])) {
          for (const item of targetObj[f.name]) {
            if (item && typeof item === 'object') {
              processFields(f.fields, item, true)
            }
          }
        }
        continue
      }

      if (f.type === 'blocks' && f.name) {
        const localized = inheritedLocalized || f.localized === true
        if (!(f.name in targetObj)) continue
        if (!localized) {
          delete targetObj[f.name]
        } else if (Array.isArray(targetObj[f.name])) {
          const blockDefs = new Map<string, any>()
          for (const b of f.blocks || []) {
            if (b?.slug) blockDefs.set(b.slug, b)
          }
          for (const item of targetObj[f.name]) {
            if (item && typeof item === 'object') {
              const def = blockDefs.get(item.blockType)
              processFields(def?.fields || [], item, true)
            }
          }
        }
        continue
      }

      if (f.name && f.name in targetObj) {
        const localized = inheritedLocalized || f.localized === true
        if (!localized && f.name !== 'id' && f.name !== 'slug') {
          delete targetObj[f.name]
        }
      }
    }
  }

  processFields(fields, data, false)
}

/**
 * Fork 1.4.1 (§7): walks the schema like stripUnlocalizedFields and
 * normalizes every upload/relationship value in the save-back payload:
 * populated objects become their id, numeric strings become numbers,
 * polymorphic { value, relationTo } wrappers keep their shape with a
 * normalized value. Anything that cannot become a valid id (object
 * without id, NaN, non-numeric string, boolean) is deleted — omitting
 * a field from a Payload update leaves the stored value untouched, so
 * dropping is always safe. Returns human-readable notes for logging.
 */
export function sanitizeRelationshipValues(
  data: Record<string, any>,
  fields: any[] = [],
): string[] {
  const notes: string[] = []
  if (!data || typeof data !== 'object') return notes

  const normalizeOne = (val: any): { ok: boolean; value?: any } => {
    if (val === null || val === undefined) return { ok: true, value: val }
    if (typeof val === 'number') {
      return Number.isNaN(val) ? { ok: false } : { ok: true, value: val }
    }
    if (typeof val === 'string') {
      if (val === '' || val === 'null' || val === 'none') return { ok: true, value: null }
      const n = Number(val)
      return Number.isNaN(n) ? { ok: false } : { ok: true, value: n }
    }
    if (typeof val === 'object') {
      if ('value' in val && 'relationTo' in val) {
        const inner = normalizeOne(val.value)
        return inner.ok ? { ok: true, value: { ...val, value: inner.value } } : { ok: false }
      }
      if ('id' in val) return normalizeOne(val.id)
      return { ok: false }
    }
    return { ok: false }
  }

  const walk = (fieldList: any[], targetObj: Record<string, any>, path: string): void => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== 'object') return
    for (const f of fieldList) {
      if (!f || typeof f !== 'object') continue

      if (f.type === 'tabs' && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          if (tab?.name && targetObj[tab.name] && typeof targetObj[tab.name] === 'object') {
            walk(tab.fields, targetObj[tab.name], path ? `${path}.${tab.name}` : tab.name)
          } else {
            walk(tab.fields, targetObj, path)
          }
        }
        continue
      }
      if ((f.type === 'row' || f.type === 'collapsible') && Array.isArray(f.fields)) {
        walk(f.fields, targetObj, path)
        continue
      }
      if (f.type === 'group' && f.name) {
        if (targetObj[f.name] && typeof targetObj[f.name] === 'object') {
          walk(f.fields, targetObj[f.name], path ? `${path}.${f.name}` : f.name)
        }
        continue
      }
      if (f.type === 'array' && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          targetObj[f.name].forEach((item: any, i: number) => {
            if (item && typeof item === 'object') {
              walk(f.fields, item, `${path ? `${path}.` : ''}${f.name}[${i}]`)
            }
          })
        }
        continue
      }
      if (f.type === 'blocks' && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          const blockDefs = new Map<string, any>()
          for (const b of f.blocks || []) {
            if (b?.slug) blockDefs.set(b.slug, b)
          }
          targetObj[f.name].forEach((item: any, i: number) => {
            if (item && typeof item === 'object') {
              const def = blockDefs.get(item.blockType)
              walk(def?.fields || [], item, `${path ? `${path}.` : ''}${f.name}[${i}]`)
            }
          })
        }
        continue
      }
      if ((f.type === 'upload' || f.type === 'relationship') && f.name && f.name in targetObj) {
        const fieldPath = path ? `${path}.${f.name}` : f.name
        const raw = targetObj[f.name]
        if (Array.isArray(raw)) {
          const cleaned: any[] = []
          raw.forEach((entry: any, i: number) => {
            const r = normalizeOne(entry)
            if (r.ok) {
              if (r.value !== entry) notes.push(`${fieldPath}[${i}]: ${JSON.stringify(entry)?.slice(0, 80)} -> ${JSON.stringify(r.value)}`)
              cleaned.push(r.value)
            } else {
              notes.push(`${fieldPath}[${i}]: dropped unusable value ${JSON.stringify(entry)?.slice(0, 80)}`)
            }
          })
          targetObj[f.name] = cleaned
        } else {
          const r = normalizeOne(raw)
          if (r.ok) {
            if (r.value !== raw) {
              notes.push(`${fieldPath}: ${JSON.stringify(raw)?.slice(0, 80)} -> ${JSON.stringify(r.value)}`)
              targetObj[f.name] = r.value
            }
          } else {
            notes.push(`${fieldPath}: dropped unusable value ${JSON.stringify(raw)?.slice(0, 80)}`)
            delete targetObj[f.name]
          }
        }
      }
    }
  }

  walk(fields, data, '')
  return notes
}

/**
 * Fork 1.4.1 (§7): removes every upload/relationship field from a
 * save-back payload (retry path after a validation failure). Omitting
 * a field leaves its stored value untouched, so translations still
 * land. Returns the removed field paths for logging.
 */
export function stripRelationshipFields(
  data: Record<string, any>,
  fields: any[] = [],
): string[] {
  const removed: string[] = []
  if (!data || typeof data !== 'object') return removed

  const walk = (fieldList: any[], targetObj: Record<string, any>, path: string): void => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== 'object') return
    for (const f of fieldList) {
      if (!f || typeof f !== 'object') continue
      if (f.type === 'tabs' && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          if (tab?.name && targetObj[tab.name] && typeof targetObj[tab.name] === 'object') {
            walk(tab.fields, targetObj[tab.name], path ? `${path}.${tab.name}` : tab.name)
          } else {
            walk(tab.fields, targetObj, path)
          }
        }
        continue
      }
      if ((f.type === 'row' || f.type === 'collapsible') && Array.isArray(f.fields)) {
        walk(f.fields, targetObj, path)
        continue
      }
      if (f.type === 'group' && f.name) {
        if (targetObj[f.name] && typeof targetObj[f.name] === 'object') {
          walk(f.fields, targetObj[f.name], path ? `${path}.${f.name}` : f.name)
        }
        continue
      }
      if (f.type === 'array' && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          targetObj[f.name].forEach((item: any, i: number) => {
            if (item && typeof item === 'object') {
              walk(f.fields, item, `${path ? `${path}.` : ''}${f.name}[${i}]`)
            }
          })
        }
        continue
      }
      if (f.type === 'blocks' && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          const blockDefs = new Map<string, any>()
          for (const b of f.blocks || []) {
            if (b?.slug) blockDefs.set(b.slug, b)
          }
          targetObj[f.name].forEach((item: any, i: number) => {
            if (item && typeof item === 'object') {
              const def = blockDefs.get(item.blockType)
              walk(def?.fields || [], item, `${path ? `${path}.` : ''}${f.name}[${i}]`)
            }
          })
        }
        continue
      }
      if ((f.type === 'upload' || f.type === 'relationship') && f.name && f.name in targetObj) {
        removed.push(path ? `${path}.${f.name}` : f.name)
        delete targetObj[f.name]
      }
    }
  }

  walk(fields, data, '')
  return removed
}
