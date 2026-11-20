// src/crawler/database-crawler.ts
import pg from "pg";

// src/engine/filter.ts
function decodeHtmlEntities(str) {
  if (!str || typeof str !== "string") return str;
  return str.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(dec)).replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
var SYSTEM_VALUES_EXCLUSIONS = /* @__PURE__ */ new Set([
  "en",
  "es",
  "fr",
  "ar",
  "pt",
  "de",
  "ru",
  "ja",
  "zh",
  "it",
  "nl",
  "ko",
  "tr",
  "pl",
  "centered",
  "left",
  "right",
  "top",
  "bottom",
  "grid",
  "list",
  "full",
  "banner",
  "columns",
  "default",
  "primary",
  "secondary",
  "dark",
  "light",
  "none",
  "auto",
  "contain",
  "cover",
  "solid",
  "dashed",
  "dotted",
  "medium",
  "large",
  "small",
  "md",
  "lg",
  "sm",
  "xs",
  "xl",
  "2xl",
  "3xl",
  "true",
  "false",
  "null",
  "undefined"
]);
var SYSTEM_FIELD_EXCLUSIONS = /* @__PURE__ */ new Set([
  "id",
  "_locale",
  "_parent_id",
  "_order",
  "_path",
  "block_name",
  "created_at",
  "updated_at",
  "createdAt",
  "updatedAt",
  "blockType",
  "blockName",
  // Fork 1.4.0 (§4): 'layout' was REMOVED from this set. The plugin never
  // translated Pages/Products/Categories layout blocks because of this one
  // entry. Block identity (id, blockType, blockName) stays excluded; block
  // text fields now translate. Pass translateLayoutBlocks=false to
  // isTranslatableField to restore the old behaviour per call site.
  "status",
  "alignment",
  "color",
  "theme",
  "icon",
  "anchor_id",
  "type",
  "mode",
  "format",
  "direction",
  "style",
  "variant",
  "size",
  "display_type",
  "displayType",
  "action_type",
  "actionType",
  "target",
  "position",
  "shape",
  "fit",
  "aspect_ratio",
  "email",
  "href",
  "url",
  "link",
  "slug",
  "content_html",
  "publishedAt",
  "published_at",
  "publishDate",
  "publish_date",
  "date"
]);
function shouldSkipValue(val, customValueExclusions, customValuePatterns) {
  if (!val || typeof val !== "string") return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("/") || trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("mailto:") || trimmed.startsWith("tel:") || trimmed.startsWith("data:")) {
    return true;
  }
  if (SYSTEM_VALUES_EXCLUSIONS.has(trimmed.toLowerCase())) {
    return true;
  }
  if (customValueExclusions && (customValueExclusions.has(trimmed) || customValueExclusions.has(trimmed.toLowerCase()))) {
    return true;
  }
  if (customValuePatterns && customValuePatterns.length > 0) {
    for (const pat of customValuePatterns) {
      if (pat instanceof RegExp) {
        if (pat.test(trimmed)) return true;
      } else if (typeof pat === "string" && pat) {
        try {
          if (new RegExp(pat, "i").test(trimmed)) return true;
        } catch {
        }
      }
    }
  }
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.test(trimmed)) {
    return true;
  }
  if (/^[0-9a-fA-F]{24}$/.test(trimmed) || /^[0-9a-fA-F-]{36}$/.test(trimmed)) {
    return true;
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return true;
  }
  if (/^[0-9\-+.,%/ ()#]+$/.test(trimmed)) {
    return true;
  }
  if (/\.(png|jpe?g|webp|svg|gif|avif|ico|pdf|mp4|mov|webm|css|js|json|xml|zip|tar|gz)$/i.test(trimmed)) {
    return true;
  }
  if (/^(img|image|photo|picture|placeholder|icon|logo|file)(\s*\d+)?(\.[a-z0-9]+)?$/i.test(trimmed)) {
    return true;
  }
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return true;
  }
  return false;
}
function isTranslatableField(fieldName, customExclusions, allowSlug = false, translateLayoutBlocks = true) {
  if (fieldName === "slug") return allowSlug;
  if (fieldName === "layout" && !translateLayoutBlocks) return false;
  if (SYSTEM_FIELD_EXCLUSIONS.has(fieldName)) return false;
  if (customExclusions && customExclusions.has(fieldName)) return false;
  if (fieldName.startsWith("_")) return false;
  if (fieldName.endsWith("_id") || fieldName.endsWith("Id")) return false;
  if (fieldName.endsWith("Type") || fieldName.endsWith("Mode") || fieldName.endsWith("Position")) {
    return false;
  }
  if (fieldName.endsWith("_href") || fieldName.endsWith("Href") || fieldName.endsWith("_url") || fieldName.endsWith("Url") || fieldName.endsWith("_link") || fieldName.endsWith("Link") || fieldName.endsWith("_html") || fieldName.endsWith("Html")) {
    return false;
  }
  return true;
}

