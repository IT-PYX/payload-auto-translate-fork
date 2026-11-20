import { decodeHtmlEntities } from './filter'
import type { FallbackRetryOptions } from '../types'

const SCRIPT_PATTERNS: Record<string, RegExp> = {
  ar: /[\u0600-\u06FF\u0750-\u077F]/,
  ru: /[\u0400-\u04FF]/,
  ja: /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/,
}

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
export const DEFAULT_PRESERVE_WORDS: string[] = [
  'EASCO',
  'WhatsApp',
  'Wiegand',
  'SUS304',
  'SUS316',
  'Qualcomm',
  'Android',
  'NFC',
  'PSAM',
  'RFID',
  'UHF',
  'LED',
  'QR',
  'USB',
  'TCP/IP',
  'RS485',
  'RS232',
  'IP65',
  'PoE',
  'WiFi',
  'RJ45',
  'SDK',
  'API',
  'DC',
  'AC',
  'ARM',
  'CE',
  'FCC',
  'ISO',
  'GODEN',
]

function isTitleCaseHeadline(text: string): boolean {
  if (!text || text.length < 8 || !text.includes(' ')) return false
  const words = text.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w))
  if (words.length < 2) return false
  const capitalized = words.filter((w) => /^[A-Z]/.test(w))
  return capitalized.length / words.length >= 0.6
}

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
export function smartSentenceCase(text: string, preserveWords: string[] = DEFAULT_PRESERVE_WORDS): string {
  if (!text) return ''
  const keep = preserveWords.map((w) => w.toLowerCase())
  const isKept = (word: string): boolean => {
    const lower = word.toLowerCase()
    return keep.some((k) => lower.includes(k))
  }
  return text
    .split(/(\s+)/)
    .map((token) => {
      if (!token || /^\s+$/.test(token)) return token
      // Split leading/trailing punctuation from the word core
      const m = token.match(/^([^A-Za-z0-9]*)([A-Za-z0-9][A-Za-z0-9'/-]*)([^A-Za-z0-9]*)$/)
      if (!m) return token
      const [, lead, core, trail] = m
      if (core === 'I') return token
      if (isKept(core)) return token
      if (/\d/.test(core)) return token
      // camelCase: an uppercase letter after the first character
      if (/[a-z][A-Z]/.test(core)) return token
      return lead + core.charAt(0).toLowerCase() + core.slice(1) + trail
    })
    .join('')
}

function hasTerminalPunctuation(text: string): boolean {
  return /[.?!…]$/.test(text.trim())
}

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
export function looksUntranslated(val: unknown, orig: string, targetLocale: string): boolean {
  if (typeof val !== 'string' || !val.trim()) return true
  if (val === orig) return true
  const stripTerminalPunct = (s: string) => s.trim().replace(/[.?!…]+$/, '')
  if (val.toLowerCase() === orig.toLowerCase()) return true
  if (stripTerminalPunct(val).toLowerCase() === stripTerminalPunct(orig).toLowerCase()) return true
  const script = SCRIPT_PATTERNS[targetLocale]
  if (script && !script.test(val) && /[A-Za-z]{3,}/.test(val)) return true
  return false
}

export async function checkLibreTranslateHealth(
  baseUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
): Promise<{ ok: boolean; languages: string[]; error?: string }> {
  try {
    const headers: Record<string, string> = {
      Connection: 'keep-alive',
    }
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`
    }

    const res = await fetch(`${baseUrl}/languages`, {
      signal: AbortSignal.timeout(20000),
      headers,
    })
    if (!res.ok) {
      return { ok: false, languages: [], error: `HTTP ${res.status}` }
    }
    const list: any = await res.json()
    const codes = Array.isArray(list) ? list.map((l: any) => l.code) : []
    return { ok: true, languages: codes }
  } catch (err: any) {
    return { ok: false, languages: [], error: err.message }
  }
}

/**
 * Translates a single text string using LibreTranslate with retry logic.
 *
 * Fork 1.4.0: on final failure this THROWS instead of silently returning the
 * source text. No in-repo caller relied on the silent return (it is not
 * exported from the package index); callers that need a fallback must catch
 * explicitly. Silent source returns are how echoes got saved as translations.
 */
export async function translateSingleText(
  text: string,
  targetLocale: string,
  sourceLocale = 'en',
  baseUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
  maxRetries = 3,
): Promise<string> {
  if (!text || !text.trim()) return text

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Connection: 'keep-alive',
  }
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`
  }

  let lastError: Error | null = null
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(`${baseUrl}/translate`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          q: text,
          source: sourceLocale,
          target: targetLocale,
          format: text.includes('<') ? 'html' : 'text',
          ...(apiKey ? { api_key: apiKey } : {}),
        }),
      })

      if (!res.ok) {
        throw new Error(`LibreTranslate error HTTP ${res.status}: ${await res.text()}`)
      }

      const data: any = await res.json()
      const translated = Array.isArray(data.translatedText)
        ? data.translatedText[0]
        : data.translatedText

      if (looksUntranslated(translated, text, targetLocale)) {
        throw new Error('Translation came back as source echo')
      }

      return decodeHtmlEntities(translated || text)
    } catch (err: any) {
      lastError = err
      if (attempt === maxRetries) {
        console.warn(`[auto-translate] Failed translating string after ${maxRetries} attempts: ${err.message}`)
        throw new Error(`Failed translating string after ${maxRetries} attempts: ${err.message}`)
      }
      await new Promise((r) => setTimeout(r, attempt * 1000))
    }
  }

  throw lastError || new Error('Failed translating string')
}

