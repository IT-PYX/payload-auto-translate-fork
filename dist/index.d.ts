import { Payload, Plugin } from 'payload';

interface EngineOptions {
    type?: 'libretranslate';
    url?: string;
    apiKey?: string;
}
interface ActiveTranslationOptions {
    enabled?: boolean;
    onlySourceLocale?: boolean;
    triggerOn?: ('create' | 'update')[];
    translateDrafts?: boolean;
    concurrency?: number;
}
interface CollectionConfigOptions {
    excludedFields?: string[];
    translateSlug?: boolean;
}
interface SlugChangeInfo {
    collection: string;
    docId: string | number;
    locale: string;
    /** Previously stored slug ('' when the plugin generates one for the first time). */
    oldSlug: string;
    newSlug: string;
}
interface SlugTranslationOptions {
    /**
     * Whether to automatically generate translated slugs.
     * Default: false (preserves source slug across locales).
     */
    enabled?: boolean;
    /**
     * Fork 1.4.0 (§6): when true (default), an existing non-empty target slug is
     * NEVER regenerated — not even when it equals the source slug. Only a
     * missing/empty target slug gets generated. Set false to restore the
     * v1.3.3 behaviour (regenerate when the target slug equals the source slug).
     */
    freezeExisting?: boolean;
    /**
     * Fork 1.4.0 (§6): called whenever the plugin writes a slug that differs
     * from the previously stored one (first generation counts as oldSlug '').
     * Default: logs loudly. The later auto-redirect step consumes this hook;
     * the fork itself does NOT create redirects.
     */
    onSlugChange?: (info: SlugChangeInfo) => void | Promise<void>;
    /**
     * If true, only generate translated slugs for Latin-script locales (es, fr, de, it, pt, etc.)
     * and preserve the stable ASCII slug for non-Latin locales (ar, ja, ru, zh, etc.).
     * Default: true.
     */
    latinLocalesOnly?: boolean;
    /**
     * The source field to derive the slug from if translated (default: 'title' or 'name').
     */
    sourceField?: string;
    /**
     * Optional custom slug generator function.
     * Receives (translatedTitle, targetLocale, sourceSlug) and returns the localized slug.
     */
    slugify?: (title: string, locale: string, currentSlug?: string) => string;
}
interface SchemaTranslationOptions {
    /**
     * Whether to automatically translate and localize custom Schema.org JSON-LD fields.
     * Default: false (backward compatible).
     */
    enabled?: boolean;
    /**
     * Base site URL (e.g. 'https://www.iclimaair.com').
     * Used to identify and localize internal URLs within JSON-LD.
     */
    siteUrl?: string;
    /**
     * Field paths to inspect for schema JSON-LD.
     * Default: ['meta.schema', 'schema']
     */
    fieldPaths?: string[];
    /**
     * Whether to synchronize the 'overrideDefaultSchema' checkbox flag across locales.
     * Default: true
     */
    syncOverrideFlag?: boolean;
    /**
     * Whether to overwrite existing target locale schema if already present.
     * Default: false (preserves manual editor adjustments).
     */
    overwriteExisting?: boolean;
    /**
     * Optional custom URL localizer: (pathname: string, targetLocale: string) => string.
     * Default: /${targetLocale}${pathname} (skipping if already prefixed or defaultLocale).
     */
    localizePath?: (pathname: string, targetLocale: string) => string;
}
interface AutoTranslatePluginOptions {
    /**
     * Translation engine configuration.
     * Defaults to LibreTranslate at http://127.0.0.1:5000 or process.env.LIBRETRANSLATE_URL
     */
    engine?: EngineOptions;
    /**
     * Source language code (default 'en')
     */
    sourceLocale?: string;
    /**
     * Target language codes to translate into (default: all other configured locales)
     */
    targetLocales?: string[];
    /**
     * Real-time background translation when an editor saves in CMS
     */
    activeTranslation?: ActiveTranslationOptions;
    /**
     * Optional slug translation configuration.
     * Default: disabled (slugs remain untouched).
     */
    slug?: SlugTranslationOptions;
    /**
     * Optional Schema.org JSON-LD translation and URL localization configuration.
     * Default: disabled.
     */
    schema?: SchemaTranslationOptions;
    /**
     * Custom field names to exclude globally across all collections.
     */
    customFieldExclusions?: string[];
    /**
     * Custom exact string values, internal tokens, or keywords to skip during translation.
     */
    customValueExclusions?: string[];
    /**
     * Custom RegExp patterns (or regex strings) to skip during translation.
     * Useful for domain-specific tokens or hardware specs (e.g. [/^IP\d+/, /^RS-?485/i, /^\d+\s*VAC/i]).
     */
    customValuePatterns?: (string | RegExp)[];
    /**
     * Optional fallback retry configuration for strings that LibreTranslate echoes untranslated (such as Title Cased headlines).
     * Default: disabled.
     */
    fallbackRetry?: FallbackRetryOptions;
    /**
     * Fork 1.4.0 (§4): translate `layout` blocks fields. Default true.
     * Set false to restore the v1.3.3 behaviour (layout blocks never translated).
     */
    translateLayoutBlocks?: boolean;
    /**
     * Fork 1.4.0 (§2): when true (default), a translation job whose strings
     * failed to translate THROWS instead of saving the source text as the
     * translation — the persistent queue then retries it with backoff. Set
     * false to restore the v1.3.3 save-source behaviour during migration.
     */
    failLoudly?: boolean;
    /**
     * Fork 1.4.0 (§3): when true (default), only localized text-like fields
     * (text, textarea, richText, code with localized: true) are extracted for
     * translation — select/radio and non-localized fields are never translated
     * and never reach the update payload. Set false for name-based rules only.
     */
    schemaAwareFiltering?: boolean;
    /**
     * Collections to include or customize
     */
    collections?: Record<string, boolean | CollectionConfigOptions>;
    /**
     * Globals to include or customize
     */
    globals?: Record<string, boolean | CollectionConfigOptions>;
    /**
     * Bulk crawler configuration.
     * onlyTables defaults to the enabled collections/globals slugs.
     * includeVersions defaults to false (version tables are historical noise).
     */
    bulk?: {
        onlyTables?: string[];
        includeVersions?: boolean;
    };
    /**
     * When true, if a target locale field's value matches the source document value
     * (which happens when Payload localization fallback is enabled or a document was cloned),
     * the plugin treats it as untranslated and replaces it with the newly generated translation.
     * Default: true
     */
    treatSourceMatchAsFallback?: boolean;
    /**
     * Temporarily disable plugin without removing it
     */
    disabled?: boolean;
}
interface FallbackRetryOptions {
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
    enabled?: boolean;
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
    strategy?: 'sentence-case' | 'lower-case';
    /**
     * Fork 1.4.0 (§5): extra words the smart normalizer must never lowercase,
     * in addition to the built-in KEEP list. Matched as substrings
     * (case-insensitive), so "GODEN" also protects "GODEN-3000".
     */
    preserveWords?: string[];
    /**
     * Fork 1.4.0 (§5): when true (default), normalized retry variants are
     * attempted for ANY echoed/failed string, not only Title-Case headlines.
     * Set false to restore the v1.3.3 behaviour (retry headlines only).
     */
    retryAllEchoes?: boolean;
}
interface TranslationJob {
    id: string;
    entityType: 'collection' | 'global';
    slug: string;
    docId?: string | number;
    sourceLocale: string;
    targetLocales: string[];
    data: Record<string, any>;
    timestamp: number;
    retries?: number;
}
interface BulkProgress {
    status: 'idle' | 'running' | 'completed' | 'failed';
    startTime?: number;
    endTime?: number;
    totalTables?: number;
    processedTables?: number;
    currentTable?: string;
    totalStrings?: number;
    translatedStrings?: number;
    failedStrings?: number;
    insertedRows?: number;
    updatedRows?: number;
    skippedRows?: number;
    error?: string;
}
interface CrawlerOptions {
    connectionString?: string;
    sourceLocale?: string;
    targetLocales?: string[];
    engineUrl?: string;
    apiKey?: string;
    onlyTables?: string[];
    includeVersions?: boolean;
    isLive?: boolean;
    customValueExclusions?: string[];
    customValuePatterns?: (string | RegExp)[];
    fallbackRetry?: FallbackRetryOptions;
    onProgress?: (progress: BulkProgress) => void;
}

