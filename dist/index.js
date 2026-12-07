import pg from 'pg';

// src/queue/translation-queue.ts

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
async function checkLibreTranslateHealth(baseUrl = "http://127.0.0.1:5000", apiKey) {
  try {
    const headers = {
      Connection: "keep-alive"
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
    const res = await fetch(`${baseUrl}/languages`, {
      signal: AbortSignal.timeout(2e4),
      headers
    });
    if (!res.ok) {
      return { ok: false, languages: [], error: `HTTP ${res.status}` };
    }
    const list = await res.json();
    const codes = Array.isArray(list) ? list.map((l) => l.code) : [];
    return { ok: true, languages: codes };
  } catch (err) {
    return { ok: false, languages: [], error: err.message };
  }
}
async function translateSingleText(text, targetLocale, sourceLocale = "en", baseUrl = "http://127.0.0.1:5000", apiKey, maxRetries = 3) {
  if (!text || !text.trim()) return text;
  const headers = {
    "Content-Type": "application/json",
    Connection: "keep-alive"
  };
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(`${baseUrl}/translate`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(25e3),
        body: JSON.stringify({
          q: text,
          source: sourceLocale,
          target: targetLocale,
          format: text.includes("<") ? "html" : "text",
          ...apiKey ? { api_key: apiKey } : {}
        })
      });
      if (!res.ok) {
        throw new Error(`LibreTranslate error HTTP ${res.status}: ${await res.text()}`);
      }
      const data = await res.json();
      const translated = Array.isArray(data.translatedText) ? data.translatedText[0] : data.translatedText;
      if (looksUntranslated(translated, text, targetLocale)) {
        throw new Error("Translation came back as source echo");
      }
      return decodeHtmlEntities(translated || text);
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) {
        console.warn(`[auto-translate] Failed translating string after ${maxRetries} attempts: ${err.message}`);
        throw new Error(`Failed translating string after ${maxRetries} attempts: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, attempt * 1e3));
    }
  }
  throw lastError || new Error("Failed translating string");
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
async function translateJsonObjectViaLibre(obj, targetLocale, sourceLocale = "en", baseUrl = "http://127.0.0.1:5000", apiKey) {
  const keys = Object.keys(obj);
  if (keys.length === 0) return {};
  const translatableEntries = [];
  const result = { ...obj };
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string" && value.trim()) {
      translatableEntries.push({ key, value });
    }
  }
  if (translatableEntries.length === 0) return result;
  const values = translatableEntries.map((e) => e.value);
  const map = await translateBatchViaLibre(values, targetLocale, sourceLocale, baseUrl, apiKey);
  translatableEntries.forEach((entry) => {
    const trans = map.get(entry.value);
    if (trans) {
      result[entry.key] = trans;
    }
  });
  return result;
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
function applyLexicalTextNodes(node, translatedMap, counter = { idx: 0 }) {
  if (Array.isArray(node)) {
    return node.map((item) => applyLexicalTextNodes(item, translatedMap, counter));
  } else if (node && typeof node === "object") {
    const copy = { ...node };
    if (copy.type === "text" && typeof copy.text === "string" && copy.text.trim() && !shouldSkipValue(copy.text)) {
      const key = `t_${counter.idx++}`;
      if (translatedMap[key] !== void 0) {
        copy.text = translatedMap[key];
      }
    }
    for (const k of Object.keys(copy)) {
      copy[k] = applyLexicalTextNodes(copy[k], translatedMap, counter);
    }
    return copy;
  }
  return node;
}
async function translateLexicalAST(lexicalObj, targetLocale, sourceLocale = "en", engineUrl = "http://127.0.0.1:5000", apiKey) {
  if (!lexicalObj || !isLexicalNode(lexicalObj)) return lexicalObj;
  const textMap = extractLexicalTextNodes(lexicalObj);
  if (textMap.size === 0) return lexicalObj;
  const plainObj = Object.fromEntries(textMap.entries());
  const translatedMap = await translateJsonObjectViaLibre(
    plainObj,
    targetLocale,
    sourceLocale,
    engineUrl,
    apiKey
  );
  return applyLexicalTextNodes(lexicalObj, translatedMap);
}

// src/engine/document-translator.ts
var TEXT_LIKE_FIELD_TYPES = /* @__PURE__ */ new Set(["text", "textarea", "richText", "code"]);
function buildLocalizedTextFieldPaths(fields = []) {
  const allowlist = /* @__PURE__ */ new Set();
  const join = (base, part) => base ? `${base}.${part}` : part;
  const walk = (fieldList, basePath, inheritedLocalized) => {
    if (!Array.isArray(fieldList)) return;
    for (const f of fieldList) {
      if (!f || typeof f !== "object") continue;
      if (f.type === "tabs" && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          const tabLocalized = inheritedLocalized || tab?.localized === true;
          if (tab?.name) {
            walk(tab.fields, join(basePath, tab.name), tabLocalized);
          } else {
            walk(tab.fields, basePath, tabLocalized);
          }
        }
        continue;
      }
      if ((f.type === "row" || f.type === "collapsible") && Array.isArray(f.fields)) {
        walk(f.fields, basePath, inheritedLocalized);
        continue;
      }
      if (f.type === "group" && f.name) {
        walk(f.fields, join(basePath, f.name), inheritedLocalized || f.localized === true);
        continue;
      }
      if (f.type === "blocks" && f.name && Array.isArray(f.blocks)) {
        const localized = inheritedLocalized || f.localized === true;
        for (const block of f.blocks) {
          if (!block?.slug) continue;
          walk(block.fields, join(join(basePath, f.name), block.slug), localized);
        }
        continue;
      }
      if (f.type === "array" && f.name) {
        walk(f.fields, join(basePath, f.name), inheritedLocalized || f.localized === true);
        continue;
      }
      if (f.name && f.name !== "slug") {
        const localized = inheritedLocalized || f.localized === true;
        if (localized && TEXT_LIKE_FIELD_TYPES.has(f.type)) {
          allowlist.add(join(basePath, f.name));
        }
      }
    }
  };
  walk(fields, "", false);
  const prefixes = /* @__PURE__ */ new Set();
  for (const p of allowlist) {
    const parts = p.split(".");
    for (let i = 1; i <= parts.length; i++) {
      prefixes.add(parts.slice(0, i).join("."));
    }
  }
  return { allowlist, prefixes };
}
function fieldAllowedForExtraction(fieldPath, isLeaf, opts) {
  if (!opts?.allowlist) return true;
  if (isLeaf) return opts.allowlist.has(fieldPath);
  return opts.allowlistPrefixes?.has(fieldPath) ?? false;
}
function extractTranslatableStrings(obj, excludedFields = /* @__PURE__ */ new Set(), strings = /* @__PURE__ */ new Set(), allowSlug = false, customValueExclusions, customValuePatterns, opts, path = "") {
  if (!obj || typeof obj !== "object") return strings;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const itemPath = item && typeof item === "object" && typeof item.blockType === "string" ? path ? `${path}.${item.blockType}` : item.blockType : path;
      extractTranslatableStrings(
        item,
        excludedFields,
        strings,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        itemPath
      );
    }
    return strings;
  }
  if (isLexicalNode(obj)) {
    const textMap = extractLexicalTextNodes(obj);
    for (const text of textMap.values()) {
      if (!shouldSkipValue(text, customValueExclusions, customValuePatterns)) {
        strings.add(text);
      }
    }
    return strings;
  }
  const translateLayoutBlocks = opts?.translateLayoutBlocks ?? true;
  for (const [key, value] of Object.entries(obj)) {
    if (!isTranslatableField(key, excludedFields, allowSlug, translateLayoutBlocks)) continue;
    const fieldPath = path ? `${path}.${key}` : key;
    if (typeof value === "string") {
      if (!fieldAllowedForExtraction(fieldPath, true, opts)) continue;
      if (!shouldSkipValue(value, customValueExclusions, customValuePatterns)) {
        strings.add(value);
      }
    } else if (typeof value === "object" && value !== null) {
      if (!fieldAllowedForExtraction(fieldPath, false, opts)) continue;
      extractTranslatableStrings(
        value,
        excludedFields,
        strings,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        fieldPath
      );
    }
  }
  return strings;
}
function applyTranslationsToDocument(obj, translationMap, excludedFields = /* @__PURE__ */ new Set(), allowSlug = false, customValueExclusions, customValuePatterns, opts, path = "") {
  if (obj === null || obj === void 0) return obj;
  if (typeof obj !== "object") {
    if (typeof obj === "string" && !shouldSkipValue(obj, customValueExclusions, customValuePatterns)) {
      return translationMap.get(obj) || obj;
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => {
      const itemPath = item && typeof item === "object" && typeof item.blockType === "string" ? path ? `${path}.${item.blockType}` : item.blockType : path;
      return applyTranslationsToDocument(
        item,
        translationMap,
        excludedFields,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        itemPath
      );
    });
  }
  if (isLexicalNode(obj)) {
    return applyLexicalASTWithMap(obj, translationMap, customValueExclusions, customValuePatterns);
  }
  const translateLayoutBlocks = opts?.translateLayoutBlocks ?? true;
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!isTranslatableField(key, excludedFields, allowSlug, translateLayoutBlocks)) {
      result[key] = value;
      continue;
    }
    const fieldPath = path ? `${path}.${key}` : key;
    if (!fieldAllowedForExtraction(fieldPath, typeof value !== "object" || value === null, opts)) {
      result[key] = value;
      continue;
    }
    if (typeof value === "string") {
      if (!shouldSkipValue(value, customValueExclusions, customValuePatterns)) {
        result[key] = translationMap.get(value) || value;
      } else {
        result[key] = value;
      }
    } else if (typeof value === "object" && value !== null) {
      result[key] = applyTranslationsToDocument(
        value,
        translationMap,
        excludedFields,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        fieldPath
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}
function applyLexicalASTWithMap(node, translationMap, customValueExclusions, customValuePatterns) {
  if (Array.isArray(node)) {
    return node.map(
      (item) => applyLexicalASTWithMap(item, translationMap, customValueExclusions, customValuePatterns)
    );
  } else if (node && typeof node === "object") {
    const copy = { ...node };
    if (copy.type === "text" && typeof copy.text === "string" && copy.text.trim() && !shouldSkipValue(copy.text, customValueExclusions, customValuePatterns)) {
      const translated = translationMap.get(copy.text);
      if (translated) {
        copy.text = translated;
      }
    }
    for (const k of Object.keys(copy)) {
      copy[k] = applyLexicalASTWithMap(
        copy[k],
        translationMap,
        customValueExclusions,
        customValuePatterns
      );
    }
    return copy;
  }
  return node;
}
function isValueEmpty(val) {
  if (val === null || val === void 0) return true;
  if (typeof val === "string" && val.trim() === "") return true;
  if (Array.isArray(val) && val.length === 0) return true;
  return false;
}
function isEchoLikeValue(existing, source, targetLocale) {
  if (typeof existing !== "string" || typeof source !== "string") return false;
  return looksUntranslated(existing, source, targetLocale || "en");
}
function isEchoLikeArray(existing, source, targetLocale) {
  if (!Array.isArray(existing) || !Array.isArray(source)) return false;
  if (existing.length !== source.length) return false;
  return existing.every((v, i) => v === source[i] || isEchoLikeValue(v, source[i], targetLocale));
}
function getBaseId(item) {
  if (!item || typeof item !== "object" || !item.id) return null;
  return String(item.id).replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "");
}
function mergeArraysPreservingExisting(translated, existing, source, treatSourceMatchAsFallback = true, opts) {
  if (!Array.isArray(existing) || existing.length === 0) return translated;
  if (!Array.isArray(translated) || translated.length === 0) return existing;
  if (typeof translated[0] !== "object" || translated[0] === null) {
    if (treatSourceMatchAsFallback && Array.isArray(source) && source.length > 0 && (JSON.stringify(existing) === JSON.stringify(source) || isEchoLikeArray(existing, source, opts?.targetLocale)) && !isValueEmpty(translated)) {
      return translated;
    }
    return existing;
  }
  const availableExisting = [...existing];
  const usedIndices = /* @__PURE__ */ new Set();
  const result = [];
  for (let i = 0; i < translated.length; i++) {
    const tItem = translated[i];
    if (!tItem || typeof tItem !== "object") {
      result.push(tItem);
      continue;
    }
    const tBaseId = getBaseId(tItem);
    const tBlockType = tItem.blockType;
    let matchIdx = -1;
    if (tBaseId) {
      matchIdx = availableExisting.findIndex((eItem, idx) => {
        if (usedIndices.has(idx)) return false;
        return getBaseId(eItem) === tBaseId;
      });
    }
    if (matchIdx === -1) {
      if (tBlockType) {
        if (i < availableExisting.length && !usedIndices.has(i) && availableExisting[i]?.blockType === tBlockType) {
          matchIdx = i;
        } else {
          matchIdx = availableExisting.findIndex(
            (eItem, idx) => !usedIndices.has(idx) && eItem?.blockType === tBlockType
          );
        }
      } else {
        if (i < availableExisting.length && !usedIndices.has(i) && !availableExisting[i]?.blockType) {
          matchIdx = i;
        }
      }
    }
    let sItem = void 0;
    if (Array.isArray(source)) {
      if (tBaseId) {
        sItem = source.find((s) => getBaseId(s) === tBaseId);
      }
      if (!sItem && i < source.length) {
        sItem = source[i];
      }
    }
    if (matchIdx !== -1) {
      usedIndices.add(matchIdx);
      result.push(
        mergePreservingExisting(
          tItem,
          availableExisting[matchIdx],
          sItem,
          treatSourceMatchAsFallback,
          opts
        )
      );
    } else {
      result.push(tItem);
    }
  }
  return result;
}
function mergePreservingExisting(translated, existing, source, treatSourceMatchAsFallback = true, opts) {
  if (translated === null || translated === void 0) return translated;
  if (existing === null || existing === void 0) return translated;
  if (typeof translated !== "object" || typeof existing !== "object") {
    if (isValueEmpty(existing)) return translated;
    if (treatSourceMatchAsFallback && source !== void 0 && (existing === source || isEchoLikeValue(existing, source, opts?.targetLocale)) && !isValueEmpty(translated)) {
      return translated;
    }
    return existing;
  }
  if (treatSourceMatchAsFallback && source && isLexicalNode(translated) && isLexicalNode(existing) && isLexicalNode(source) && JSON.stringify(existing) === JSON.stringify(source) && !isValueEmpty(translated)) {
    return translated;
  }
  if (Array.isArray(translated)) {
    if (Array.isArray(existing)) {
      return mergeArraysPreservingExisting(
        translated,
        existing,
        Array.isArray(source) ? source : void 0,
        treatSourceMatchAsFallback,
        opts
      );
    }
    return translated;
  }
  if (Array.isArray(existing)) {
    return translated;
  }
  const translateLayoutBlocks = opts?.translateLayoutBlocks ?? true;
  const result = {};
  const allKeys = /* @__PURE__ */ new Set([...Object.keys(translated), ...Object.keys(existing)]);
  for (const key of allKeys) {
    const tVal = translated[key];
    const eVal = existing[key];
    const sVal = source && typeof source === "object" ? source[key] : void 0;
    if (!isTranslatableField(key, void 0, false, translateLayoutBlocks)) {
      result[key] = tVal !== void 0 ? tVal : eVal;
      continue;
    }
    if (isValueEmpty(eVal)) {
      result[key] = tVal;
    } else if (typeof tVal === "object" && typeof eVal === "object" && tVal !== null && eVal !== null) {
      result[key] = mergePreservingExisting(tVal, eVal, sVal, treatSourceMatchAsFallback, opts);
    } else if (treatSourceMatchAsFallback && sVal !== void 0 && (eVal === sVal || isEchoLikeValue(eVal, sVal, opts?.targetLocale)) && !isValueEmpty(tVal)) {
      result[key] = tVal;
    } else {
      result[key] = eVal;
    }
  }
  return result;
}
async function translateDocument(doc, targetLocale, sourceLocale = "en", engineUrl = "http://127.0.0.1:5000", apiKey, excludedFields = [], allowSlug = false, customValueExclusions, customValuePatterns, fallbackRetry, options) {
  const { doc: translated } = await translateDocumentDetailed(
    doc,
    targetLocale,
    sourceLocale,
    engineUrl,
    apiKey,
    excludedFields,
    allowSlug,
    customValueExclusions,
    customValuePatterns,
    fallbackRetry,
    options
  );
  return translated;
}
async function translateDocumentDetailed(doc, targetLocale, sourceLocale = "en", engineUrl = "http://127.0.0.1:5000", apiKey, excludedFields = [], allowSlug = false, customValueExclusions, customValuePatterns, fallbackRetry, options) {
  const excludedSet = new Set(excludedFields);
  const valExclusionsSet = customValueExclusions ? new Set(customValueExclusions) : void 0;
  const stringSet = extractTranslatableStrings(
    doc,
    excludedSet,
    /* @__PURE__ */ new Set(),
    allowSlug,
    valExclusionsSet,
    customValuePatterns,
    options
  );
  const distinctStrings = Array.from(stringSet);
  if (distinctStrings.length === 0) {
    return { doc, failed: /* @__PURE__ */ new Set() };
  }
  const { map: translationMap, failed } = await translateBatchViaLibreDetailed(
    distinctStrings,
    targetLocale,
    sourceLocale,
    engineUrl,
    apiKey,
    15,
    3,
    void 0,
    fallbackRetry
  );
  const translatedDoc = applyTranslationsToDocument(
    doc,
    translationMap,
    excludedSet,
    allowSlug,
    valExclusionsSet,
    customValuePatterns,
    options
  );
  return { doc: translatedDoc, failed };
}

// src/engine/slugifier.ts
var NON_LATIN_LOCALES = /* @__PURE__ */ new Set([
  "ar",
  "ru",
  "ja",
  "zh",
  "ko",
  "he",
  "fa",
  "hi",
  "th",
  "el",
  "uk",
  "bg"
]);
function defaultSlugify(text, locale = "en", options = {}) {
  if (!text || typeof text !== "string") return "";
  const latinOnly = options.latinLocalesOnly ?? true;
  const maxLen = options.maxLength ?? 120;
  const isNonLatin = NON_LATIN_LOCALES.has(locale);
  if (latinOnly && isNonLatin) {
    return "";
  }
  let slug = text.trim();
  if (isNonLatin) {
    if (locale === "ar") {
      slug = slug.replace(/[\u064B-\u0652\u0670]/g, "");
    }
    slug = slug.normalize("NFC").toLowerCase();
    slug = slug.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  } else {
    if (locale === "de") {
      slug = slug.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "ae").replace(/Ö/g, "oe").replace(/Ü/g, "ue").replace(/ß/g, "ss");
    }
    slug = slug.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  const chars = Array.from(slug);
  if (chars.length > maxLen) {
    const cut = chars.slice(0, maxLen).join("");
    const lastHyphen = cut.lastIndexOf("-");
    slug = (lastHyphen > Math.floor(maxLen * 0.3) ? cut.slice(0, lastHyphen) : cut).replace(/-+$/, "");
  }
  return slug;
}

// src/engine/schema-translator.ts
var ENTITY_NAME_SKIP_TYPES = /* @__PURE__ */ new Set([
  "Organization",
  "Corporation",
  "Brand",
  "LocalBusiness",
  "Person",
  "EducationalOccupationalCredential"
]);
var TRANSLATABLE_SCHEMA_PROPERTIES = /* @__PURE__ */ new Set([
  "description",
  "headline",
  "alternativeHeadline",
  "caption",
  "text",
  "keywords",
  "articleBody",
  "disambiguatingDescription",
  "reviewBody",
  "serviceType",
  "slogan",
  "areaServed",
  "award",
  "abstract"
]);
var GLOBAL_ENTITY_FRAGMENTS = /* @__PURE__ */ new Set(["#organization", "#website", "#logo"]);
var STATIC_ASSET_EXTENSIONS = /\.(png|jpe?g|webp|svg|gif|avif|ico|pdf|mp4|mov|webm)$/i;
function localizeSchemaUrl(urlStr, targetLocale, siteUrl, customLocalizer) {
  if (!urlStr || typeof urlStr !== "string") return urlStr;
  if (!siteUrl || !urlStr.startsWith(siteUrl)) return urlStr;
  try {
    const parsed = new URL(urlStr);
    if (parsed.hash && GLOBAL_ENTITY_FRAGMENTS.has(parsed.hash.toLowerCase())) {
      return urlStr;
    }
    if (STATIC_ASSET_EXTENSIONS.test(parsed.pathname) || parsed.pathname.startsWith("/images/")) {
      return urlStr;
    }
    if (customLocalizer) {
      const localizedPath2 = customLocalizer(parsed.pathname, targetLocale);
      return `${siteUrl}${localizedPath2}${parsed.hash}`;
    }
    let cleanPath = parsed.pathname;
    const langPrefixMatch = cleanPath.match(/^\/([a-z]{2})(\/|$)/i);
    if (langPrefixMatch) {
      cleanPath = cleanPath.substring(langPrefixMatch[1].length + 1) || "/";
    }
    if (cleanPath === "/" || cleanPath === "") {
      return `${siteUrl}/${targetLocale}${parsed.hash}`;
    }
    const localizedPath = `/${targetLocale}${cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`}`;
    return `${siteUrl}${localizedPath}${parsed.hash}`;
  } catch {
    return urlStr;
  }
}
function extractTranslatableSchemaStrings(node, strings = /* @__PURE__ */ new Set(), customValueExclusions, customValuePatterns) {
  if (!node || typeof node !== "object") return strings;
  if (Array.isArray(node)) {
    for (const item of node) {
      extractTranslatableSchemaStrings(item, strings, customValueExclusions, customValuePatterns);
    }
    return strings;
  }
  if (Array.isArray(node["@graph"])) {
    for (const item of node["@graph"]) {
      extractTranslatableSchemaStrings(item, strings, customValueExclusions, customValuePatterns);
    }
    return strings;
  }
  const nodeType = node["@type"];
  const isSkipTypeName = nodeType && (Array.isArray(nodeType) ? nodeType.some((t) => ENTITY_NAME_SKIP_TYPES.has(String(t))) : ENTITY_NAME_SKIP_TYPES.has(String(nodeType)));
  for (const [key, value] of Object.entries(node)) {
    if (TRANSLATABLE_SCHEMA_PROPERTIES.has(key)) {
      if (typeof value === "string") {
        if (!shouldSkipValue(value, customValueExclusions, customValuePatterns)) {
          strings.add(value);
        }
      } else if (Array.isArray(value)) {
        for (const v of value) {
          if (typeof v === "string" && !shouldSkipValue(v, customValueExclusions, customValuePatterns)) {
            strings.add(v);
          }
        }
      }
    } else if (key === "name") {
      if (!isSkipTypeName && typeof value === "string") {
        if (!shouldSkipValue(value, customValueExclusions, customValuePatterns)) {
          strings.add(value);
        }
      }
    } else if (key === "knowsAbout" || key === "about") {
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string") {
            if (!shouldSkipValue(item, customValueExclusions, customValuePatterns)) {
              strings.add(item);
            }
          } else if (typeof item === "object" && item !== null) {
            extractTranslatableSchemaStrings(item, strings, customValueExclusions, customValuePatterns);
          }
        }
      }
    } else if (typeof value === "object" && value !== null) {
      extractTranslatableSchemaStrings(value, strings, customValueExclusions, customValuePatterns);
    }
  }
  return strings;
}
function applySchemaTranslations(node, translationMap, targetLocale, options = {}, customValueExclusions, customValuePatterns) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    return node.map(
      (item) => applySchemaTranslations(
        item,
        translationMap,
        targetLocale,
        options)
    );
  }
  const result = {};
  if (Array.isArray(node["@graph"])) {
    result["@context"] = node["@context"] || "https://schema.org";
    result["@graph"] = node["@graph"].map(
      (item) => applySchemaTranslations(
        item,
        translationMap,
        targetLocale,
        options)
    );
    return result;
  }
  const nodeType = node["@type"];
  const isSkipTypeName = nodeType && (Array.isArray(nodeType) ? nodeType.some((t) => ENTITY_NAME_SKIP_TYPES.has(String(t))) : ENTITY_NAME_SKIP_TYPES.has(String(nodeType)));
  for (const [key, value] of Object.entries(node)) {
    if (key === "inLanguage") {
      result[key] = targetLocale;
      continue;
    }
    if (key === "url" || key === "item") {
      if (typeof value === "string") {
        result[key] = localizeSchemaUrl(value, targetLocale, options.siteUrl, options.localizePath);
        continue;
      }
    }
    if (key === "@id" && typeof value === "string") {
      result[key] = localizeSchemaUrl(value, targetLocale, options.siteUrl, options.localizePath);
      continue;
    }
    if (TRANSLATABLE_SCHEMA_PROPERTIES.has(key)) {
      if (typeof value === "string") {
        result[key] = translationMap.get(value) || value;
      } else if (Array.isArray(value)) {
        result[key] = value.map((v) => typeof v === "string" ? translationMap.get(v) || v : v);
      } else {
        result[key] = value;
      }
    } else if (key === "name") {
      if (!isSkipTypeName && typeof value === "string") {
        result[key] = translationMap.get(value) || value;
      } else {
        result[key] = value;
      }
    } else if (key === "knowsAbout" || key === "about") {
      if (Array.isArray(value)) {
        result[key] = value.map((item) => {
          if (typeof item === "string") {
            return translationMap.get(item) || item;
          }
          if (typeof item === "object" && item !== null) {
            return applySchemaTranslations(
              item,
              translationMap,
              targetLocale,
              options);
          }
          return item;
        });
      } else {
        result[key] = value;
      }
    } else if (typeof value === "object" && value !== null) {
      result[key] = applySchemaTranslations(
        value,
        translationMap,
        targetLocale,
        options);
    } else {
      result[key] = value;
    }
  }
  const isCreativeWorkOrPage = nodeType && (Array.isArray(nodeType) ? nodeType.some((t) => ["WebPage", "WebSite", "Article", "FAQPage", "AboutPage", "ContactPage"].includes(String(t))) : ["WebPage", "WebSite", "Article", "FAQPage", "AboutPage", "ContactPage"].includes(String(nodeType)));
  if (isCreativeWorkOrPage && !result.inLanguage) {
    result.inLanguage = targetLocale;
  }
  return result;
}
async function translateSchemaJSONLD(schema, targetLocale, sourceLocale = "en", engineUrl, apiKey, options = {}, customValueExclusions, customValuePatterns, fallbackRetry) {
  if (!schema || typeof schema !== "object") return schema;
  const valExclSet = customValueExclusions ? new Set(customValueExclusions) : void 0;
  const distinctStrings = extractTranslatableSchemaStrings(
    schema,
    /* @__PURE__ */ new Set(),
    valExclSet,
    customValuePatterns
  );
  const stringArray = Array.from(distinctStrings);
  let translationMap = /* @__PURE__ */ new Map();
  if (stringArray.length > 0) {
    translationMap = await translateBatchViaLibre(
      stringArray,
      targetLocale,
      sourceLocale,
      engineUrl,
      apiKey,
      15,
      // chunkSize
      3,
      // maxRetries
      void 0,
      fallbackRetry
    );
  }
  return applySchemaTranslations(
    schema,
    translationMap,
    targetLocale,
    options);
}

