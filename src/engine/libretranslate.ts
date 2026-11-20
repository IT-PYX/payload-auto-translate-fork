import { decodeHtmlEntities } from './filter'
import type { FallbackRetryOptions } from '../types'

const SCRIPT_PATTERNS: Record<string, RegExp> = {
  ar: /[\u0600-\u06FF\u0750-\u077F]/,
  ru: /[\u0400-\u04FF]/,
  ja: /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/,
}

// In-memory string translation cache: sourceLocale:targetLocale:text -> translatedText
const translationCache = new Map<string, string>()

function isTitleCaseHeadline(text: string): boolean {
  if (!text || text.length < 8 || !text.includes(' ')) return false
  const words = text.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w))
  if (words.length < 2) return false
  const capitalized = words.filter((w) => /^[A-Z]/.test(w))
  return capitalized.length / words.length >= 0.6
}

function toSentenceCase(text: string): string {
  if (!text) return ''
  const trimmed = text.trim()
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase()
}

/**
 * Detects translations that came back as (near-)identical source text.
 * LibreTranslate occasionally echoes English — sometimes with a case change — for
 * certain short/technical strings. Writing those as "translations" silently poisons
 * localized rows, so they are treated as failures and the original is preserved
 * (the crawler re-detects and retries them on the next run).
 */
function looksUntranslated(val: unknown, orig: string, targetLocale: string): boolean {
  if (typeof val !== 'string' || !val.trim()) return true
  if (val === orig) return true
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
 * Translates a single text string using LibreTranslate with retry logic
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
      if (attempt === maxRetries) {
        console.warn(`[auto-translate] Failed translating string after ${maxRetries} attempts: ${err.message}`)
        return text
      }
      await new Promise((r) => setTimeout(r, attempt * 1000))
    }
  }

  return text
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

/**
 * Translates an array of distinct strings in chunks with persistent keep-alive and retry.
 * Chunks are bounded by both string count and total characters, and a failed chunk
 * falls back to per-string requests so one oversized string cannot sink the whole chunk.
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
  const translationMap = new Map<string, string>()
  if (strings.length === 0) return translationMap

  // 1. Resolve any previously cached translations first
  const uncachedStrings: string[] = []
  for (const s of strings) {
    if (!s || !s.trim()) {
      translationMap.set(s, s)
      continue
    }
    const cacheKey = `${sourceLocale}:${targetLocale}:${s}`
    const cached = translationCache.get(cacheKey)
    if (cached !== undefined) {
      translationMap.set(s, cached)
    } else {
      uncachedStrings.push(s)
    }
  }

  if (uncachedStrings.length === 0) {
    return translationMap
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

  const saveToMapAndCache = (orig: string, trans: string) => {
    translationMap.set(orig, trans)
    translationCache.set(`${sourceLocale}:${targetLocale}:${orig}`, trans)
  }

  // Handle any exceptionally large strings (> MAX_CHUNK_CHARS) individually by splitting
  const normalStrings: string[] = []
  for (const s of uncachedStrings) {
    if (s.length > MAX_CHUNK_CHARS) {
      const parts = splitLargeString(s, MAX_CHUNK_CHARS)
      const translatedParts: string[] = []
      for (const part of parts) {
        const trans = await attemptChunk([part])
        translatedParts.push(trans ? trans[0] : part)
      }
      saveToMapAndCache(s, translatedParts.join('\n\n'))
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
      let flagged = 0
      const retryCandidates: { orig: string; transformed: string }[] = []

      chunk.forEach((orig, idx) => {
        if (looksUntranslated(translated[idx], orig, targetLocale)) {
          if (fallbackRetry?.enabled && isTitleCaseHeadline(orig)) {
            const transformed =
              fallbackRetry.strategy === 'lower-case' ? orig.toLowerCase() : toSentenceCase(orig)
            retryCandidates.push({ orig, transformed })
          } else {
            saveToMapAndCache(orig, orig)
            flagged++
          }
        } else {
          saveToMapAndCache(orig, translated[idx])
        }
      })

      // Attempt fallback retry on Title Case echo candidates
      if (retryCandidates.length > 0) {
        const transformedList = retryCandidates.map((c) => c.transformed)
        const retryResults = await attemptChunk(transformedList, 40000, 2)
        if (retryResults && retryResults.length === retryCandidates.length) {
          retryCandidates.forEach((c, i) => {
            const res = retryResults[i]
            if (res && !looksUntranslated(res, c.transformed, targetLocale)) {
              saveToMapAndCache(c.orig, res)
            } else {
              saveToMapAndCache(c.orig, c.orig)
              flagged++
            }
          })
        } else {
          for (const c of retryCandidates) {
            const one = await attemptChunk([c.transformed], 15000, 1)
            if (one && !looksUntranslated(one[0], c.transformed, targetLocale)) {
              saveToMapAndCache(c.orig, one[0])
            } else {
              saveToMapAndCache(c.orig, c.orig)
              flagged++
            }
          }
        }
      }

      if (onChunk) onChunk(chunk.length - flagged, flagged)
      if (flagged > 0) {
        console.warn(`[auto-translate] ${flagged}/${chunk.length} strings came back untranslated (source echo)`)
      }
      continue
    }

    // Chunk failed after retries — fall back to fast per-string requests (15s timeout, 1 attempt)
    console.warn(
      `[auto-translate] Chunk of ${chunk.length} strings failed, falling back to per-string requests...`,
    )
    let failed = 0
    for (const s of chunk) {
      const one = await attemptChunk([s], 15000, 1)
      if (one && !looksUntranslated(one[0], s, targetLocale)) {
        saveToMapAndCache(s, one[0])
      } else if (fallbackRetry?.enabled && isTitleCaseHeadline(s)) {
        const transformed =
          fallbackRetry.strategy === 'lower-case' ? s.toLowerCase() : toSentenceCase(s)
        const retryOne = await attemptChunk([transformed], 15000, 1)
        if (retryOne && !looksUntranslated(retryOne[0], transformed, targetLocale)) {
          saveToMapAndCache(s, retryOne[0])
        } else {
          saveToMapAndCache(s, s)
          failed++
        }
      } else {
        saveToMapAndCache(s, s)
        failed++
      }
    }
    if (onChunk) onChunk(chunk.length - failed, failed)
    if (failed > 0) {
      console.error(`[auto-translate] ${failed} strings failed even after per-string fallback. Preserving originals.`)
    }
  }

  return translationMap
}

/**
 * Translates a key-value dictionary { t_0: "Hello", t_1: "World" }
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