declare class DatabaseCrawler {
    private options;
    private pool;
    currentProgress: BulkProgress;
    constructor(options?: CrawlerOptions);
    private updateProgress;
    private queryWithRetry;
    run(): Promise<BulkProgress>;
}

/**
 * Fork 1.4.0 (§2): second loop guard for the afterChange hook.
 * The hook relies on `req.context.isAutoTranslating`, but Local-API
 * creates/updates with `context: { isAutoTranslating: true }` were PROVEN
 * (2026-11-16, CMS logs) to still enqueue jobs. This module-level set holds
 * the keys of docs currently being written by translateAndSaveSingleLocale;
 * the hook returns early while a doc's key is present. Keys are
 * `${entityType}:${slug}:${docId}:${targetLocale}`.
 */
declare const inFlightTranslations: Set<string>;
declare function inFlightTranslationKey(entityType: 'collection' | 'global', slug: string, docId: string | number | undefined, locale: string): string;
declare function isDocBeingTranslated(entityType: 'collection' | 'global', slug: string, docId?: string | number): boolean;
interface QueueStats {
    queued: number;
    active: number;
    completed: number;
    failed: number;
    lastProcessedAt?: number;
    lastError?: string;
    persistent?: boolean;
}
interface TranslationQueueOptions {
    engineUrl?: string;
    apiKey?: string;
    concurrency?: number;
    excludedFieldsMap?: Record<string, string[]>;
    customFieldExclusions?: string[];
    customValueExclusions?: string[];
    customValuePatterns?: (string | RegExp)[];
    fallbackRetry?: FallbackRetryOptions;
    slug?: SlugTranslationOptions;
    schema?: SchemaTranslationOptions;
    collections?: Record<string, boolean | CollectionConfigOptions>;
    treatSourceMatchAsFallback?: boolean;
    connectionString?: string;
    sourceLocale?: string;
    targetLocales?: string[];
    disablePersistentQueue?: boolean;
    /**
     * Fork 1.4.0 (§2/§7): when true (default), a job that leaves any string
     * untranslated (engine echo / HTTP error / timeout) THROWS instead of
     * saving the source text into the target locale. The persistent queue
     * then retries with backoff and marks the job `failed` after maxAttempts.
     * Set false to restore the v1.3.3 behaviour (save source text as fallback).
     */
    failLoudly?: boolean;
    /**
     * Fork 1.4.0 (§3/§7): when true (default), only fields that are
     * `localized: true` and text-like in the collection/global schema are
     * extracted and translated. When false, only the name-based rules apply.
     */
    schemaAwareFiltering?: boolean;
    /**
     * Fork 1.4.0 (§4/§7): translate `layout` block fields. Default true.
     * When false, `layout` is excluded again (v1.3.3 behaviour).
     */
    translateLayoutBlocks?: boolean;
}
declare class TranslationQueue {
    private queue;
    private activeJobs;
    private debounceTimers;
    private payload;
    private engineUrl;
    private apiKey?;
    private excludedFieldsMap;
    private customFieldExclusions?;
    private customValueExclusions?;
    private customValuePatterns?;
    private fallbackRetry?;
    private slugOptions?;
    private schemaOptions?;
    private collectionsConfig?;
    private treatSourceMatchAsFallback;
    private concurrency;
    private sourceLocale;
    private targetLocales;
    private pool;
    private dbReady;
    private failLoudly;
    private schemaAwareFiltering;
    private translateLayoutBlocks;
    private engineHealthCache;
    private engineDownLogged;
    private healthRecheckTimer;
    stats: QueueStats;
    constructor(options?: TranslationQueueOptions);
    /**
     * Initializes the persistent queue schema and recovers any in-flight crashed tasks
     */
    private initDatabase;
    setPayload(payload: Payload): void;
    /**
     * Pushes a translation job with debouncing.
     * If PostgreSQL is configured, dispatches granular per-locale tasks to _auto_translate_queue.
     * Otherwise falls back safely to in-memory queue.
     */
    add(job: TranslationJob): void;
    /**
     * Worker loop for PostgreSQL persistent queue
     */
    /**
     * Fork 1.4.0 (§2) engine health gate: probe the engine (cached 30s) before
     * picking up work. While it is down the job stays `pending` — its attempt
     * is NOT consumed and no source text is saved as a "translation". A single
     * 60s recheck timer resumes the queue once the engine recovers.
     */
    private checkEngineHealthCached;
    private processPersistentNext;
    /**
     * In-memory worker loop (fallback)
     */
    private processMemoryNext;
    /**
     * Executes a single locale translation task (called by persistent queue worker)
     */
    private executeSingleLocaleTask;
    /**
     * Executes all locales for an in-memory job
     */
    private executeMemoryJob;
    /**
     * Core execution unit: translates a document into ONE target locale and saves via Payload Local API
     */
    private translateAndSaveSingleLocale;
    /**
     * Self-Healing Reconciler:
     * Scans collections (e.g. blog) for published documents where source locale has content
     * but target locale has content IS NULL or row missing, and enqueues them for background repair.
     */
    reconcile(): Promise<{
        success: boolean;
        enqueuedCount: number;
        details: {
            slug: string;
            id: number;
            targetLocale: string;
        }[];
    }>;
}
declare function localizeItemIds(item: any, targetLocale: string): void;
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
declare function stripUnlocalizedFields(data: Record<string, any>, fields?: any[]): void;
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
declare function sanitizeRelationshipValues(data: Record<string, any>, fields?: any[]): string[];
/**
 * Fork 1.4.1 (§7): removes every upload/relationship field from a
 * save-back payload (retry path after a validation failure). Omitting
 * a field leaves its stored value untouched, so translations still
 * land. Returns the removed field paths for logging.
 */