export function splitLargeString(text: string, maxLen = 4000): string[] {
  if (!text || text.length <= maxLen) return [text]
  const parts: string[] = []
  const paragraphs = text.split(/\n\n+/)
  let current = ''

  for (const para of paragraphs) {
    if (current && current.length + para.length + 2 > maxLen) {
      parts.push(current)
      current = ''
    }
    if (para.length > maxLen) {
      const sentences = para.split(/(?<=[.?!])\s+/)
      for (const sent of sentences) {
        if (current && current.length + sent.length + 1 > maxLen) {
          parts.push(current)
          current = ''
        }
        if (sent.length > maxLen) {
          for (let i = 0; i < sent.length; i += maxLen) {
            parts.push(sent.slice(i, i + maxLen))
          }
        } else {
          current = current ? `${current} ${sent}` : sent
        }
      }
    } else {
      current = current ? `${current}\n\n${para}` : para
    }
  }
  if (current) parts.push(current)
  return parts.length > 0 ? parts : [text]
}

export interface BatchTranslationResult {
  /** Only strings that translated successfully. Echoes and failures are ABSENT — never source text. */
  map: Map<string, string>
  /** Every input string that did not translate (echo, HTTP error, timeout, length mismatch). */
  failed: Set<string>
}

interface RetryVariant {
  /** The exact string sent to the engine for this variant. */
  input: string
  /** True when this variant's terminal "." was added by us (strip it from the result). */
  addedPeriod: boolean
  /** True when the original ended with "→" (re-append it after translating). */
  hadArrow: boolean
  /** True when the original string had no terminal punctuation (strip any "." the engine added). */
  stripAddedPeriod: boolean
}

/**
 * Builds the normalized retry variants for one echoed string.
 * Variant 1 = smart sentence-case (only for Title-Case headlines, or when it
 * differs from the original). Variant 2 = normalized + "." when the string has
 * no terminal punctuation. A trailing "→" is stripped before translating and
 * re-appended afterwards.
 */
