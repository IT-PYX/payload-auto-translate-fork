export interface EngineOptions {
  type?: 'libretranslate'
  url?: string
  apiKey?: string
}

export interface ActiveTranslationOptions {
  enabled?: boolean
  onlySourceLocale?: boolean
  triggerOn?: ('create' | 'update')[]
  translateDrafts?: boolean
  concurrency?: number
}

export interface CollectionConfigOptions {
  excludedFields?: string[]
  translateSlug?: boolean
}

export interface SlugChangeInfo {
  collection: string
  docId: string | number
  locale: string
  /** Previously stored slug ('' when the plugin generates one for the first time). */
  oldSlug: string
  newSlug: string
}

export interface SlugTranslationOptions {
  /**
   * Whether to automatically generate translated slugs.
   * Default: false (preserves source slug across locales).
   */
  enabled?: boolean

  /**
   * Fork 1.4.0 (§6): when true (default), an existing non-empty target slug is
   * NEVER regenerated — not even when it equals the source slug. Only a
   * missing/empty target slug gets generated. Set false to restore the
   * v1.3.3 behaviour (regenerate when the target slug equals the source slug).
   */
  freezeExisting?: boolean

  /**
   * Fork 1.4.0 (§6): called whenever the plugin writes a slug that differs
   * from the previously stored one (first generation counts as oldSlug '').
   * Default: logs loudly. The later auto-redirect step consumes this hook;
   * the fork itself does NOT create redirects.
   */
  onSlugChange?: (info: SlugChangeInfo) => void | Promise<void>

  /**
   * If true, only generate translated slugs for Latin-script locales (es, fr, de, it, pt, etc.)
   * and preserve the stable ASCII slug for non-Latin locales (ar, ja, ru, zh, etc.).
   * Default: true.
   */
  latinLocalesOnly?: boolean

  /**
   * The source field to derive the slug from if translated (default: 'title' or 'name').
   */
  sourceField?: string

  /**
   * Optional custom slug generator function.
   * Receives (translatedTitle, targetLocale, sourceSlug) and returns the localized slug.
   */
  slugify?: (title: string, locale: string, currentSlug?: string) => string
}

export interface SchemaTranslationOptions {
  /**
   * Whether to automatically translate and localize custom Schema.org JSON-LD fields.
   * Default: false (backward compatible).
   */
  enabled?: boolean

  /**
   * Base site URL (e.g. 'https://www.iclimaair.com').
   * Used to identify and localize internal URLs within JSON-LD.
   */
  siteUrl?: string

  /**
   * Field paths to inspect for schema JSON-LD.
   * Default: ['meta.schema', 'schema']
   */
  fieldPaths?: string[]

  /**
   * Whether to synchronize the 'overrideDefaultSchema' checkbox flag across locales.
   * Default: true
   */
  syncOverrideFlag?: boolean

  /**
   * Whether to overwrite existing target locale schema if already present.
   * Default: false (preserves manual editor adjustments).
   */
  overwriteExisting?: boolean

  /**
   * Optional custom URL localizer: (pathname: string, targetLocale: string) => string.
   * Default: /${targetLocale}${pathname} (skipping if already prefixed or defaultLocale).
   */
  localizePath?: (pathname: string, targetLocale: string) => string
}

export interface AutoTranslatePluginOptions {
  /**
   * Translation engine configuration.
   * Defaults to LibreTranslate at http://127.0.0.1:5000 or process.env.LIBRETRANSLATE_URL
   */
  engine?: EngineOptions

  /**
   * Source language code (default 'en')
   */
  sourceLocale?: string

  /**
   * Target language codes to translate into (default: all other configured locales)
   */
  targetLocales?: string[]

  /**
   * Real-time background translation when an editor saves in CMS
   */
  activeTranslation?: ActiveTranslationOptions

  /**
   * Optional slug translation configuration.
   * Default: disabled (slugs remain untouched).
   */
  slug?: SlugTranslationOptions

  /**
   * Optional Schema.org JSON-LD translation and URL localization configuration.
   * Default: disabled.
   */
  schema?: SchemaTranslationOptions

  /**
   * Custom field names to exclude globally across all collections.
   */
  customFieldExclusions?: string[]

  /**
   * Custom exact string values, internal tokens, or keywords to skip during translation.
   */
  customValueExclusions?: string[]

  /**
   * Custom RegExp patterns (or regex strings) to skip during translation.
   * Useful for domain-specific tokens or hardware specs (e.g. [/^IP\d+/, /^RS-?485/i, /^\d+\s*VAC/i]).
   */
  customValuePatterns?: (string | RegExp)[]

  /**
   * Optional fallback retry configuration for strings that LibreTranslate echoes untranslated (such as Title Cased headlines).
   * Default: disabled.
   */
  fallbackRetry?: FallbackRetryOptions