declare function stripRelationshipFields(data: Record<string, any>, fields?: any[]): string[];

/**
 * Fork 1.4.0 (§3) — schema-aware extraction options.
 * When `allowlist` is set, only fields whose dotted path is in the allowlist
 * (or, for containers, in `allowlistPrefixes`) are collected/translated.
 * The allowlist is built from the Payload collection/global schema by
 * buildLocalizedTextFieldPaths: only `localized: true` fields of text-like
 * types (text, textarea, richText, code). This automatically skips select /
 * radio fields and every non-localized field — the durable fix for the enum
 * bug (translated select values failing save-back validation) and for shared
 * -column pollution (translated seo.* overwriting the shared value).
 * When no allowlist is passed, extraction falls back to the v1.3.3 name-based
 * rules only (schemaAwareFiltering: false).
 */
interface TranslationExtractionOptions {
    allowlist?: Set<string>;
    allowlistPrefixes?: Set<string>;
    /** §4 — translate `layout` blocks fields. Default true. */
    translateLayoutBlocks?: boolean;
}
/**
 * Walks a Payload fields array and returns the dotted paths of every
 * localized text-like field, plus every ancestor prefix of those paths
 * (so containers can be entered during extraction).
 *
 * Localization is inherited: a field counts when it has `localized: true`
 * itself OR any ancestor container (group / tab / array / blocks field) is
 * localized. `slug` is never included (slug translation is opt-in via
 * allowSlug + the slug options).
 *
 * Block items are addressed as `<blocksField>.<blockSlug>.<field>` — e.g.
 * `layout.hero.heading` — matching the path tracking in
 * extractTranslatableStrings / applyTranslationsToDocument.
 */