function buildRetryVariants(
  orig: string,
  fallbackRetry: FallbackRetryOptions | undefined,
): RetryVariant[] {
  const preserveWords = fallbackRetry?.preserveWords?.length
    ? [...DEFAULT_PRESERVE_WORDS, ...fallbackRetry.preserveWords]
    : DEFAULT_PRESERVE_WORDS
  const retryAll = fallbackRetry?.retryAllEchoes ?? true
  const headline = isTitleCaseHeadline(orig)

  if (!headline && !retryAll) return []

  let base = orig.trim()
  let hadArrow = false
  if (base.endsWith('→')) {
    hadArrow = true
    base = base.slice(0, -1).trim()
  }
  if (!base) return []

  const stripAddedPeriod = !hasTerminalPunctuation(base)
  const normalized = smartSentenceCase(base, preserveWords)
  const variants: RetryVariant[] = []
  const seen = new Set<string>()

  const push = (input: string, addedPeriod: boolean) => {
    if (!input || seen.has(input)) return
    seen.add(input)
    variants.push({ input, addedPeriod, hadArrow, stripAddedPeriod })
  }

  // Variant 1: smart sentence-case. Worth trying for headlines, or whenever it
  // actually changes the input (e.g. "Call us on WhatsApp" -> "call us on WhatsApp").
  if (headline || normalized !== base) {
    push(normalized, false)
  }
  // Variant 2: normalized + "." — the engine translates punctuated sentences
  // reliably where it echoes bare phrases.
  if (!hasTerminalPunctuation(normalized)) {
    push(`${normalized}.`, true)
  }

  return variants
}

