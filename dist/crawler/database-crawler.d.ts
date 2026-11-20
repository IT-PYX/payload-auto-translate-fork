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

export { DatabaseCrawler };