declare function buildLocalizedTextFieldPaths(fields?: any[]): {
    allowlist: Set<string>;
    prefixes: Set<string>;
};
/**
 * Extracts all distinct translatable strings from an arbitrary document object
 * (including plain strings, nested groups, blocks, arrays, and Lexical AST leaves).
 */
declare function extractTranslatableStrings(obj: any, excludedFields?: Set<string>, strings?: Set<string>, allowSlug?: boolean, customValueExclusions?: Set<string>, customValuePatterns?: (string | RegExp)[], opts?: TranslationExtractionOptions, path?: string): Set<string>;
/**
 * Injects translated strings back into a document structure.
 */
declare function applyTranslationsToDocument(obj: any, translationMap: Map<string, string>, excludedFields?: Set<string>, allowSlug?: boolean, customValueExclusions?: Set<string>, customValuePatterns?: (string | RegExp)[], opts?: TranslationExtractionOptions, path?: string): any;
/**
 * Recursively merges translated values into existingDoc,
 * but ONLY where existingDoc has empty/null/undefined values or equals the source doc fallback.
 * Preserves existing human translations, while updating blocks and untranslated fallbacks intelligently.
 *
 * Fork 1.4.0: values that are echo-like relative to the source (see
 * isEchoLikeValue) are treated as untranslated fallbacks and replaced by the
 * fresh translation — previously only byte-identical values were replaced,
 * freezing sentence-cased echoes forever. `layout` blocks are merged
 * field-by-field (not taken wholesale from the translated doc) when
 * translateLayoutBlocks is on, so human edits inside target-locale layout
 * blocks survive a re-translation; with it off, the v1.3.3 wholesale
 * behaviour is kept.
 */