// src/queue/translation-queue.ts
var { Pool } = pg;
var inFlightTranslations = /* @__PURE__ */ new Set();
function inFlightTranslationKey(entityType, slug, docId, locale) {
  return `${entityType}:${slug}:${docId ?? "global"}:${locale}`;
}
function isDocBeingTranslated(entityType, slug, docId) {
  const prefix = `${entityType}:${slug}:${docId ?? "global"}:`;
  for (const key of inFlightTranslations) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}
var TranslationQueue = class {
  queue = [];
  activeJobs = /* @__PURE__ */ new Map();
  debounceTimers = /* @__PURE__ */ new Map();
  payload = null;
  engineUrl;
  apiKey;
  excludedFieldsMap = /* @__PURE__ */ new Map();
  customFieldExclusions;
  customValueExclusions;
  customValuePatterns;
  fallbackRetry;
  slugOptions;
  schemaOptions;
  collectionsConfig;
  treatSourceMatchAsFallback;
  concurrency;
  sourceLocale;
  targetLocales;
  pool = null;
  dbReady = null;
  // Fork 1.4.0 (§2/§3/§4/§7)
  failLoudly;
  schemaAwareFiltering;
  translateLayoutBlocks;
  // Fork 1.4.0 (§2) engine health gate state: cached probe result (30s)
  // plus a single recheck timer so jobs resume after the engine recovers.
  engineHealthCache = null;
  engineDownLogged = false;
  healthRecheckTimer = null;
  stats = {
    queued: 0,
    active: 0,
    completed: 0,
    failed: 0,
    persistent: false
  };
  constructor(options = {}) {
    this.engineUrl = options.engineUrl || "http://127.0.0.1:5000";
    this.apiKey = options.apiKey;
    this.concurrency = options.concurrency || 2;
    this.customFieldExclusions = options.customFieldExclusions;
    this.customValueExclusions = options.customValueExclusions;
    this.customValuePatterns = options.customValuePatterns;
    this.fallbackRetry = options.fallbackRetry;
    this.slugOptions = options.slug;
    this.schemaOptions = options.schema;
    this.collectionsConfig = options.collections;
    this.treatSourceMatchAsFallback = options.treatSourceMatchAsFallback ?? true;
    this.failLoudly = options.failLoudly ?? true;
    this.schemaAwareFiltering = options.schemaAwareFiltering ?? true;
    this.translateLayoutBlocks = options.translateLayoutBlocks ?? true;
    this.sourceLocale = options.sourceLocale || "en";
    this.targetLocales = options.targetLocales || ["ru", "uk"];
    if (options.excludedFieldsMap) {
      for (const [key, fields] of Object.entries(options.excludedFieldsMap)) {
        this.excludedFieldsMap.set(key, fields);
      }
    }
    const connStr = options.connectionString || process.env.DATABASE_URL;
    if (connStr && options.disablePersistentQueue !== true) {
      try {
        this.pool = new Pool({
          connectionString: connStr,
          max: 5,
          idleTimeoutMillis: 3e4,
          connectionTimeoutMillis: 1e4
        });
        this.pool.on("error", (err) => {
          console.warn("[auto-translate] DB pool idle client error:", err.message);
        });
        this.stats.persistent = true;
        this.dbReady = this.initDatabase();
      } catch (err) {
        console.warn("[auto-translate] Failed initializing pg pool for persistent queue:", err.message);
        this.pool = null;
        this.stats.persistent = false;
      }
    }
  }
  /**
   * Initializes the persistent queue schema and recovers any in-flight crashed tasks
   */
  async initDatabase() {
    if (!this.pool) return;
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
      `);
      const recovered = await this.pool.query(`
        UPDATE "_auto_translate_queue" 
        SET "status" = 'pending', "locked_at" = NULL 
        WHERE "status" = 'processing'
        RETURNING "id";
      `);
      if (recovered.rowCount && recovered.rowCount > 0) {
        console.log(`[auto-translate] \u{1F504} Resurrected ${recovered.rowCount} in-flight translation tasks after server restart.`);
      }
    } catch (err) {
      console.warn("[auto-translate] Could not initialize persistent queue table:", err.message);
    }
  }
  setPayload(payload) {
    this.payload = payload;
    if (this.pool) {
      if (this.dbReady) {
        this.dbReady.then(() => {
          this.processPersistentNext();
        });
      } else {
        this.processPersistentNext();
      }
    }
  }
  /**
   * Pushes a translation job with debouncing.
   * If PostgreSQL is configured, dispatches granular per-locale tasks to _auto_translate_queue.
   * Otherwise falls back safely to in-memory queue.
   */
  add(job) {
    const jobKey = `${job.entityType}:${job.slug}:${job.docId || "global"}`;
    if (this.debounceTimers.has(jobKey)) {
      clearTimeout(this.debounceTimers.get(jobKey));
      this.debounceTimers.delete(jobKey);
    }
    const timer = setTimeout(async () => {
      this.debounceTimers.delete(jobKey);
      if (this.pool) {
        try {
          if (this.dbReady) await this.dbReady;
          for (const targetLocale of job.targetLocales) {
            const taskKey = `${job.entityType}:${job.slug}:${job.docId || "global"}:${targetLocale}`;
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
                String(job.docId || "global"),
                job.sourceLocale,
                targetLocale,
                JSON.stringify(job.data)
              ]
            );
          }
          this.processPersistentNext();
          return;
        } catch (err) {
          console.warn("[auto-translate] Failed enqueueing to DB queue, falling back to memory queue:", err.message);
        }
      }
      this.queue = this.queue.filter((j) => {
        const k = `${j.entityType}:${j.slug}:${j.docId || "global"}`;
        return k !== jobKey;
      });
      this.queue.push(job);
      this.stats.queued = this.queue.length;
      this.processMemoryNext();
    }, 1e3);
    this.debounceTimers.set(jobKey, timer);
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
  async checkEngineHealthCached() {
    const now = Date.now();
    if (this.engineHealthCache && now - this.engineHealthCache.at < 3e4) {
      return this.engineHealthCache;
    }
    const health = await checkLibreTranslateHealth(this.engineUrl, this.apiKey);
    this.engineHealthCache = { ok: health.ok, error: health.error, at: now };
    return this.engineHealthCache;
  }
  async processPersistentNext() {
    if (!this.pool || !this.payload) return;
    if (this.activeJobs.size >= this.concurrency) return;
    const health = await this.checkEngineHealthCached();
    if (!health.ok) {
      if (!this.engineDownLogged) {
        console.error(
          `[auto-translate] Engine down (${health.error || "unreachable"}) \u2014 pausing queue; jobs stay pending and will retry when the engine recovers.`
        );
        this.engineDownLogged = true;
      }
      if (!this.healthRecheckTimer) {
        this.healthRecheckTimer = setTimeout(() => {
          this.healthRecheckTimer = null;
          void this.processPersistentNext();
        }, 6e4);
        this.healthRecheckTimer.unref?.();
      }
      return;
    }
    this.engineDownLogged = false;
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
      `);
      if (!res.rows || res.rows.length === 0) {
        return;
      }
      const task = res.rows[0];
      const taskKey = task.job_key || `${task.slug}:${task.doc_id}:${task.target_locale}`;
      this.activeJobs.set(taskKey, task);
      this.stats.active = this.activeJobs.size;
      (async () => {
        try {
          await this.executeSingleLocaleTask(task);
          await this.pool.query(
            `UPDATE "_auto_translate_queue" SET "status" = 'completed', "updated_at" = NOW(), "last_error" = NULL WHERE "id" = $1`,
            [task.id]
          );
          this.stats.completed++;
          this.stats.lastProcessedAt = Date.now();
        } catch (err) {
          console.error(`[auto-translate] Persistent task failed for ${taskKey}:`, err.message);
          const isFinal = task.attempts >= task.max_attempts;
          await this.pool.query(
            `
            UPDATE "_auto_translate_queue" 
            SET "status" = $1, 
                "next_run_at" = NOW() + (INTERVAL '30 seconds' * "attempts"),
                "last_error" = $2,
                "updated_at" = NOW()
            WHERE "id" = $3
          `,
            [isFinal ? "failed" : "pending", err.message, task.id]
          );
          this.stats.failed++;
          this.stats.lastError = err.message;
        } finally {
          this.activeJobs.delete(taskKey);
          this.stats.active = this.activeJobs.size;
          this.processPersistentNext();
        }
      })();
      if (this.activeJobs.size < this.concurrency) {
        this.processPersistentNext();
      }
    } catch (err) {
      console.warn("[auto-translate] Error in persistent queue worker loop:", err.message);
    }
  }
  /**
   * In-memory worker loop (fallback)
   */
  async processMemoryNext() {
    if (this.activeJobs.size >= this.concurrency || this.queue.length === 0) {
      return;
    }
    const job = this.queue.shift();
    if (!job) return;
    const jobKey = `${job.entityType}:${job.slug}:${job.docId || "global"}`;
    this.activeJobs.set(jobKey, job);
    this.stats.queued = this.queue.length;
    this.stats.active = this.activeJobs.size;
    (async () => {
      try {
        await this.executeMemoryJob(job);
        this.stats.completed++;
        this.stats.lastProcessedAt = Date.now();
      } catch (err) {
        console.error(`[auto-translate] Memory job failed for ${jobKey}:`, err.message);
        this.stats.failed++;
        this.stats.lastError = err.message;
      } finally {
        this.activeJobs.delete(jobKey);
        this.stats.active = this.activeJobs.size;
        this.processMemoryNext();
      }
    })();
  }
  /**
   * Executes a single locale translation task (called by persistent queue worker)
   */
  async executeSingleLocaleTask(task) {
    const data = typeof task.data === "string" ? JSON.parse(task.data) : task.data;
    const docId = task.entity_type === "collection" && !isNaN(Number(task.doc_id)) ? Number(task.doc_id) : task.doc_id;
    await this.translateAndSaveSingleLocale({
      entityType: task.entity_type,
      slug: task.slug,
      docId,
      sourceLocale: task.source_locale,
      targetLocale: task.target_locale,
      data
    });
  }
  /**
   * Executes all locales for an in-memory job
   */
  async executeMemoryJob(job) {
    for (const targetLocale of job.targetLocales) {
      await this.translateAndSaveSingleLocale({
        entityType: job.entityType,
        slug: job.slug,
        docId: job.docId,
        sourceLocale: job.sourceLocale,
        targetLocale,
        data: job.data
      });
    }
  }
  /**
   * Core execution unit: translates a document into ONE target locale and saves via Payload Local API
   */
  async translateAndSaveSingleLocale(params) {
    if (!this.payload) {
      throw new Error("Payload instance not set on queue");
    }
    const { entityType, slug, docId, sourceLocale, targetLocale, data } = params;
    const perCollectionExcluded = this.excludedFieldsMap.get(slug) || [];
    const schemaFieldExclusions = this.schemaOptions?.enabled ? ["schema", "overrideDefaultSchema", ...this.schemaOptions.fieldPaths || ["meta.schema"]] : [];
    const excludedFields = [
      ...perCollectionExcluded,
      ...this.customFieldExclusions || [],
      ...schemaFieldExclusions
    ];
    const colOpts = entityType === "collection" ? this.collectionsConfig?.[slug] : void 0;
    const translateSlugConfig = typeof colOpts === "object" && colOpts !== null && "translateSlug" in colOpts ? Boolean(colOpts.translateSlug) : Boolean(this.slugOptions?.enabled);
    let schemaFields;
    if (entityType === "collection") {
      schemaFields = this.payload.collections[slug]?.config?.fields;
    } else {
      const globalConfig = this.payload.globals?.config?.find?.((g) => g.slug === slug) || this.payload.config?.globals?.find?.((g) => g.slug === slug);
      schemaFields = globalConfig?.fields;
    }
    const extractionOpts = { translateLayoutBlocks: this.translateLayoutBlocks };
    if (this.schemaAwareFiltering && schemaFields) {
      const { allowlist, prefixes } = buildLocalizedTextFieldPaths(schemaFields);
      extractionOpts.allowlist = allowlist;
      extractionOpts.allowlistPrefixes = prefixes;
    }
    console.log(
      `[auto-translate] \u{1F680} Translating ${entityType} '${slug}' (ID: ${docId || "global"}) into [${targetLocale}]...`
    );
    let existingDoc = {};
    const isDraft = data?._status === "draft";
    try {
      if (entityType === "collection") {
        existingDoc = await this.payload.findByID({
          collection: slug,
          id: docId,
          locale: targetLocale,
          fallbackLocale: false,
          draft: isDraft,
          depth: 0
        });
      } else {
        const globals = await this.payload.findGlobal({
          slug,
          locale: targetLocale,
          fallbackLocale: false,
          draft: isDraft,
          depth: 0
        });
        existingDoc = globals || {};
      }
    } catch {
      existingDoc = {};
    }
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
      extractionOpts
    );
    if (this.failLoudly && failedStrings.size > 0) {
      throw new Error(
        `[auto-translate] ${failedStrings.size} string(s) failed to translate for ${entityType} '${slug}' (ID: ${docId || "global"}) into [${targetLocale}] (engine echo / error). Not saving. First failures: ${Array.from(failedStrings).slice(0, 3).map((s) => JSON.stringify(s)).join(", ")}`
      );
    }
    const mergedData = mergePreservingExisting(
      translatedData,
      existingDoc,
      data,
      this.treatSourceMatchAsFallback,
      { translateLayoutBlocks: this.translateLayoutBlocks, targetLocale }
    );
    const prevSlug = typeof existingDoc?.slug === "string" ? existingDoc.slug : "";
    let slugGenerated = false;
    if (translateSlugConfig && entityType === "collection") {
      const collectionConfig = this.payload.collections[slug]?.config;
      const findField = (fields = [], targetName) => {
        for (const f of fields) {
          if (f?.name === targetName) return f;
          if (Array.isArray(f?.fields)) {
            const sub = findField(f.fields, targetName);
            if (sub) return sub;
          }
          if (Array.isArray(f?.tabs)) {
            for (const t of f.tabs) {
              if (Array.isArray(t?.fields)) {
                const sub = findField(t.fields, targetName);
                if (sub) return sub;
              }
            }
          }
        }
        return null;
      };
      const slugField = findField(collectionConfig?.fields, "slug");
      if (slugField && "localized" in slugField && slugField.localized) {
        const sourceSlug = data?.slug;
        const existingSlug = existingDoc?.slug;
        const freezeExisting = this.slugOptions?.freezeExisting ?? true;
        const sourceSlugNFC = typeof sourceSlug === "string" ? sourceSlug.normalize("NFC") : sourceSlug;
        const existingSlugNFC = typeof existingSlug === "string" ? existingSlug.normalize("NFC") : existingSlug;
        if (!existingSlug || !freezeExisting && existingSlugNFC === sourceSlugNFC) {
          const configuredTitleField = this.slugOptions?.sourceField;
          const sourceTitle = configuredTitleField && (translatedData[configuredTitleField] || data?.[configuredTitleField]) || translatedData.title || translatedData.name || data?.title || data?.name || "";
          let targetSlug = "";
          if (this.slugOptions?.slugify) {
            targetSlug = this.slugOptions.slugify(sourceTitle, targetLocale, sourceSlug);
          } else {
            targetSlug = defaultSlugify(sourceTitle, targetLocale, {
              latinLocalesOnly: this.slugOptions?.latinLocalesOnly ?? true
            });
          }
          mergedData.slug = targetSlug || sourceSlug;
          slugGenerated = true;
        } else {
          mergedData.slug = existingSlug;
        }
      } else if (slugField) {
        delete mergedData.slug;
      }
    } else if (prevSlug) {
      mergedData.slug = prevSlug;
    }
    if (typeof mergedData.slug === "string") {
      mergedData.slug = mergedData.slug.normalize("NFC");
    }
    if (slugGenerated && typeof mergedData.slug === "string" && mergedData.slug !== prevSlug) {
      const info = {
        collection: slug,
        docId,
        locale: targetLocale,
        oldSlug: prevSlug,
        newSlug: mergedData.slug
      };
      try {
        if (this.slugOptions?.onSlugChange) {
          await this.slugOptions.onSlugChange(info);
        } else {
          console.log(
            `[auto-translate] slug changed for ${slug} (ID: ${docId}) [${targetLocale}]: "${prevSlug}" -> "${mergedData.slug}"`
          );
        }
      } catch (err) {
        console.warn("[auto-translate] onSlugChange handler failed:", err?.message || err);
      }
    }
    if (this.schemaOptions?.enabled) {
      const pathsToCheck = this.schemaOptions.fieldPaths && this.schemaOptions.fieldPaths.length > 0 ? this.schemaOptions.fieldPaths : ["seo.schema", "meta.schema", "schema"];
      const getNested = (obj, path) => {
        if (!obj) return void 0;
        return path.split(".").reduce((acc, part) => acc ? acc[part] : void 0, obj);
      };
      const setNested = (obj, path, val) => {
        const parts = path.split(".");
        let cur = obj;
        for (let i = 0; i < parts.length - 1; i++) {
          if (!cur[parts[i]]) cur[parts[i]] = {};
          cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = val;
      };
      for (const path of pathsToCheck) {
        const sourceSchema = getNested(data, path);
        const existingSchema = getNested(existingDoc, path);
        if (sourceSchema && (!existingSchema || this.schemaOptions.overwriteExisting || JSON.stringify(existingSchema) === JSON.stringify(sourceSchema))) {
          const localizedSchema = await translateSchemaJSONLD(
            sourceSchema,
            targetLocale,
            sourceLocale,
            this.engineUrl,
            this.apiKey,
            this.schemaOptions,
            this.customValueExclusions,
            this.customValuePatterns,
            this.fallbackRetry
          );
          setNested(mergedData, path, localizedSchema);
        }
      }
      if (this.schemaOptions.syncOverrideFlag !== false) {
        const overridePaths = [
          "seo.overrideDefaultSchema",
          "meta.overrideDefaultSchema",
          "overrideDefaultSchema"
        ];
        for (const path of overridePaths) {
          const srcFlag = getNested(data, path);
          if (srcFlag !== void 0) {
            setNested(mergedData, path, Boolean(srcFlag));
          }
        }
      }
    }
    delete mergedData.id;
    delete mergedData.createdAt;
    delete mergedData.updatedAt;
    delete mergedData.publishedAt;
    delete mergedData.published_at;
    delete mergedData._status;
    if (schemaFields) {
      stripUnlocalizedFields(mergedData, schemaFields);
    }
    localizeItemIds(mergedData, targetLocale);
    if (schemaFields) {
      const notes = sanitizeRelationshipValues(mergedData, schemaFields);
      for (const note of notes) {
        console.warn(`[auto-translate] sanitized relationship value at ${note}`);
      }
    }
    const inFlightKey = inFlightTranslationKey(entityType, slug, docId, targetLocale);
    inFlightTranslations.add(inFlightKey);
    const payloadInstance = this.payload;
    const writeLocale = async (data2) => {
      if (entityType === "collection") {
        await payloadInstance.update({
          collection: slug,
          id: docId,
          locale: targetLocale,
          data: data2,
          draft: isDraft,
          context: {
            isAutoTranslating: true
            // Infinite loop guard
          }
        });
      } else {
        await payloadInstance.updateGlobal({
          slug,
          locale: targetLocale,
          data: data2,
          draft: isDraft,
          context: {
            isAutoTranslating: true
            // Infinite loop guard
          }
        });
      }
    };
    try {
      try {
        await writeLocale(mergedData);
      } catch (err) {
        const detail = err?.data?.errors ? JSON.stringify(err.data.errors).slice(0, 1e3) : "";
        console.error(
          `[auto-translate] save-back failed for ${slug} (ID: ${docId}) [${targetLocale}]: ${err?.message || err} ${detail}`
        );
        console.error(
          `[auto-translate] failing payload meta: ${JSON.stringify(mergedData?.meta ?? null).slice(0, 500)}`
        );
        if (!schemaFields) throw err;
        const stripped = JSON.parse(JSON.stringify(mergedData));
        const removed = stripRelationshipFields(stripped, schemaFields);
        console.warn(
          `[auto-translate] retrying save-back without relationship fields (removed: ${removed.join(", ") || "none"})`
        );
        await writeLocale(stripped);
      }
    } finally {
      inFlightTranslations.delete(inFlightKey);
    }
    if (entityType === "collection") {
      const verifyFields = ["title", "name", "slug"].filter(
        (f) => typeof mergedData?.[f] === "string" && mergedData[f].length > 0
      );
      if (verifyFields.length > 0) {
        let landed = null;
        try {
          landed = await payloadInstance.findByID({
            collection: slug,
            id: docId,
            locale: targetLocale,
            fallbackLocale: false,
            draft: isDraft,
            depth: 0
          });
        } catch {
          landed = null;
        }
        const missing = verifyFields.filter((f) => !landed?.[f]);
        if (missing.length > 0) {
          throw new Error(
            `[auto-translate] save-back verification failed for ${slug} (ID: ${docId}) [${targetLocale}]: wrote ${verifyFields.join(", ")} but target locale still empty for ${missing.join(", ")} \u2014 the write may have landed in the wrong locale row`
          );
        }
      }
    }
    console.log(`  \u2713 [${targetLocale.toUpperCase()}] Updated ${slug} (ID: ${docId || "global"})`);
  }
  /**
   * Self-Healing Reconciler:
   * Scans collections (e.g. blog) for published documents where source locale has content
   * but target locale has content IS NULL or row missing, and enqueues them for background repair.
   */
  async reconcile() {
    if (!this.pool || !this.payload) {
      return { success: false, enqueuedCount: 0, details: [] };
    }
    const details = [];
    const translatableCollections = ["blog"];
    try {
      if (this.dbReady) await this.dbReady;
      for (const col of translatableCollections) {
        const localeTable = `${col}_locales`;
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
          `;
          const res = await this.pool.query(q, [this.sourceLocale, targetLocale]);
          for (const row of res.rows) {
            details.push({ slug: col, id: row.id, targetLocale });
            const enDoc = await this.payload.findByID({
              collection: col,
              id: row.id,
              locale: this.sourceLocale,
              depth: 0
            });
            if (enDoc) {
              const taskKey = `collection:${col}:${row.id}:${targetLocale}`;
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
                  JSON.stringify(enDoc)
                ]
              );
            }
          }
        }
      }
      if (details.length > 0) {
        console.log(`[auto-translate] \u{1FA7A} Self-healing reconciliation enqueued ${details.length} missing locale tasks.`);
        this.processPersistentNext();
      }
      return {
        success: true,
        enqueuedCount: details.length,
        details
      };
    } catch (err) {
      console.error("[auto-translate] Error during reconciliation:", err.message);
      return { success: false, enqueuedCount: details.length, details };
    }
  }
};
function localizeItemIds(item, targetLocale) {
  if (!item || typeof item !== "object") return;
  if (typeof item.id === "string" && item.id.length > 0) {
    const baseId = item.id.replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, "");
    item.id = `${baseId}_${targetLocale}`;
  } else if (typeof item.id === "number") {
    delete item.id;
  }
  for (const key of Object.keys(item)) {
    if (key === "blockType" || key === "blockName") continue;
    const val = item[key];
    if (Array.isArray(val)) {
      for (const child of val) {
        localizeItemIds(child, targetLocale);
      }
    } else if (typeof val === "object" && val !== null) {
      localizeItemIds(val, targetLocale);
    }
  }
}
function stripUnlocalizedFields(data, fields = []) {
  if (!data || typeof data !== "object") return;
  const processFields = (fieldList, targetObj, inheritedLocalized) => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== "object") return;
    for (const f of fieldList) {
      if (!f || typeof f !== "object") continue;
      if (f.type === "tabs" && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          const tabLocalized = inheritedLocalized || tab?.localized === true;
          if (tab?.name && targetObj[tab.name] && typeof targetObj[tab.name] === "object") {
            processFields(tab.fields, targetObj[tab.name], tabLocalized);
          } else {
            processFields(tab.fields, targetObj, tabLocalized);
          }
        }
        continue;
      }
      if ((f.type === "row" || f.type === "collapsible") && Array.isArray(f.fields)) {
        processFields(f.fields, targetObj, inheritedLocalized);
        continue;
      }
      if (f.type === "group" && f.name) {
        if (targetObj[f.name] && typeof targetObj[f.name] === "object") {
          processFields(f.fields, targetObj[f.name], inheritedLocalized || f.localized === true);
        }
        continue;
      }
      if (f.type === "array" && f.name) {
        const localized = inheritedLocalized || f.localized === true;
        if (!(f.name in targetObj)) continue;
        if (!localized) {
          delete targetObj[f.name];
        } else if (Array.isArray(targetObj[f.name])) {
          for (const item of targetObj[f.name]) {
            if (item && typeof item === "object") {
              processFields(f.fields, item, true);
            }
          }
        }
        continue;
      }
      if (f.type === "blocks" && f.name) {
        const localized = inheritedLocalized || f.localized === true;
        if (!(f.name in targetObj)) continue;
        if (!localized) {
          delete targetObj[f.name];
        } else if (Array.isArray(targetObj[f.name])) {
          const blockDefs = /* @__PURE__ */ new Map();
          for (const b of f.blocks || []) {
            if (b?.slug) blockDefs.set(b.slug, b);
          }
          for (const item of targetObj[f.name]) {
            if (item && typeof item === "object") {
              const def = blockDefs.get(item.blockType);
              processFields(def?.fields || [], item, true);
            }
          }
        }
        continue;
      }
      if (f.name && f.name in targetObj) {
        const localized = inheritedLocalized || f.localized === true;
        if (!localized && f.name !== "id" && f.name !== "slug") {
          delete targetObj[f.name];
        }
      }
    }
  };
  processFields(fields, data, false);
}
function sanitizeRelationshipValues(data, fields = []) {
  const notes = [];
  if (!data || typeof data !== "object") return notes;
  const normalizeOne = (val) => {
    if (val === null || val === void 0) return { ok: true, value: val };
    if (typeof val === "number") {
      return Number.isNaN(val) ? { ok: false } : { ok: true, value: val };
    }
    if (typeof val === "string") {
      if (val === "" || val === "null" || val === "none") return { ok: true, value: null };
      const n = Number(val);
      return Number.isNaN(n) ? { ok: false } : { ok: true, value: n };
    }
    if (typeof val === "object") {
      if ("value" in val && "relationTo" in val) {
        const inner = normalizeOne(val.value);
        return inner.ok ? { ok: true, value: { ...val, value: inner.value } } : { ok: false };
      }
      if ("id" in val) return normalizeOne(val.id);
      return { ok: false };
    }
    return { ok: false };
  };
  const walk = (fieldList, targetObj, path) => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== "object") return;
    for (const f of fieldList) {
      if (!f || typeof f !== "object") continue;
      if (f.type === "tabs" && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          if (tab?.name && targetObj[tab.name] && typeof targetObj[tab.name] === "object") {
            walk(tab.fields, targetObj[tab.name], path ? `${path}.${tab.name}` : tab.name);
          } else {
            walk(tab.fields, targetObj, path);
          }
        }
        continue;
      }
      if ((f.type === "row" || f.type === "collapsible") && Array.isArray(f.fields)) {
        walk(f.fields, targetObj, path);
        continue;
      }
      if (f.type === "group" && f.name) {
        if (targetObj[f.name] && typeof targetObj[f.name] === "object") {
          walk(f.fields, targetObj[f.name], path ? `${path}.${f.name}` : f.name);
        }
        continue;
      }
      if (f.type === "array" && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          targetObj[f.name].forEach((item, i) => {
            if (item && typeof item === "object") {
              walk(f.fields, item, `${path ? `${path}.` : ""}${f.name}[${i}]`);
            }
          });
        }
        continue;
      }
      if (f.type === "blocks" && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          const blockDefs = /* @__PURE__ */ new Map();
          for (const b of f.blocks || []) {
            if (b?.slug) blockDefs.set(b.slug, b);
          }
          targetObj[f.name].forEach((item, i) => {
            if (item && typeof item === "object") {
              const def = blockDefs.get(item.blockType);
              walk(def?.fields || [], item, `${path ? `${path}.` : ""}${f.name}[${i}]`);
            }
          });
        }
        continue;
      }
      if ((f.type === "upload" || f.type === "relationship") && f.name && f.name in targetObj) {
        const fieldPath = path ? `${path}.${f.name}` : f.name;
        const raw = targetObj[f.name];
        if (Array.isArray(raw)) {
          const cleaned = [];
          raw.forEach((entry, i) => {
            const r = normalizeOne(entry);
            if (r.ok) {
              if (r.value !== entry) notes.push(`${fieldPath}[${i}]: ${JSON.stringify(entry)?.slice(0, 80)} -> ${JSON.stringify(r.value)}`);
              cleaned.push(r.value);
            } else {
              notes.push(`${fieldPath}[${i}]: dropped unusable value ${JSON.stringify(entry)?.slice(0, 80)}`);
            }
          });
          targetObj[f.name] = cleaned;
        } else {
          const r = normalizeOne(raw);
          if (r.ok) {
            if (r.value !== raw) {
              notes.push(`${fieldPath}: ${JSON.stringify(raw)?.slice(0, 80)} -> ${JSON.stringify(r.value)}`);
              targetObj[f.name] = r.value;
            }
          } else {
            notes.push(`${fieldPath}: dropped unusable value ${JSON.stringify(raw)?.slice(0, 80)}`);
            delete targetObj[f.name];
          }
        }
      }
    }
  };
  walk(fields, data, "");
  return notes;
}
function stripRelationshipFields(data, fields = []) {
  const removed = [];
  if (!data || typeof data !== "object") return removed;
  const walk = (fieldList, targetObj, path) => {
    if (!Array.isArray(fieldList) || !targetObj || typeof targetObj !== "object") return;
    for (const f of fieldList) {
      if (!f || typeof f !== "object") continue;
      if (f.type === "tabs" && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          if (tab?.name && targetObj[tab.name] && typeof targetObj[tab.name] === "object") {
            walk(tab.fields, targetObj[tab.name], path ? `${path}.${tab.name}` : tab.name);
          } else {
            walk(tab.fields, targetObj, path);
          }
        }
        continue;
      }
      if ((f.type === "row" || f.type === "collapsible") && Array.isArray(f.fields)) {
        walk(f.fields, targetObj, path);
        continue;
      }
      if (f.type === "group" && f.name) {
        if (targetObj[f.name] && typeof targetObj[f.name] === "object") {
          walk(f.fields, targetObj[f.name], path ? `${path}.${f.name}` : f.name);
        }
        continue;
      }
      if (f.type === "array" && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          targetObj[f.name].forEach((item, i) => {
            if (item && typeof item === "object") {
              walk(f.fields, item, `${path ? `${path}.` : ""}${f.name}[${i}]`);
            }
          });
        }
        continue;
      }
      if (f.type === "blocks" && f.name) {
        if (Array.isArray(targetObj[f.name])) {
          const blockDefs = /* @__PURE__ */ new Map();
          for (const b of f.blocks || []) {
            if (b?.slug) blockDefs.set(b.slug, b);
          }
          targetObj[f.name].forEach((item, i) => {
            if (item && typeof item === "object") {
              const def = blockDefs.get(item.blockType);
              walk(def?.fields || [], item, `${path ? `${path}.` : ""}${f.name}[${i}]`);
            }
          });
        }
        continue;
      }
      if ((f.type === "upload" || f.type === "relationship") && f.name && f.name in targetObj) {
        removed.push(path ? `${path}.${f.name}` : f.name);
        delete targetObj[f.name];
      }
    }
  };
  walk(fields, data, "");
  return removed;
}
var { Pool: Pool2 } = pg;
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
    this.pool = new Pool2({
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

// src/hooks/afterChange.ts
function createCollectionAfterChangeHook(slug, context) {
  const { queue, options, sourceLocale, targetLocales } = context;
  const activeOpts = options.activeTranslation || {};
  return async ({ doc, operation, req }) => {
    if (req?.context?.isAutoTranslating) {
      return doc;
    }
    if (isDocBeingTranslated("collection", slug, doc?.id)) {
      return doc;
    }
    if (req?.locale && req.locale !== sourceLocale) {
      return doc;
    }
    const allowedOps = activeOpts.triggerOn || ["create", "update"];
    if (!allowedOps.includes(operation)) {
      return doc;
    }
    if (activeOpts.translateDrafts === false && doc?._status === "draft") {
      return doc;
    }
    if (req?.payload) {
      queue.setPayload(req.payload);
    }
    queue.add({
      id: `${slug}-${doc.id}-${Date.now()}`,
      entityType: "collection",
      slug,
      docId: doc.id,
      sourceLocale,
      targetLocales,
      data: doc,
      timestamp: Date.now()
    });
    return doc;
  };
}
function createGlobalAfterChangeHook(slug, context) {
  const { queue, options, sourceLocale, targetLocales } = context;
  const activeOpts = options.activeTranslation || {};
  return async ({ doc, req }) => {
    if (req?.context?.isAutoTranslating) {
      return doc;
    }
    if (isDocBeingTranslated("global", slug)) {
      return doc;
    }
    if (req?.locale && req.locale !== sourceLocale) {
      return doc;
    }
    if (activeOpts.translateDrafts === false && doc?._status === "draft") {
      return doc;
    }
    if (req?.payload) {
      queue.setPayload(req.payload);
    }
    queue.add({
      id: `${slug}-global-${Date.now()}`,
      entityType: "global",
      slug,
      sourceLocale,
      targetLocales,
      data: doc,
      timestamp: Date.now()
    });
    return doc;
  };
}

// src/api/endpoints.ts
function requireAuth(handler) {
  return async (req) => {
    if (!req.user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    return handler(req);
  };
}
function createAutoTranslateEndpoints(context) {
  return [
    {
      path: "/auto-translate/status",
      method: "get",
      handler: requireAuth(async () => {
        const health = await checkLibreTranslateHealth(context.engineUrl, context.apiKey);
        return Response.json({
          engine: {
            url: context.engineUrl,
            ...health
          },
          locales: {
            source: context.sourceLocale,
            targets: context.targetLocales
          },
          queue: context.queue.stats,
          bulk: context.crawler.currentProgress
        });
      })
    },
    {
      path: "/auto-translate/start-bulk",
      method: "post",
      handler: requireAuth(async () => {
        if (context.crawler.currentProgress.status === "running") {
          return Response.json(
            { message: "A bulk translation job is already in progress" },
            { status: 409 }
          );
        }
        const health = await checkLibreTranslateHealth(context.engineUrl, context.apiKey);
        if (!health.ok) {
          return Response.json(
            {
              error: "Translation engine is unreachable",
              engine: { url: context.engineUrl, ...health }
            },
            { status: 503 }
          );
        }
        context.crawler.run().catch((err) => {
          console.error("[auto-translate] Bulk crawl error:", err.message);
        });
        return Response.json({
          message: "Bulk translation initiated in background",
          status: "running"
        });
      })
    },
    {
      path: "/auto-translate/bulk-progress",
      method: "get",
      handler: requireAuth(async () => {
        return Response.json(context.crawler.currentProgress);
      })
    },
    {
      path: "/auto-translate/reconcile",
      method: "post",
      handler: requireAuth(async () => {
        const result = await context.queue.reconcile();
        return Response.json(result);
      })
    }
  ];
}

// src/index.ts
var autoTranslatePlugin = (pluginOptions = {}) => (incomingConfig) => {
  if (pluginOptions.disabled) {
    return incomingConfig;
  }
  let sourceLocale = pluginOptions.sourceLocale;
  let targetLocales = pluginOptions.targetLocales;
  if (!sourceLocale) {
    if (typeof incomingConfig.localization === "object" && incomingConfig.localization) {
      sourceLocale = incomingConfig.localization.defaultLocale || "en";
    } else {
      sourceLocale = "en";
    }
  }
  if (!targetLocales || targetLocales.length === 0) {
    if (typeof incomingConfig.localization === "object" && incomingConfig.localization) {
      const allLocales = incomingConfig.localization.locales.map(
        (loc) => typeof loc === "string" ? loc : loc.code
      );
      targetLocales = allLocales.filter((code) => code !== sourceLocale);
    } else {
      targetLocales = ["es", "fr", "ar", "pt", "de", "ru", "ja"];
    }
  }
  const engineUrl = pluginOptions.engine?.url || process.env.LIBRETRANSLATE_URL || "http://127.0.0.1:5000";
  const apiKey = pluginOptions.engine?.apiKey || process.env.LIBRETRANSLATE_API_KEY;
  const excludedFieldsMap = {};
  if (pluginOptions.collections) {
    for (const [slug, conf] of Object.entries(pluginOptions.collections)) {
      if (typeof conf === "object" && conf !== null && "excludedFields" in conf && conf.excludedFields) {
        excludedFieldsMap[slug] = conf.excludedFields;
      }
    }
  }
  const connStr = incomingConfig.db?.pool?.connectionString || incomingConfig.db?.connectionString || process.env.DATABASE_URL;
  const queue = new TranslationQueue({
    engineUrl,
    apiKey,
    concurrency: pluginOptions.activeTranslation?.concurrency || 2,
    excludedFieldsMap,
    customFieldExclusions: pluginOptions.customFieldExclusions,
    customValueExclusions: pluginOptions.customValueExclusions,
    customValuePatterns: pluginOptions.customValuePatterns,
    fallbackRetry: pluginOptions.fallbackRetry,
    slug: pluginOptions.slug,
    schema: pluginOptions.schema,
    collections: pluginOptions.collections,
    treatSourceMatchAsFallback: pluginOptions.treatSourceMatchAsFallback,
    connectionString: connStr,
    sourceLocale,
    targetLocales,
    // Fork 1.4.0 (§7): new additive options, all safe defaults.
    failLoudly: pluginOptions.failLoudly,
    schemaAwareFiltering: pluginOptions.schemaAwareFiltering,
    translateLayoutBlocks: pluginOptions.translateLayoutBlocks
  });
  let bulkOnlyTables = pluginOptions.bulk?.onlyTables;
  if (!bulkOnlyTables) {
    const slugs = [];
    if (pluginOptions.collections) {
      for (const [slug, conf] of Object.entries(pluginOptions.collections)) {
        if (conf !== false) slugs.push(slug);
      }
    }
    if (pluginOptions.globals) {
      for (const [slug, conf] of Object.entries(pluginOptions.globals)) {
        if (conf !== false) slugs.push(slug);
      }
    }
    if (slugs.length > 0) bulkOnlyTables = slugs;
  }
  const crawler = new DatabaseCrawler({
    engineUrl,
    apiKey,
    sourceLocale,
    targetLocales,
    onlyTables: bulkOnlyTables,
    includeVersions: pluginOptions.bulk?.includeVersions ?? false,
    customValueExclusions: pluginOptions.customValueExclusions,
    customValuePatterns: pluginOptions.customValuePatterns,
    fallbackRetry: pluginOptions.fallbackRetry
  });
  const hookContext = {
    queue,
    options: pluginOptions,
    sourceLocale,
    targetLocales
  };
  const activeEnabled = pluginOptions.activeTranslation?.enabled !== false;
  const collectionsToTranslate = pluginOptions.collections;
  const patchedCollections = (incomingConfig.collections || []).map((collection) => {
    if (collectionsToTranslate) {
      const isIncluded = collectionsToTranslate[collection.slug];
      if (isIncluded === false) return collection;
    }
    const defaultIgnored = /* @__PURE__ */ new Set([
      "media",
      "users",
      "payload-preferences",
      "payload-migrations",
      "submissions"
    ]);
    if (!collectionsToTranslate && defaultIgnored.has(collection.slug)) {
      return collection;
    }
    if (!activeEnabled) return collection;
    return {
      ...collection,
      hooks: {
        ...collection.hooks,
        afterChange: [
          ...collection.hooks?.afterChange || [],
          createCollectionAfterChangeHook(collection.slug, hookContext)
        ]
      }
    };
  });
  const globalsToTranslate = pluginOptions.globals;
  const patchedGlobals = (incomingConfig.globals || []).map((global) => {
    if (globalsToTranslate) {
      const isIncluded = globalsToTranslate[global.slug];
      if (isIncluded === false) return global;
    }
    if (!activeEnabled) return global;
    return {
      ...global,
      hooks: {
        ...global.hooks,
        afterChange: [
          ...global.hooks?.afterChange || [],
          createGlobalAfterChangeHook(global.slug, hookContext)
        ]
      }
    };
  });
  const endpoints = createAutoTranslateEndpoints({
    queue,
    crawler,
    engineUrl,
    apiKey,
    sourceLocale,
    targetLocales
  });
  const existingOnInit = incomingConfig.onInit;
  const patchedOnInit = async (payload) => {
    queue.setPayload(payload);
    if (existingOnInit) {
      await existingOnInit(payload);
    }
  };
  return {
    ...incomingConfig,
    collections: patchedCollections,
    globals: patchedGlobals,
    endpoints: [...incomingConfig.endpoints || [], ...endpoints],
    onInit: patchedOnInit
  };
};
var index_default = autoTranslatePlugin;

export { DEFAULT_PRESERVE_WORDS, DatabaseCrawler, TranslationQueue, applySchemaTranslations, applyTranslationsToDocument, autoTranslatePlugin, buildLocalizedTextFieldPaths, checkLibreTranslateHealth, index_default as default, defaultSlugify, extractTranslatableSchemaStrings, extractTranslatableStrings, inFlightTranslationKey, inFlightTranslations, isDocBeingTranslated, isTranslatableField, localizeItemIds, localizeSchemaUrl, looksUntranslated, mergePreservingExisting, sanitizeRelationshipValues, shouldSkipValue, smartSentenceCase, stripRelationshipFields, stripUnlocalizedFields, translateBatchViaLibre, translateBatchViaLibreDetailed, translateDocument, translateDocumentDetailed, translateLexicalAST, translateSchemaJSONLD, translateSingleText };
//# sourceMappingURL=index.js.map
//# sourceMappingURL=index.js.map