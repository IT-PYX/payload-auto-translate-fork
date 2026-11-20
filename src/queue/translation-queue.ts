import type { Payload } from 'payload'
import pg from 'pg'
const { Pool } = pg
import type {
  CollectionConfigOptions,
  FallbackRetryOptions,
  SchemaTranslationOptions,
  SlugTranslationOptions,
  TranslationJob,
} from '../types'
import { translateDocument, mergePreservingExisting } from '../engine/document-translator'
import { defaultSlugify } from '../engine/slugifier'
import { translateSchemaJSONLD } from '../engine/schema-translator'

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
  private async processPersistentNext(): Promise<void> {
    if (!this.pool || !this.payload) return
    if (this.activeJobs.size >= this.concurrency) return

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

    // 2. Translate from source locale
    const translatedData = await translateDocument(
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
    )

    // 3. Merge: apply translations where target locale is empty or matches source doc fallback
    const mergedData = mergePreservingExisting(
      translatedData,
      existingDoc,
      data,
      this.treatSourceMatchAsFallback,
    )

    // 4. Handle optional slug translation if enabled and field is localized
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

        if (!existingSlug || existingSlug === sourceSlug) {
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
        }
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

    if (entityType === 'collection') {
      const colConfig = this.payload.collections[slug]?.config
      if (colConfig?.fields) {
        stripUnlocalizedFields(mergedData, colConfig.fields)
      }
    } else {
      const globalConfig =
        (this.payload.globals as any)?.config?.find?.((g: any) => g.slug === slug) ||
        (this.payload as any).config?.globals?.find?.((g: any) => g.slug === slug)
      if (globalConfig?.fields) {
        stripUnlocalizedFields(mergedData, globalConfig.fields)
      }
    }

    localizeItemIds(mergedData, targetLocale)

    if (entityType === 'collection') {
      await this.payload.update({
        collection: slug as any,
        id: docId!,
        locale: targetLocale as any,
        data: mergedData,
        draft: isDraft,
        context: {
          isAutoTranslating: true, // Infinite loop guard
        },
      })
    } else {
      await this.payload.updateGlobal({
        slug: slug as any,
        locale: targetLocale as any,
        data: mergedData,
        draft: isDraft,
        context: {
          isAutoTranslating: true, // Infinite loop guard
        },
      })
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

export function stripUnlocalizedFields(data: Record<string, any>, fields: any[] = []): void {
  if (!data || typeof data !== 'object') return

  const processFields = (fieldList: any[], targetObj: Record<string, any>) => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== 'object') return

    for (const f of fieldList) {
      if (!f) continue

      if (f.type === 'tabs' && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          if (tab.name) {
            if (!tab.localized && targetObj[tab.name]) {
              processFields(tab.fields, targetObj[tab.name])
            }
          } else {
            processFields(tab.fields, targetObj)
          }
        }
      } else if ((f.type === 'row' || f.type === 'collapsible') && Array.isArray(f.fields)) {
        processFields(f.fields, targetObj)
      } else if (f.type === 'group' && f.name && targetObj[f.name]) {
        if (!f.localized) {
          processFields(f.fields, targetObj[f.name])
        }
      } else if (f.name && f.name in targetObj) {
        if (!f.localized) {
          if (f.type === 'array' || f.type === 'blocks') {
            delete targetObj[f.name]
          }
        }
      }
    }
  }

  processFields(fields, data)
}