  /**
   * Fork 1.4.0 (§4): translate `layout` blocks fields. Default true.
   * Set false to restore the v1.3.3 behaviour (layout blocks never translated).
   */
  translateLayoutBlocks?: boolean

  /**
   * Fork 1.4.0 (§2): when true (default), a translation job whose strings
   * failed to translate THROWS instead of saving the source text as the
   * translation — the persistent queue then retries it with backoff. Set
   * false to restore the v1.3.3 save-source behaviour during migration.
   */
  failLoudly?: boolean

  /**
   * Fork 1.4.0 (§3): when true (default), only localized text-like fields
   * (text, textarea, richText, code with localized: true) are extracted for
   * translation — select/radio and non-localized fields are never translated
   * and never reach the update payload. Set false for name-based rules only.
   */
  schemaAwareFiltering?: boolean

  /**
   * Collections to include or customize
   */
  collections?: Record<string, boolean | CollectionConfigOptions>

  /**
   * Globals to include or customize
   */
  globals?: Record<string, boolean | CollectionConfigOptions>

  /**
   * Bulk crawler configuration.
   * onlyTables defaults to the enabled collections/globals slugs.
   * includeVersions defaults to false (version tables are historical noise).
   */
  bulk?: {
    onlyTables?: string[]
    includeVersions?: boolean
  }

  /**
   * When true, if a target locale field's value matches the source document value
   * (which happens when Payload localization fallback is enabled or a document was cloned),
   * the plugin treats it as untranslated and replaces it with the newly generated translation.
   * Default: true
   */
  treatSourceMatchAsFallback?: boolean

  /**
   * Temporarily disable plugin without removing it
   */
  disabled?: boolean
}

export interface FallbackRetryOptions {
  /**
   * Whether to enable fallback retry when strings return untranslated (such as Title Cased headlines).
   *
   * Fork 1.4.0 (§5): default TRUE (retry on unless explicitly `enabled: false`).
   * v1.3.3 defaulted this to false, but in the fork echoes are never returned
   * as translations, so the retry is the only way an echoed string ever gets
   * translated — leaving it off by default would fail every job containing a
   * deterministically-echoed Title-Case string. Spec §8(e) requires the
   * rescue to work with default options. Set `enabled: false` to restore the
   * v1.3.3 behaviour (no retry; echoed strings fail the job when failLoudly).
   */
  enabled?: boolean

  /**
   * Strategy for fallback transformation.
   * 'sentence-case' transforms "Headline Words In Title Case" -> "headline words in title case" before retrying
   * (first letter of each word lowercased, except KEEP words — see below).
   * 'lower-case' transforms to lowercase.
   * Default: 'sentence-case'
   *
   * Fork 1.4.0 (§5): 'sentence-case' now means the SMART normalizer — it
   * lowercases only the first letter of each word, preserving KEEP-list
   * words (EASCO, LED, TCP/IP, ...), digit-containing words, camelCase words
   * and "I". The old naive version destroyed acronyms.
   */
  strategy?: 'sentence-case' | 'lower-case'

  /**
   * Fork 1.4.0 (§5): extra words the smart normalizer must never lowercase,
   * in addition to the built-in KEEP list. Matched as substrings
   * (case-insensitive), so "GODEN" also protects "GODEN-3000".
   */
  preserveWords?: string[]

  /**
   * Fork 1.4.0 (§5): when true (default), normalized retry variants are
   * attempted for ANY echoed/failed string, not only Title-Case headlines.
   * Set false to restore the v1.3.3 behaviour (retry headlines only).
   */
  retryAllEchoes?: boolean
}

export interface TranslationJob {
  id: string
  entityType: 'collection' | 'global'
  slug: string
  docId?: string | number
  sourceLocale: string
  targetLocales: string[]
  data: Record<string, any>
  timestamp: number
  retries?: number
}

export interface BulkProgress {
  status: 'idle' | 'running' | 'completed' | 'failed'
  startTime?: number
  endTime?: number
  totalTables?: number
  processedTables?: number
  currentTable?: string
  totalStrings?: number
  translatedStrings?: number
  failedStrings?: number
  insertedRows?: number
  updatedRows?: number
  skippedRows?: number
  error?: string
}

export interface CrawlerOptions {
  connectionString?: string
  sourceLocale?: string
  targetLocales?: string[]
  engineUrl?: string
  apiKey?: string
  onlyTables?: string[]
  includeVersions?: boolean
  isLive?: boolean
  customValueExclusions?: string[]
  customValuePatterns?: (string | RegExp)[]
  fallbackRetry?: FallbackRetryOptions
  onProgress?: (progress: BulkProgress) => void
}