// src/engine/libretranslate.ts
var SCRIPT_PATTERNS = {
  ar: /[\u0600-\u06FF\u0750-\u077F]/,
  ru: /[\u0400-\u04FF]/,
  ja: /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/
};
var DEFAULT_PRESERVE_WORDS = [
  "EASCO",
  "WhatsApp",
  "Wiegand",
  "SUS304",
  "SUS316",
  "Qualcomm",
  "Android",
  "NFC",
  "PSAM",
  "RFID",
  "UHF",
  "LED",
  "QR",
  "USB",
  "TCP/IP",
  "RS485",
  "RS232",
  "IP65",
  "PoE",
  "WiFi",
  "RJ45",
  "SDK",
  "API",
  "DC",
  "AC",
  "ARM",
  "CE",
  "FCC",
  "ISO",
  "GODEN"
];
function isTitleCaseHeadline(text) {
  if (!text || text.length < 8 || !text.includes(" ")) return false;
  const words = text.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  if (words.length < 2) return false;
  const capitalized = words.filter((w) => /^[A-Z]/.test(w));
  return capitalized.length / words.length >= 0.6;
}
function smartSentenceCase(text, preserveWords = DEFAULT_PRESERVE_WORDS) {
  if (!text) return "";
  const keep = preserveWords.map((w) => w.toLowerCase());
  const isKept = (word) => {
    const lower = word.toLowerCase();
    return keep.some((k) => lower.includes(k));
  };
  return text.split(/(\s+)/).map((token) => {
    if (!token || /^\s+$/.test(token)) return token;
    const m = token.match(/^([^A-Za-z0-9]*)([A-Za-z0-9][A-Za-z0-9'/-]*)([^A-Za-z0-9]*)$/);
    if (!m) return token;
    const [, lead, core, trail] = m;
    if (core === "I") return token;
    if (isKept(core)) return token;
    if (/\d/.test(core)) return token;
    if (/[a-z][A-Z]/.test(core)) return token;
    return lead + core.charAt(0).toLowerCase() + core.slice(1) + trail;
  }).join("");
}
function hasTerminalPunctuation(text) {
  return /[.?!…]$/.test(text.trim());
}
function looksUntranslated(val, orig, targetLocale) {
  if (typeof val !== "string" || !val.trim()) return true;
  if (val === orig) return true;
  const stripTerminalPunct = (s) => s.trim().replace(/[.?!…]+$/, "");
  if (val.toLowerCase() === orig.toLowerCase()) return true;
  if (stripTerminalPunct(val).toLowerCase() === stripTerminalPunct(orig).toLowerCase()) return true;
  const script = SCRIPT_PATTERNS[targetLocale];
  if (script && !script.test(val) && /[A-Za-z]{3,}/.test(val)) return true;
  return false;
}
function splitLargeString(text, maxLen = 4e3) {
  if (!text || text.length <= maxLen) return [text];
  const parts = [];
  const paragraphs = text.split(/\n\n+/);
  let current = "";
  for (const para of paragraphs) {
    if (current && current.length + para.length + 2 > maxLen) {
      parts.push(current);
      current = "";
    }
    if (para.length > maxLen) {
      const sentences = para.split(/(?<=[.?!])\s+/);
      for (const sent of sentences) {
        if (current && current.length + sent.length + 1 > maxLen) {
          parts.push(current);
          current = "";
        }
        if (sent.length > maxLen) {
          for (let i = 0; i < sent.length; i += maxLen) {
            parts.push(sent.slice(i, i + maxLen));
          }
        } else {
          current = current ? `${current} ${sent}` : sent;
        }
      }
    } else {
      current = current ? `${current}

${para}` : para;
    }
  }
  if (current) parts.push(current);
  return parts.length > 0 ? parts : [text];
}
function buildRetryVariants(orig, fallbackRetry) {
  const preserveWords = fallbackRetry?.preserveWords?.length ? [...DEFAULT_PRESERVE_WORDS, ...fallbackRetry.preserveWords] : DEFAULT_PRESERVE_WORDS;
  const retryAll = fallbackRetry?.retryAllEchoes ?? true;
  const headline = isTitleCaseHeadline(orig);
  if (!headline && !retryAll) return [];
  let base = orig.trim();
  let hadArrow = false;
  if (base.endsWith("\u2192")) {
    hadArrow = true;
    base = base.slice(0, -1).trim();
  }
  if (!base) return [];
  const stripAddedPeriod = !hasTerminalPunctuation(base);
  const normalized = smartSentenceCase(base, preserveWords);
  const variants = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (input, addedPeriod) => {
    if (!input || seen.has(input)) return;
    seen.add(input);
    variants.push({ input, addedPeriod, hadArrow, stripAddedPeriod });
  };
  if (headline || normalized !== base) {
    push(normalized, false);
  }
  if (!hasTerminalPunctuation(normalized)) {
    push(`${normalized}.`, true);
  }
  return variants;
}
function restoreRetryResult(res, variant) {
  let out = res.trim();
  if (variant.stripAddedPeriod) {
    out = out.replace(/[.]+$/, "");
  }
  if (variant.hadArrow) {
    out = `${out} \u2192`;
  }
  return out;
}
async function translateBatchViaLibreDetailed(strings, targetLocale, sourceLocale = "en", baseUrl = "http://127.0.0.1:5000", apiKey, chunkSize = 30, maxRetries = 3, onChunk, fallbackRetry) {
  const translationMap = /* @__PURE__ */ new Map();
  const failed = /* @__PURE__ */ new Set();
  if (strings.length === 0) return { map: translationMap, failed };
  const workStrings = [];
  for (const s of strings) {
    if (!s || !s.trim()) {
      translationMap.set(s, s);
    } else {
      workStrings.push(s);
    }
  }
  if (workStrings.length === 0) {
    return { map: translationMap, failed };
  }
  const headers = {
    "Content-Type": "application/json",
    Connection: "keep-alive"
  };
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  const MAX_CHUNK_CHARS = 5e3;
  const attemptChunk = async (chunk, timeoutMs = 6e4, retries = maxRetries) => {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const res = await fetch(`${baseUrl}/translate`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            q: chunk,
            source: sourceLocale,
            target: targetLocale,
            format: "text",
            ...apiKey ? { api_key: apiKey } : {}
          })
        });
        if (res.ok) {
          const data = await res.json();
          const arr = Array.isArray(data.translatedText) ? data.translatedText : [data.translatedText];
          if (arr.length === chunk.length) {
            return arr.map((t) => decodeHtmlEntities(t ?? ""));
          }
          console.warn(
            `[auto-translate] Chunk response length mismatch (${arr.length} != ${chunk.length}), retrying...`
          );
        } else {
          const errText = await res.text();
          console.warn(`[auto-translate] Attempt ${attempt}/${retries} returned HTTP ${res.status}: ${errText}`);
        }
      } catch (err) {
        console.warn(`[auto-translate] Attempt ${attempt}/${retries} error: ${err.message}`);
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }
    return null;
  };
  const retryEchoVariants = async (echoes) => {
    const rescued = /* @__PURE__ */ new Map();
    if (fallbackRetry?.enabled === false || echoes.length === 0) return rescued;
    const jobs = [];
    const variantInputs = [];
    const variantInputIndex = /* @__PURE__ */ new Map();
    for (const orig of echoes) {
      const variants = buildRetryVariants(orig, fallbackRetry);
      if (variants.length === 0) continue;
      jobs.push({ orig, variants });
      for (const v of variants) {
        if (!variantInputIndex.has(v.input)) {
          variantInputIndex.set(v.input, variantInputs.length);
          variantInputs.push(v.input);
        }
      }
    }
    if (jobs.length === 0 || variantInputs.length === 0) return rescued;
    const variantResults = /* @__PURE__ */ new Map();
    const batch = await attemptChunk(variantInputs, 4e4, 2);
    if (batch && batch.length === variantInputs.length) {
      variantInputs.forEach((input, i) => {
        if (batch[i] !== void 0) variantResults.set(input, batch[i]);
      });
    } else {
      for (const input of variantInputs) {
        const one = await attemptChunk([input], 15e3, 1);
        if (one && one[0] !== void 0) variantResults.set(input, one[0]);
      }
    }
    for (const { orig, variants } of jobs) {
      for (const variant of variants) {
        const res = variantResults.get(variant.input);
        if (res !== void 0 && !looksUntranslated(res, variant.input, targetLocale)) {
          rescued.set(orig, restoreRetryResult(res, variant));
          break;
        }
      }
    }
    return rescued;
  };
  const normalStrings = [];
  for (const s of workStrings) {
    if (s.length > MAX_CHUNK_CHARS) {
      const parts = splitLargeString(s, MAX_CHUNK_CHARS);
      const translatedParts = [];
      let partFailed = false;
      for (const part of parts) {
        const trans = await attemptChunk([part]);
        if (trans && !looksUntranslated(trans[0], part, targetLocale)) {
          translatedParts.push(trans[0]);
        } else {
          const rescued = await retryEchoVariants([part]);
          const r = rescued.get(part);
          if (r !== void 0) {
            translatedParts.push(r);
          } else {
            partFailed = true;
            break;
          }
        }
      }
      if (!partFailed) {
        translationMap.set(s, translatedParts.join("\n\n"));
      } else {
        failed.add(s);
      }
    } else {
      normalStrings.push(s);
    }
  }
  const chunks = [];
  let cur = [];
  let curChars = 0;
  for (const s of normalStrings) {
    const len = s.length;
    if (cur.length >= chunkSize || curChars + len > MAX_CHUNK_CHARS) {
      if (cur.length > 0) chunks.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(s);
    curChars += len;
  }
  if (cur.length) chunks.push(cur);
  for (const chunk of chunks) {
    const translated = await attemptChunk(chunk);
    if (translated) {
      const echoes = [];
      chunk.forEach((orig, idx) => {
        if (looksUntranslated(translated[idx], orig, targetLocale)) {
          echoes.push(orig);
        } else {
          translationMap.set(orig, translated[idx]);
        }
      });
      let failedInChunk2 = 0;
      if (echoes.length > 0) {
        const rescued = await retryEchoVariants(echoes);
        for (const orig of echoes) {
          const r = rescued.get(orig);
          if (r !== void 0) {
            translationMap.set(orig, r);
          } else {
            failed.add(orig);
            failedInChunk2++;
          }
        }
      }
      if (onChunk) onChunk(chunk.length - failedInChunk2, failedInChunk2);
      if (failedInChunk2 > 0) {
        console.warn(`[auto-translate] ${failedInChunk2}/${chunk.length} strings came back untranslated (source echo) \u2014 left untranslated, not saved as source`);
      }
      continue;
    }
    console.warn(
      `[auto-translate] Chunk of ${chunk.length} strings failed, falling back to per-string requests...`
    );
    let failedInChunk = 0;
    for (const s of chunk) {
      const one = await attemptChunk([s], 15e3, 1);
      if (one && !looksUntranslated(one[0], s, targetLocale)) {
        translationMap.set(s, one[0]);
        continue;
      }
      const rescued = await retryEchoVariants([s]);
      const r = rescued.get(s);
      if (r !== void 0) {
        translationMap.set(s, r);
      } else {
        failed.add(s);
        failedInChunk++;
      }
    }
    if (onChunk) onChunk(chunk.length - failedInChunk, failedInChunk);
    if (failedInChunk > 0) {
      console.error(`[auto-translate] ${failedInChunk} strings failed even after per-string fallback. Left untranslated (not saved as source).`);
    }
  }
  return { map: translationMap, failed };
}
async function translateBatchViaLibre(strings, targetLocale, sourceLocale = "en", baseUrl = "http://127.0.0.1:5000", apiKey, chunkSize = 30, maxRetries = 3, onChunk, fallbackRetry) {
  const { map } = await translateBatchViaLibreDetailed(
    strings,
    targetLocale,
    sourceLocale,
    baseUrl,
    apiKey,
    chunkSize,
    maxRetries,
    onChunk,
    fallbackRetry
  );
  return map;
}