declare function mergePreservingExisting(translated: any, existing: any, source?: any, treatSourceMatchAsFallback?: boolean, opts?: {
    translateLayoutBlocks?: boolean;
    targetLocale?: string;
}): any;
interface DocumentTranslationResult {
    doc: Record<string, any>;
    /** Strings the document needed that did not translate (echo / engine failure). Empty on full success. */
    failed: Set<string>;
}
/**
 * Translates a complete document into a target locale in a single high-speed batch operation.
 *
 * Fork 1.4.0: use translateDocumentDetailed to learn which strings failed —
 * translateDocument keeps the v1.3.3 return shape (failed strings stay as
 * source text in the returned doc) for compatibility; the queue uses the
 * Detailed variant and throws instead of saving when anything failed
 * (failLoudly, §2).
 */
declare function translateDocument(doc: Record<string, any>, targetLocale: string, sourceLocale?: string, engineUrl?: string, apiKey?: string, excludedFields?: string[], allowSlug?: boolean, customValueExclusions?: string[], customValuePatterns?: (string | RegExp)[], fallbackRetry?: FallbackRetryOptions, options?: TranslationExtractionOptions): Promise<Record<string, any>>;
declare function translateDocumentDetailed(doc: Record<string, any>, targetLocale: string, sourceLocale?: string, engineUrl?: string, apiKey?: string, excludedFields?: string[], allowSlug?: boolean, customValueExclusions?: string[], customValuePatterns?: (string | RegExp)[], fallbackRetry?: FallbackRetryOptions, options?: TranslationExtractionOptions): Promise<DocumentTranslationResult>;

/**
 * End-to-end AST translator: extracts text leaves, sends single batch request, and applies
 */
declare function translateLexicalAST(lexicalObj: any, targetLocale: string, sourceLocale?: string, engineUrl?: string, apiKey?: string): Promise<any>;

/**
 * Fork 1.4.0: the module-level translation cache is GONE (v1.3.3 Bug 1).
 * The cache permanently stored source echoes as "translations" (no TTL, no
 * eviction), so one dead-engine window poisoned (string, locale) pairs until
 * the CMS container restarted. Re-translating a repeated string costs one
 * engine call; saving an echo as a translation corrupts data. The persistent
 * DB queue already re-runs jobs — no in-process cache is needed.
 */
/**
 * Words that must never be lowercased by the smart sentence-case normalizer.
 * Matched as substrings (case-insensitive) so "GODEN-3000", "EASCO's" or
 * "TCP/IP-based" are protected too — a bare whole-word match let the engine
 * translate "GODEN" as "oh my god" inside headings (Morthink).
 * Extendable per site via FallbackRetryOptions.preserveWords.
 */