function restoreRetryResult(res: string, variant: RetryVariant): string {
  let out = res.trim()
  if (variant.stripAddedPeriod) {
    out = out.replace(/[.]+$/, '')
  }
  if (variant.hadArrow) {
    out = `${out} →`
  }
  return out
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
export async function translateBatchViaLibreDetailed(
  strings: string[],
  targetLocale: string,
  sourceLocale = 'en',
  baseUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
  chunkSize = 30,
  maxRetries = 3,
  onChunk?: (succeededCount: number, failedCount: number) => void,
  fallbackRetry?: FallbackRetryOptions,
): Promise<BatchTranslationResult> {
  const translationMap = new Map<string, string>()
  const failed = new Set<string>()
  if (strings.length === 0) return { map: translationMap, failed }

  // Empty strings map to themselves (no translation needed, not a failure).
  const workStrings: string[] = []
  for (const s of strings) {
    if (!s || !s.trim()) {
      translationMap.set(s, s)
    } else {
      workStrings.push(s)
    }
  }

  if (workStrings.length === 0) {
    return { map: translationMap, failed }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Connection: 'keep-alive',
  }
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`
  }

  const MAX_CHUNK_CHARS = 5000

  const attemptChunk = async (
    chunk: string[],
    timeoutMs = 60000,
    retries = maxRetries,
  ): Promise<string[] | null> => {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const res = await fetch(`${baseUrl}/translate`, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            q: chunk,
            source: sourceLocale,
            target: targetLocale,
            format: 'text',
            ...(apiKey ? { api_key: apiKey } : {}),
          }),
        })

        if (res.ok) {
          const data: any = await res.json()
          const arr = Array.isArray(data.translatedText) ? data.translatedText : [data.translatedText]
          if (arr.length === chunk.length) {
            return arr.map((t: any) => decodeHtmlEntities(t ?? ''))
          }
          console.warn(
            `[auto-translate] Chunk response length mismatch (${arr.length} != ${chunk.length}), retrying...`,
          )
        } else {
          const errText = await res.text()
          console.warn(`[auto-translate] Attempt ${attempt}/${retries} returned HTTP ${res.status}: ${errText}`)
        }
      } catch (err: any) {
        console.warn(`[auto-translate] Attempt ${attempt}/${retries} error: ${err.message}`)
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, attempt * 1500))
      }
    }
    return null
  }

  /**
   * Retries a list of echoed strings with normalized variants.
   * Returns a map of original -> translated string for the echoes that a
   * variant rescued. Echoes no variant rescues are left out (caller marks
   * them failed).
   */
  const retryEchoVariants = async (echoes: string[]): Promise<Map<string, string>> => {
    const rescued = new Map<string, string>()
    // Fork 1.4.0: the retry is ON by default (only `enabled: false` disables
    // it). In v1.3.3 the retry was opt-in, but in the fork echoes are never
    // returned as translations, so the retry is the only way an echoed string
    // ever gets translated — leaving it off by default would fail every job
    // containing a deterministically-echoed Title-Case string. Spec §8(e)
    // requires the rescue to work with default options.
    if (fallbackRetry?.enabled === false || echoes.length === 0) return rescued

    // Build variant jobs, deduping identical variant inputs across echoes.
    const jobs: { orig: string; variants: RetryVariant[] }[] = []
    const variantInputs: string[] = []
    const variantInputIndex = new Map<string, number>()
    for (const orig of echoes) {
      const variants = buildRetryVariants(orig, fallbackRetry)
      if (variants.length === 0) continue
      jobs.push({ orig, variants })
      for (const v of variants) {
        if (!variantInputIndex.has(v.input)) {
          variantInputIndex.set(v.input, variantInputs.length)
          variantInputs.push(v.input)
        }
      }
    }
    if (jobs.length === 0 || variantInputs.length === 0) return rescued

    // Translate all variant inputs in one batch; fall back to per-input calls.
    const variantResults = new Map<string, string>()
    const batch = await attemptChunk(variantInputs, 40000, 2)
    if (batch && batch.length === variantInputs.length) {
      variantInputs.forEach((input, i) => {
        if (batch[i] !== undefined) variantResults.set(input, batch[i])
      })
    } else {
      for (const input of variantInputs) {
        const one = await attemptChunk([input], 15000, 1)
        if (one && one[0] !== undefined) variantResults.set(input, one[0])
      }
    }

    for (const { orig, variants } of jobs) {
      for (const variant of variants) {
        const res = variantResults.get(variant.input)
        if (res !== undefined && !looksUntranslated(res, variant.input, targetLocale)) {
          rescued.set(orig, restoreRetryResult(res, variant))
          break
        }
      }
    }
    return rescued
  }

  // Handle any exceptionally large strings (> MAX_CHUNK_CHARS) individually by splitting.
  // If any part fails, the whole string is failed — never join source text back in.
  const normalStrings: string[] = []
  for (const s of workStrings) {
    if (s.length > MAX_CHUNK_CHARS) {
      const parts = splitLargeString(s, MAX_CHUNK_CHARS)
      const translatedParts: string[] = []
      let partFailed = false
      for (const part of parts) {
        const trans = await attemptChunk([part])
        if (trans && !looksUntranslated(trans[0], part, targetLocale)) {
          translatedParts.push(trans[0])
        } else {
          // One echo attempt on the part before giving up on the whole string.
          const rescued = await retryEchoVariants([part])
          const r = rescued.get(part)
          if (r !== undefined) {
            translatedParts.push(r)
          } else {
            partFailed = true
            break
          }
        }
      }
      if (!partFailed) {
        translationMap.set(s, translatedParts.join('\n\n'))
      } else {
        failed.add(s)
      }
    } else {
      normalStrings.push(s)
    }
  }

  // Build chunks strictly bounded by string count AND cumulative characters
  const chunks: string[][] = []
  let cur: string[] = []
  let curChars = 0
  for (const s of normalStrings) {
    const len = s.length
    if (cur.length >= chunkSize || curChars + len > MAX_CHUNK_CHARS) {
      if (cur.length > 0) chunks.push(cur)
      cur = []
      curChars = 0
    }
    cur.push(s)
    curChars += len
  }
  if (cur.length) chunks.push(cur)

  for (const chunk of chunks) {
    const translated = await attemptChunk(chunk)

    if (translated) {
      const echoes: string[] = []
      chunk.forEach((orig, idx) => {
        if (looksUntranslated(translated[idx], orig, targetLocale)) {
          echoes.push(orig)
        } else {
          translationMap.set(orig, translated[idx])
        }
      })

      let failedInChunk = 0
      if (echoes.length > 0) {
        const rescued = await retryEchoVariants(echoes)
        for (const orig of echoes) {
          const r = rescued.get(orig)
          if (r !== undefined) {
            translationMap.set(orig, r)
          } else {
            failed.add(orig)
            failedInChunk++
          }
        }
      }

      if (onChunk) onChunk(chunk.length - failedInChunk, failedInChunk)
      if (failedInChunk > 0) {
        console.warn(`[auto-translate] ${failedInChunk}/${chunk.length} strings came back untranslated (source echo) — left untranslated, not saved as source`)
      }
      continue
    }

    // Chunk failed after retries — fall back to fast per-string requests (15s timeout, 1 attempt)
    console.warn(
      `[auto-translate] Chunk of ${chunk.length} strings failed, falling back to per-string requests...`,
    )
    let failedInChunk = 0
    for (const s of chunk) {
      const one = await attemptChunk([s], 15000, 1)
      if (one && !looksUntranslated(one[0], s, targetLocale)) {
        translationMap.set(s, one[0])
        continue
      }
      const rescued = await retryEchoVariants([s])
      const r = rescued.get(s)
      if (r !== undefined) {
        translationMap.set(s, r)
      } else {
        failed.add(s)
        failedInChunk++
      }
    }
    if (onChunk) onChunk(chunk.length - failedInChunk, failedInChunk)
    if (failedInChunk > 0) {
      console.error(`[auto-translate] ${failedInChunk} strings failed even after per-string fallback. Left untranslated (not saved as source).`)
    }
  }

  return { map: translationMap, failed }
}

/**
 * Translates an array of distinct strings in chunks. Compatibility wrapper
 * around translateBatchViaLibreDetailed — same signature and return type as
 * v1.3.3 (a Map of successfully translated strings only). Echoes and failures
 * are ABSENT from the map; use translateBatchViaLibreDetailed to inspect them.
 */
export async function translateBatchViaLibre(
  strings: string[],
  targetLocale: string,
  sourceLocale = 'en',
  baseUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
  chunkSize = 30,
  maxRetries = 3,
  onChunk?: (succeededCount: number, failedCount: number) => void,
  fallbackRetry?: FallbackRetryOptions,
): Promise<Map<string, string>> {
  const { map } = await translateBatchViaLibreDetailed(
    strings,
    targetLocale,
    sourceLocale,
    baseUrl,
    apiKey,
    chunkSize,
    maxRetries,
    onChunk,
    fallbackRetry,
  )
  return map
}

/**
 * Translates a key-value dictionary { t_0: "Hello", t_1: "World" }.
 * Entries whose values did not translate keep the original (unchanged
 * behaviour) — callers that need to detect the gap should use
 * translateBatchViaLibreDetailed directly.
 */
export async function translateJsonObjectViaLibre(
  obj: Record<string, string>,
  targetLocale: string,
  sourceLocale = 'en',
  baseUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
): Promise<Record<string, string>> {
  const keys = Object.keys(obj)
  if (keys.length === 0) return {}

  const translatableEntries: { key: string; value: string }[] = []
  const result: Record<string, string> = { ...obj }

  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string' && value.trim()) {
      translatableEntries.push({ key, value })
    }
  }

  if (translatableEntries.length === 0) return result

  const values = translatableEntries.map((e) => e.value)
  const map = await translateBatchViaLibre(values, targetLocale, sourceLocale, baseUrl, apiKey)

  translatableEntries.forEach((entry) => {
    const trans = map.get(entry.value)
    if (trans) {
      result[entry.key] = trans
    }
  })

  return result
}