// src/engine/lexical-compressor.ts
function isLexicalNode(val) {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const obj = val;
  return obj.root !== void 0 && typeof obj.root === "object" && obj.root !== null && (obj.root.type === "root" || Array.isArray(obj.root.children));
}
function extractLexicalTextNodes(node, map = /* @__PURE__ */ new Map()) {
  if (Array.isArray(node)) {
    for (const item of node) {
      extractLexicalTextNodes(item, map);
    }
  } else if (node && typeof node === "object") {
    if (node.type === "text" && typeof node.text === "string" && node.text.trim() && !shouldSkipValue(node.text)) {
      const key = `t_${map.size}`;
      map.set(key, node.text);
    }
    for (const k of Object.keys(node)) {
      extractLexicalTextNodes(node[k], map);
    }
  }
  return map;
}

// src/crawler/database-crawler.ts
var { Pool } = pg;
var DatabaseCrawler = class {
  options;
  pool = null;
  currentProgress = {
    status: "idle"
  };
  constructor(options = {}) {
    this.options = {
      sourceLocale: options.sourceLocale || "en",
      targetLocales: options.targetLocales || ["es", "fr", "ar", "pt", "de", "ru", "ja", "it"],
      engineUrl: options.engineUrl || process.env.LIBRETRANSLATE_URL || "http://127.0.0.1:5000",
      apiKey: options.apiKey || process.env.LIBRETRANSLATE_API_KEY,
      isLive: options.isLive ?? true,
      includeVersions: options.includeVersions ?? false,
      onlyTables: options.onlyTables,
      customValueExclusions: options.customValueExclusions,
      customValuePatterns: options.customValuePatterns,
      fallbackRetry: options.fallbackRetry,
      onProgress: options.onProgress,
      connectionString: options.connectionString || process.env.DATABASE_URL
    };
  }
  updateProgress(patch) {
    this.currentProgress = { ...this.currentProgress, ...patch };
    if (this.options.onProgress) {
      this.options.onProgress(this.currentProgress);
    }
  }
  async queryWithRetry(sql, params, maxRetries = 5) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await this.pool.query({ text: sql, values: params, query_timeout: 12e4 });
      } catch (err) {
        console.warn(`[auto-translate] DB query retry ${attempt}/${maxRetries} (${err.message})...`);
        if (attempt === maxRetries) throw err;
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }
  }
  async run() {
    const connStr = this.options.connectionString || process.env.DATABASE_URL;
    if (!connStr) {
      throw new Error("[auto-translate] DATABASE_URL is not configured");
    }
    this.pool = new Pool({
      connectionString: connStr,
      max: 10,
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 6e4,
      keepAlive: true,
      keepAliveInitialDelayMillis: 1e4,
      statement_timeout: 12e4
    });
    this.pool.on("error", (err) => {
      console.warn("[auto-translate] Idle client disconnected (automatically purged from pool):", err.message);
    });
    const sourceLocale = this.options.sourceLocale;
    const targetLocales = this.options.targetLocales;
    const engineUrl = this.options.engineUrl;
    const isLive = this.options.isLive;
    const includeVersions = this.options.includeVersions !== false;
    const valExclusionsSet = this.options.customValueExclusions ? new Set(this.options.customValueExclusions) : void 0;
    const valPatterns = this.options.customValuePatterns;
    this.updateProgress({
      status: "running",
      startTime: Date.now(),
      totalTables: 0,
      processedTables: 0,
      totalStrings: 0,
      translatedStrings: 0,
      failedStrings: 0,
      insertedRows: 0,
      updatedRows: 0,
      skippedRows: 0
    });
    try {
      const tablesRes = await this.queryWithRetry(`
        SELECT DISTINCT table_name 
        FROM information_schema.columns 
        WHERE table_schema = 'public' AND column_name = '_locale'
        ORDER BY table_name
      `);
      let tables = tablesRes.rows.map((r) => r.table_name).filter((t) => !t.startsWith("_") || includeVersions && t.includes("_v_"));
      if (this.options.onlyTables && this.options.onlyTables.length > 0) {
        tables = tables.filter(
          (t) => this.options.onlyTables.some((ot) => t === ot || t.startsWith(`${ot}_`))
        );
      }
      const fkRes = await this.queryWithRetry(`
        SELECT
          conrelid::regclass::text AS child_table,
          confrelid::regclass::text AS parent_table
        FROM pg_constraint
        WHERE contype = 'f' AND connamespace = 'public'::regnamespace
      `);
      const childToParentTableMap = /* @__PURE__ */ new Map();
      for (const r of fkRes.rows) {
        const child = r.child_table.replace(/^"|"$/g, "");
        const parent = r.parent_table.replace(/^"|"$/g, "");
        childToParentTableMap.set(child, parent);
      }
      const allColsRes = await this.queryWithRetry(`
        SELECT table_name, column_name, data_type 
        FROM information_schema.columns 
        WHERE table_schema = 'public'
      `);
      const tableColumnsMap = /* @__PURE__ */ new Map();
      for (const r of allColsRes.rows) {
        if (!tableColumnsMap.has(r.table_name)) {
          tableColumnsMap.set(r.table_name, []);
        }
        tableColumnsMap.get(r.table_name).push({ name: r.column_name, type: r.data_type });
      }
      this.updateProgress({ totalTables: tables.length });
      console.log(`[auto-translate] \u{1F4CB} Found ${tables.length} localized tables to scan.`);
      let processedCount = 0;
      for (const table of tables) {
        processedCount++;
        this.updateProgress({ processedTables: processedCount, currentTable: table });
        try {
          const columns = tableColumnsMap.get(table) || [];
          const parentTable = childToParentTableMap.get(table);
          const parentIsLocalized = parentTable ? tables.includes(parentTable) : false;
          const allRows = [];
          const hasIdColumn = columns.some((c) => c.name === "id");
          if (hasIdColumn) {
            const batchSize = 100;
            let afterId = void 0;
            for (; ; ) {
              const batch = afterId === void 0 ? await this.queryWithRetry(`SELECT * FROM "${table}" ORDER BY "id" LIMIT ${batchSize}`) : await this.queryWithRetry(`SELECT * FROM "${table}" WHERE "id" > $1 ORDER BY "id" LIMIT ${batchSize}`, [afterId]);
              allRows.push(...batch.rows);
              if (batch.rows.length < batchSize) break;
              afterId = batch.rows[batch.rows.length - 1].id;
            }
          } else {
            const allRowsRes = await this.queryWithRetry(`SELECT * FROM "${table}"`);
            allRows.push(...allRowsRes.rows);
          }
          const sourceRows = [];
          const existingRowsById = /* @__PURE__ */ new Map();
          const existingRowsByUuid = /* @__PURE__ */ new Map();
          const existingRowsByParent = /* @__PURE__ */ new Map();
          for (const r of allRows) {
            if (r._locale === sourceLocale) {
              sourceRows.push(r);
            }
            if (typeof r.id === "string") {
              existingRowsById.set(r.id, r);
            }
            if (typeof r._uuid === "string" && r._locale) {
              existingRowsByUuid.set(`${r._uuid}_${r._locale}`, r);
            }
            if (r._parent_id !== void 0 && r._locale) {
              existingRowsByParent.set(`${r._parent_id}_${r._locale}`, r);
            }
          }
          if (sourceRows.length === 0) {
            continue;
          }
          const findTargetRow = (sourceRow, targetLocale) => {
            const isIdString = typeof sourceRow.id === "string";
            const isParentIdString = typeof sourceRow._parent_id === "string";
            const cleanId = isIdString ? sourceRow.id.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "") : null;
            const targetId = isIdString ? `${cleanId}_${targetLocale}` : null;
            const cleanUuid = typeof sourceRow._uuid === "string" ? sourceRow._uuid.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "") : null;
            const targetUuid = cleanUuid ? `${cleanUuid}_${targetLocale}` : null;
            const cleanParentId = isParentIdString ? sourceRow._parent_id.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "") : null;
            const targetParentId = sourceRow._parent_id !== void 0 ? isParentIdString && parentIsLocalized ? `${cleanParentId}_${targetLocale}` : sourceRow._parent_id : null;
            if (isIdString && targetId) return existingRowsById.get(targetId);
            if (targetUuid) return existingRowsByUuid.get(`${targetUuid}`);
            if (sourceRow._parent_id !== void 0) return existingRowsByParent.get(`${targetParentId}_${targetLocale}`);
            return void 0;
          };
          const localesNeedingTranslation = [];
          for (const targetLocale of targetLocales) {
            const isNeeded = sourceRows.some((sourceRow) => {
              const existing = findTargetRow(sourceRow, targetLocale);
              if (!existing) return true;
              return sourceRowHasUntranslatedFields(sourceRow, existing, columns, valExclusionsSet, valPatterns);
            });
            if (isNeeded) {
              localesNeedingTranslation.push(targetLocale);
            }
          }
          if (localesNeedingTranslation.length === 0) {
            this.updateProgress({
              skippedRows: (this.currentProgress.skippedRows || 0) + sourceRows.length * targetLocales.length
            });
            continue;
          }
          const stringsByLocale = /* @__PURE__ */ new Map();
          for (const targetLocale of localesNeedingTranslation) {
            stringsByLocale.set(targetLocale, /* @__PURE__ */ new Set());
          }
          const collectLexical = (localeSet, val) => {
            if (isLexicalNode(val)) {
              const leaves = extractLexicalTextNodes(val);
              for (const str of leaves.values()) {
                if (!shouldSkipValue(str, valExclusionsSet, valPatterns)) localeSet.add(str);
              }
            }
          };
          for (const targetLocale of localesNeedingTranslation) {
            const localeSet = stringsByLocale.get(targetLocale);
            for (const sourceRow of sourceRows) {
              const existing = findTargetRow(sourceRow, targetLocale);
              if (!existing) {
                for (const col of columns) {
                  if (!isTranslatableColumn(col)) continue;
                  const val = sourceRow[col.name];
                  if (col.type === "jsonb" || col.type === "json") {
                    collectLexical(localeSet, val);
                  } else if (typeof val === "string" && val.trim() && !shouldSkipValue(val, valExclusionsSet, valPatterns)) {
                    localeSet.add(val);
                  }
                }
                continue;
              }
              for (const col of columns) {
                if (!isTranslatableColumn(col)) continue;
                const cur = existing[col.name];
                const val = sourceRow[col.name];
                if (col.type === "jsonb" || col.type === "json") {
                  if (val && (!cur || JSON.stringify(cur) === JSON.stringify(val) || hasUntranslatedLexicalNodes(val, cur, valExclusionsSet, valPatterns))) {
                    collectLexical(localeSet, val);
                  }
                } else if (typeof val === "string" && val.trim() && !shouldSkipValue(val, valExclusionsSet, valPatterns)) {
                  if (!cur || cur === val) localeSet.add(val);
                }
              }
            }
          }
          const perLocaleCounts = localesNeedingTranslation.map(
            (l) => `${l}:${stringsByLocale.get(l).size}`
          );
          this.updateProgress({
            totalStrings: (this.currentProgress.totalStrings || 0) + localesNeedingTranslation.reduce((sum, l) => sum + stringsByLocale.get(l).size, 0)
          });
          console.log(
            `[auto-translate] Processing ${table}: ${sourceRows.length} source rows, ${perLocaleCounts.join(" ")}...`
          );
          const localesToRun = targetLocales.filter((l) => localesNeedingTranslation.includes(l)).filter((l) => (stringsByLocale.get(l)?.size ?? 0) > 0);
          let localeCursor = 0;
          const runLocale = async (targetLocale) => {
            const localeStrings = Array.from(stringsByLocale.get(targetLocale) || []);
            if (localeStrings.length === 0) return;
            const translationMap = await translateBatchViaLibre(
              localeStrings,
              targetLocale,
              sourceLocale,
              engineUrl,
              this.options.apiKey,
              15,
              3,
              // Increment counter per chunk so progress is visible in real time
              (succeededCount, failedCount) => {
                this.updateProgress({
                  translatedStrings: (this.currentProgress.translatedStrings || 0) + succeededCount,
                  failedStrings: (this.currentProgress.failedStrings || 0) + (failedCount || 0)
                });
              },
              this.options.fallbackRetry
            );
            for (const sourceRow of sourceRows) {
              const isIdString = typeof sourceRow.id === "string";
              const isParentIdString = typeof sourceRow._parent_id === "string";
              const cleanId = isIdString ? sourceRow.id.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "") : null;
              const targetId = isIdString ? `${cleanId}_${targetLocale}` : null;
              const cleanUuid = typeof sourceRow._uuid === "string" ? sourceRow._uuid.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "") : null;
              const targetUuid = cleanUuid ? `${cleanUuid}_${targetLocale}` : null;
              const cleanParentId = isParentIdString ? sourceRow._parent_id.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "") : null;
              const targetParentId = sourceRow._parent_id !== void 0 ? isParentIdString && parentIsLocalized ? `${cleanParentId}_${targetLocale}` : sourceRow._parent_id : null;
              let existingRow = null;
              if (isIdString && targetId) {
                existingRow = existingRowsById.get(targetId) || null;
              } else if (targetUuid) {
                existingRow = existingRowsByUuid.get(`${targetUuid}`) || null;
              } else if (sourceRow._parent_id !== void 0) {
                existingRow = existingRowsByParent.get(`${targetParentId}_${targetLocale}`) || null;
              }
              if (existingRow) {
                const updates = {};
                let needsUpdate = false;
                for (const col of columns) {
                  if (!isTranslatableColumn(col)) continue;
                  const cur = existingRow[col.name];
                  const src = sourceRow[col.name];
                  if (col.type === "jsonb" || col.type === "json") {
                    if (src && (!cur || JSON.stringify(cur) === JSON.stringify(src) || hasUntranslatedLexicalNodes(src, cur, valExclusionsSet, valPatterns))) {
                      updates[col.name] = applyLexicalTranslations(src, translationMap);
                      needsUpdate = true;
                    }
                  } else if (typeof src === "string" && src.trim() && !shouldSkipValue(src, valExclusionsSet, valPatterns)) {
                    if (!cur || cur === src) {
                      updates[col.name] = translationMap.get(src) || src;
                      needsUpdate = true;
                    }
                  }
                }
                if (needsUpdate && isLive) {
                  const setClauses = [];
                  const values = [];
                  let idx = 1;
                  for (const [k, v] of Object.entries(updates)) {
                    setClauses.push(`"${k}" = $${idx++}`);
                    values.push(typeof v === "object" && v !== null ? JSON.stringify(v) : v);
                  }
                  if (existingRow.id !== void 0) {
                    values.push(existingRow.id);
                    await this.queryWithRetry(
                      `UPDATE "${table}" SET ${setClauses.join(", ")} WHERE "id" = $${idx}`,
                      values
                    );
                  } else if (sourceRow._parent_id !== void 0) {
                    values.push(targetParentId, targetLocale);
                    await this.queryWithRetry(
                      `UPDATE "${table}" SET ${setClauses.join(", ")} WHERE "_parent_id" = $${idx++} AND "_locale" = $${idx}`,
                      values
                    );
                  }
                  this.updateProgress({ updatedRows: (this.currentProgress.updatedRows || 0) + 1 });
                }
              } else {
                const newRow = {};
                for (const col of columns) {
                  const colName = col.name;
                  const srcVal = sourceRow[colName];
                  if (colName === "_locale") {
                    newRow[colName] = targetLocale;
                  } else if (colName === "id" && isIdString) {
                    newRow[colName] = targetId;
                  } else if (colName === "_uuid" && typeof srcVal === "string" && srcVal.trim()) {
                    const cleanVal = srcVal.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "");
                    newRow[colName] = `${cleanVal}_${targetLocale}`;
                  } else if (colName === "_parent_id") {
                    newRow[colName] = targetParentId;
                  } else if (colName === "published_locale") {
                    newRow[colName] = targetLocale;
                  } else if (col.type === "jsonb" || col.type === "json") {
                    newRow[colName] = srcVal ? applyLexicalTranslations(srcVal, translationMap) : srcVal;
                  } else if (typeof srcVal === "string" && srcVal.trim() && isTranslatableColumn(col)) {
                    newRow[colName] = translationMap.get(srcVal) || srcVal;
                  } else {
                    newRow[colName] = srcVal;
                  }
                }
                if (isLive) {
                  const colNames = Object.keys(newRow).filter((k) => k !== "id" || isIdString);
                  const colSql = colNames.map((c) => `"${c}"`).join(", ");
                  const valPlaceholders = colNames.map((_, i) => `$${i + 1}`).join(", ");
                  const values = colNames.map((c) => {
                    const v = newRow[c];
                    return typeof v === "object" && v !== null ? JSON.stringify(v) : v;
                  });
                  await this.queryWithRetry(
                    `INSERT INTO "${table}" (${colSql}) VALUES (${valPlaceholders}) ON CONFLICT DO NOTHING;`,
                    values
                  );
                }
                this.updateProgress({ insertedRows: (this.currentProgress.insertedRows || 0) + 1 });
              }
            }
            await new Promise((r) => setTimeout(r, 50));
          };
          const workerCount = Math.min(4, localesToRun.length);
          let workerCursor = 0;
          await Promise.all(
            Array.from({ length: workerCount }, async () => {
              while (workerCursor < localesToRun.length) {
                const targetLocale = localesToRun[workerCursor++];
                await runLocale(targetLocale);
              }
            })
          );
        } catch (tableErr) {
          console.error(`[auto-translate] \u26A0\uFE0F Error on table ${table}: ${tableErr.message}. Skipping...`);
          this.updateProgress({
            skippedRows: (this.currentProgress.skippedRows || 0) + 1
          });
        }
      }
      this.updateProgress({
        status: "completed",
        endTime: Date.now()
      });
      console.log(`[auto-translate] \u{1F389} Bulk database translation finished successfully!`);
      return this.currentProgress;
    } catch (err) {
      this.updateProgress({
        status: "failed",
        endTime: Date.now(),
        error: err.message
      });
      throw err;
    } finally {
      if (this.pool) {
        await this.pool.end();
      }
    }
  }
};
function isTranslatableColumn(col) {
  if (!isTranslatableField(col.name)) return false;
  return ["character varying", "text", "jsonb", "json"].includes(col.type);
}
function sourceRowHasUntranslatedFields(src, cur, columns, customValueExclusions, customValuePatterns) {
  for (const col of columns) {
    if (!isTranslatableColumn(col)) continue;
    if (fieldNeedsTranslation(src[col.name], cur[col.name], col, customValueExclusions, customValuePatterns)) return true;
  }
  return false;
}
function fieldNeedsTranslation(src, cur, col, customValueExclusions, customValuePatterns) {
  if (col.type === "jsonb" || col.type === "json") {
    if (!src) return false;
    if (!cur || JSON.stringify(cur) === JSON.stringify(src)) {
      return hasTranslatableLexicalText(src, customValueExclusions, customValuePatterns);
    }
    return hasUntranslatedLexicalNodes(src, cur, customValueExclusions, customValuePatterns);
  }
  if (typeof src === "string" && src.trim() && !shouldSkipValue(src, customValueExclusions, customValuePatterns)) {
    return !cur || cur === src;
  }
  return false;
}
function hasTranslatableLexicalText(node, customValueExclusions, customValuePatterns) {
  if (!isLexicalNode(node)) return false;
  for (const str of extractLexicalTextNodes(node).values()) {
    if (!shouldSkipValue(str, customValueExclusions, customValuePatterns)) return true;
  }
  return false;
}
function hasUntranslatedLexicalNodes(src, cur, customValueExclusions, customValuePatterns) {
  if (!isLexicalNode(src)) return false;
  if (!cur || !isLexicalNode(cur)) return true;
  const curTexts = new Set(extractLexicalTextNodes(cur).values());
  for (const str of extractLexicalTextNodes(src).values()) {
    if (shouldSkipValue(str, customValueExclusions, customValuePatterns)) continue;
    if (str.length >= 20 && str.includes(" ") && curTexts.has(str)) return true;
  }
  return false;
}
function applyLexicalTranslations(node, map) {
  if (Array.isArray(node)) {
    return node.map((item) => applyLexicalTranslations(item, map));
  } else if (node && typeof node === "object") {
    const copy = { ...node };
    if (copy.type === "text" && typeof copy.text === "string" && copy.text.trim()) {
      copy.text = map.get(copy.text) || copy.text;
    }
    for (const k of Object.keys(copy)) {
      copy[k] = applyLexicalTranslations(copy[k], map);
    }
    return copy;
  }
  return node;
}

export {
  DatabaseCrawler
};
//# sourceMappingURL=chunk-SKP5YOUO.js.map