declare const DEFAULT_PRESERVE_WORDS: string[];
/**
 * Smart sentence-case normalizer (fork 1.4.0 — replaces the naive
 * toSentenceCase, which lowercased everything after the first character and
 * destroyed acronyms/brand names like EASCO, LED, TCP/IP).
 * Lowercases only the first letter of each word EXCEPT:
 * - words on the KEEP list (substring match, case-insensitive),
 * - words containing digits (e.g. SUS304, 4G, BQ-D),
 * - camelCase words (e.g. WhatsApp, iPhone),
 * - the single word "I".
 * Words are split on spaces; leading/trailing punctuation on a word is
 * preserved while its first letter is cased.
 */
declare function smartSentenceCase(text: string, preserveWords?: string[]): string;
/**
 * Detects translations that came back as (near-)identical source text.
 * LibreTranslate occasionally echoes English — sometimes with a case change — for
 * certain short/technical strings. Writing those as "translations" silently poisons
 * localized rows, so they are treated as failures and the original is preserved
 * (the caller re-detects and retries them on the next run).
 *
 * Fork 1.4.0: strengthened with case-insensitive and punctuation-insensitive
 * equality — case-only-changed echoes slipped through for Latin locales.
 */
declare function looksUntranslated(val: unknown, orig: string, targetLocale: string): boolean;
declare function checkLibreTranslateHealth(baseUrl?: string, apiKey?: string): Promise<{
    ok: boolean;
    languages: string[];
    error?: string;
}>;
/**
 * Translates a single text string using LibreTranslate with retry logic.
 *
 * Fork 1.4.0: on final failure this THROWS instead of silently returning the
 * source text. No in-repo caller relied on the silent return (it is not
 * exported from the package index); callers that need a fallback must catch
 * explicitly. Silent source returns are how echoes got saved as translations.
 */
declare function translateSingleText(text: string, targetLocale: string, sourceLocale?: string, baseUrl?: string, apiKey?: string, maxRetries?: number): Promise<string>;
interface BatchTranslationResult {
    /** Only strings that translated successfully. Echoes and failures are ABSENT — never source text. */
    map: Map<string, string>;
    /** Every input string that did not translate (echo, HTTP error, timeout, length mismatch). */
    failed: Set<string>;
}
/**
 * Translates an array of distinct strings in chunks with persistent keep-alive and retry.
 * Chunks are bounded by both string count and total characters, and a failed chunk
 * falls back to per-string requests so one oversized string cannot sink the whole chunk.
 *
 * Fork 1.4.0 — FAIL-EXPLICIT contract (Bug 1 fix):
 * Only strings that pass `looksUntranslated` enter the returned map. Echoes,
 * engine HTTP errors, timeouts, and chunk-length mismatches after all retries
 * are ABSENT from the map and listed in `failed` — the old code wrote the
 * source text into the map (and the permanent in-process cache) for all of
 * those cases, which is how echoes got saved as translations.
 */
declare function translateBatchViaLibreDetailed(strings: string[], targetLocale: string, sourceLocale?: string, baseUrl?: string, apiKey?: string, chunkSize?: number, maxRetries?: number, onChunk?: (succeededCount: number, failedCount: number) => void, fallbackRetry?: FallbackRetryOptions): Promise<BatchTranslationResult>;
/**
 * Translates an array of distinct strings in chunks. Compatibility wrapper
 * around translateBatchViaLibreDetailed — same signature and return type as
 * v1.3.3 (a Map of successfully translated strings only). Echoes and failures
 * are ABSENT from the map; use translateBatchViaLibreDetailed to inspect them.
 */
declare function translateBatchViaLibre(strings: string[], targetLocale: string, sourceLocale?: string, baseUrl?: string, apiKey?: string, chunkSize?: number, maxRetries?: number, onChunk?: (succeededCount: number, failedCount: number) => void, fallbackRetry?: FallbackRetryOptions): Promise<Map<string, string>>;

interface SlugifyOptions {
    latinLocalesOnly?: boolean;
    maxLength?: number;
}
/**
 * Generates a clean, SEO-optimized URL slug from a title or text string.
 * Supports German umlaut expansion, Latin diacritic stripping,
 * and high-fidelity Unicode preservation for non-Latin scripts (Arabic, Japanese, Russian, etc.).
 */
declare function defaultSlugify(text: string, locale?: string, options?: SlugifyOptions): string;

/**
 * Checks if a string value should be skipped during translation.
 */
declare function shouldSkipValue(val: unknown, customValueExclusions?: Set<string>, customValuePatterns?: (string | RegExp)[]): boolean;
/**
 * Checks if a field name should be excluded from translation.
 *
 * Fork 1.4.0 (§3): name-based struct-key skipping — a field whose name ends
 * with `Type`, `Mode`, or `Position` is a structural/enum field, never prose
 * (generalizes the EASCO rev-7 fix: linkType, imagePosition, selectionMode,
 * fetchMode). Select/radio values are additionally excluded by the
 * schema-aware allowlist in document-translator (§3), which only admits
 * localized text-like fields.
 *
 * Fork 1.4.0 (§4): `translateLayoutBlocks` (default true) controls whether
 * the `layout` blocks field is translatable. Pass false to restore the
 * v1.3.3 behaviour of never translating layout blocks.
 */
declare function isTranslatableField(fieldName: string, customExclusions?: Set<string>, allowSlug?: boolean, translateLayoutBlocks?: boolean): boolean;

/**
 * Localizes an absolute URL for a target locale, preserving global singletons and assets.
 */
declare function localizeSchemaUrl(urlStr: string, targetLocale: string, siteUrl?: string, customLocalizer?: (pathname: string, targetLocale: string) => string): string;
/**
 * Extracts translatable natural-language strings from a Schema.org structure.
 */
declare function extractTranslatableSchemaStrings(node: any, strings?: Set<string>, customValueExclusions?: Set<string>, customValuePatterns?: (string | RegExp)[]): Set<string>;
/**
 * Injects translated strings back into a Schema.org structure and localizes internal URLs.
 */
declare function applySchemaTranslations(node: any, translationMap: Map<string, string>, targetLocale: string, options?: SchemaTranslationOptions, customValueExclusions?: Set<string>, customValuePatterns?: (string | RegExp)[]): any;
/**
 * End-to-end Schema.org JSON-LD translator and localizer.
 */
declare function translateSchemaJSONLD(schema: any, targetLocale: string, sourceLocale?: string, engineUrl?: string, apiKey?: string, options?: SchemaTranslationOptions, customValueExclusions?: string[], customValuePatterns?: (string | RegExp)[], fallbackRetry?: FallbackRetryOptions): Promise<any>;

declare const autoTranslatePlugin: (pluginOptions?: AutoTranslatePluginOptions) => Plugin;

export { type ActiveTranslationOptions, type AutoTranslatePluginOptions, type BulkProgress, type CollectionConfigOptions, type CrawlerOptions, DEFAULT_PRESERVE_WORDS, DatabaseCrawler, type EngineOptions, type FallbackRetryOptions, type SchemaTranslationOptions, type SlugChangeInfo, type SlugTranslationOptions, type TranslationJob, TranslationQueue, applySchemaTranslations, applyTranslationsToDocument, autoTranslatePlugin, buildLocalizedTextFieldPaths, checkLibreTranslateHealth, autoTranslatePlugin as default, defaultSlugify, extractTranslatableSchemaStrings, extractTranslatableStrings, inFlightTranslationKey, inFlightTranslations, isDocBeingTranslated, isTranslatableField, localizeItemIds, localizeSchemaUrl, looksUntranslated, mergePreservingExisting, sanitizeRelationshipValues, shouldSkipValue, smartSentenceCase, stripRelationshipFields, stripUnlocalizedFields, translateBatchViaLibre, translateBatchViaLibreDetailed, translateDocument, translateDocumentDetailed, translateLexicalAST, translateSchemaJSONLD, translateSingleText };
