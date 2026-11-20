import { isTranslatableField, shouldSkipValue } from './filter'
import { isLexicalNode, extractLexicalTextNodes } from './lexical-compressor'
import { translateBatchViaLibreDetailed, looksUntranslated } from './libretranslate'
import type { FallbackRetryOptions } from '../types'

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
export interface TranslationExtractionOptions {
  allowlist?: Set<string>
  allowlistPrefixes?: Set<string>
  /** §4 — translate `layout` blocks fields. Default true. */
  translateLayoutBlocks?: boolean
}

const TEXT_LIKE_FIELD_TYPES = new Set(['text', 'textarea', 'richText', 'code'])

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
export function buildLocalizedTextFieldPaths(fields: any[] = []): {
  allowlist: Set<string>
  prefixes: Set<string>
} {
  const allowlist = new Set<string>()

  const join = (base: string, part: string) => (base ? `${base}.${part}` : part)

  const walk = (fieldList: any[], basePath: string, inheritedLocalized: boolean) => {
    if (!Array.isArray(fieldList)) return
    for (const f of fieldList) {
      if (!f || typeof f !== 'object') continue

      if (f.type === 'tabs' && Array.isArray(f.tabs)) {
        for (const tab of f.tabs) {
          const tabLocalized = inheritedLocalized || tab?.localized === true
          if (tab?.name) {
            walk(tab.fields, join(basePath, tab.name), tabLocalized)
          } else {
            walk(tab.fields, basePath, tabLocalized)
          }
        }
        continue
      }

      if ((f.type === 'row' || f.type === 'collapsible') && Array.isArray(f.fields)) {
        walk(f.fields, basePath, inheritedLocalized)
        continue
      }

      if (f.type === 'group' && f.name) {
        walk(f.fields, join(basePath, f.name), inheritedLocalized || f.localized === true)
        continue
      }

      if (f.type === 'blocks' && f.name && Array.isArray(f.blocks)) {
        const localized = inheritedLocalized || f.localized === true
        for (const block of f.blocks) {
          if (!block?.slug) continue
          walk(block.fields, join(join(basePath, f.name), block.slug), localized)
        }
        continue
      }

      if (f.type === 'array' && f.name) {
        walk(f.fields, join(basePath, f.name), inheritedLocalized || f.localized === true)
        continue
      }

      if (f.name && f.name !== 'slug') {
        const localized = inheritedLocalized || f.localized === true
        if (localized && TEXT_LIKE_FIELD_TYPES.has(f.type)) {
          allowlist.add(join(basePath, f.name))
        }
      }
    }
  }

  walk(fields, '', false)

  const prefixes = new Set<string>()
  for (const p of allowlist) {
    const parts = p.split('.')
    for (let i = 1; i <= parts.length; i++) {
      prefixes.add(parts.slice(0, i).join('.'))
    }
  }

  return { allowlist, prefixes }
}

function fieldAllowedForExtraction(
  fieldPath: string,
  isLeaf: boolean,
  opts?: TranslationExtractionOptions,
): boolean {
  if (!opts?.allowlist) return true
  if (isLeaf) return opts.allowlist.has(fieldPath)
  return opts.allowlistPrefixes?.has(fieldPath) ?? false
}

/**
 * Extracts all distinct translatable strings from an arbitrary document object
 * (including plain strings, nested groups, blocks, arrays, and Lexical AST leaves).
 */
export function extractTranslatableStrings(
  obj: any,
  excludedFields: Set<string> = new Set(),
  strings: Set<string> = new Set(),
  allowSlug = false,
  customValueExclusions?: Set<string>,
  customValuePatterns?: (string | RegExp)[],
  opts?: TranslationExtractionOptions,
  path = '',
): Set<string> {
  if (!obj || typeof obj !== 'object') return strings

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const itemPath =
        item && typeof item === 'object' && typeof (item as any).blockType === 'string'
          ? path
            ? `${path}.${(item as any).blockType}`
            : (item as any).blockType
          : path
      extractTranslatableStrings(
        item,
        excludedFields,
        strings,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        itemPath,
      )
    }
    return strings
  }

  // If this object is a Lexical rich text AST, extract its text leaves
  if (isLexicalNode(obj)) {
    const textMap = extractLexicalTextNodes(obj)
    for (const text of textMap.values()) {
      if (!shouldSkipValue(text, customValueExclusions, customValuePatterns)) {
        strings.add(text)
      }
    }
    return strings
  }

  const translateLayoutBlocks = opts?.translateLayoutBlocks ?? true

  // Iterate object fields
  for (const [key, value] of Object.entries(obj)) {
    if (!isTranslatableField(key, excludedFields, allowSlug, translateLayoutBlocks)) continue

    const fieldPath = path ? `${path}.${key}` : key

    if (typeof value === 'string') {
      if (!fieldAllowedForExtraction(fieldPath, true, opts)) continue
      if (!shouldSkipValue(value, customValueExclusions, customValuePatterns)) {
        strings.add(value)
      }
    } else if (typeof value === 'object' && value !== null) {
      if (!fieldAllowedForExtraction(fieldPath, false, opts)) continue
      extractTranslatableStrings(
        value,
        excludedFields,
        strings,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        fieldPath,
      )
    }
  }

  return strings
}

/**
 * Injects translated strings back into a document structure.
 */
export function applyTranslationsToDocument(
  obj: any,
  translationMap: Map<string, string>,
  excludedFields: Set<string> = new Set(),
  allowSlug = false,
  customValueExclusions?: Set<string>,
  customValuePatterns?: (string | RegExp)[],
  opts?: TranslationExtractionOptions,
  path = '',
): any {
  if (obj === null || obj === undefined) return obj

  if (typeof obj !== 'object') {
    if (typeof obj === 'string' && !shouldSkipValue(obj, customValueExclusions, customValuePatterns)) {
      return translationMap.get(obj) || obj
    }
    return obj
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => {
      const itemPath =
        item && typeof item === 'object' && typeof (item as any).blockType === 'string'
          ? path
            ? `${path}.${(item as any).blockType}`
            : (item as any).blockType
          : path
      return applyTranslationsToDocument(
        item,
        translationMap,
        excludedFields,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        itemPath,
      )
    })
  }

  // Handle Lexical rich text AST
  if (isLexicalNode(obj)) {
    return applyLexicalASTWithMap(obj, translationMap, customValueExclusions, customValuePatterns)
  }

  const translateLayoutBlocks = opts?.translateLayoutBlocks ?? true

  // Handle plain objects, blocks, groups
  const result: Record<string, any> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (!isTranslatableField(key, excludedFields, allowSlug, translateLayoutBlocks)) {
      result[key] = value
      continue
    }

    const fieldPath = path ? `${path}.${key}` : key
    if (!fieldAllowedForExtraction(fieldPath, typeof value !== 'object' || value === null, opts)) {
      result[key] = value
      continue
    }

    if (typeof value === 'string') {
      if (!shouldSkipValue(value, customValueExclusions, customValuePatterns)) {
        result[key] = translationMap.get(value) || value
      } else {
        result[key] = value
      }
    } else if (typeof value === 'object' && value !== null) {
      result[key] = applyTranslationsToDocument(
        value,
        translationMap,
        excludedFields,
        allowSlug,
        customValueExclusions,
        customValuePatterns,
        opts,
        fieldPath,
      )
    } else {
      result[key] = value
    }
  }

  return result
}

function applyLexicalASTWithMap(
  node: any,
  translationMap: Map<string, string>,
  customValueExclusions?: Set<string>,
  customValuePatterns?: (string | RegExp)[],
): any {
  if (Array.isArray(node)) {
    return node.map((item) =>
      applyLexicalASTWithMap(item, translationMap, customValueExclusions, customValuePatterns),
    )
  } else if (node && typeof node === 'object') {
    const copy: any = { ...node }
    if (
      copy.type === 'text' &&
      typeof copy.text === 'string' &&
      copy.text.trim() &&
      !shouldSkipValue(copy.text, customValueExclusions, customValuePatterns)
    ) {
      const translated = translationMap.get(copy.text)
      if (translated) {
        copy.text = translated
      }
    }
    for (const k of Object.keys(copy)) {
      copy[k] = applyLexicalASTWithMap(
        copy[k],
        translationMap,
        customValueExclusions,
        customValuePatterns,
      )
    }
    return copy
  }
  return node
}

/**
 * Checks whether a value at the target locale is "empty" (not yet translated).
 * Returns true if the field should receive a new translation.
 */
function isValueEmpty(val: any): boolean {
  if (val === null || val === undefined) return true
  if (typeof val === 'string' && val.trim() === '') return true
  if (Array.isArray(val) && val.length === 0) return true
  return false
}

/**
 * Fork 1.4.0: an existing value is an "echo" of the source when it is equal
 * to the source (case- / punctuation-insensitively) or, for ar/ru/ja, carries
 * no target-script characters. v1.3.3 only re-translated values that were
 * empty or byte-identical to the source, so echoes that went through the old
 * naive sentence-case fallback ("What is a handheld terminal?" from
 * "What Is a Handheld Terminal?") froze in the target locale forever — the
 * v1.1.0 sub-sites froze ALL echoes this way. A value that is echo-like is
 * treated as untranslated and replaced by the fresh translation.
 */
function isEchoLikeValue(existing: any, source: any, targetLocale?: string): boolean {
  if (typeof existing !== 'string' || typeof source !== 'string') return false
  return looksUntranslated(existing, source, targetLocale || 'en')
}

function isEchoLikeArray(existing: any[], source: any[], targetLocale?: string): boolean {
  if (!Array.isArray(existing) || !Array.isArray(source)) return false
  if (existing.length !== source.length) return false
  return existing.every((v, i) => v === source[i] || isEchoLikeValue(v, source[i], targetLocale))
}

/**
 * Recursively merges translated values into existingDoc,
 * but ONLY where existingDoc has empty/null/undefined values.
 * Preserves existing human translations, arrays, and blocks.
 */
function getBaseId(item: any): string | null {
  if (!item || typeof item !== 'object' || !item.id) return null
  return String(item.id).replace(/(_[a-z]{2}(-[A-Z]{2})?)+$/, '')
}

function mergeArraysPreservingExisting(
  translated: any[],
  existing: any[],
  source?: any[],
  treatSourceMatchAsFallback = true,
  opts?: { translateLayoutBlocks?: boolean; targetLocale?: string },
): any[] {
  if (!Array.isArray(existing) || existing.length === 0) return translated
  if (!Array.isArray(translated) || translated.length === 0) return existing

  // Scalar arrays (strings, numbers) — check if existing matches source fallback
  if (typeof translated[0] !== 'object' || translated[0] === null) {
    if (
      treatSourceMatchAsFallback &&
      Array.isArray(source) &&
      source.length > 0 &&
      (JSON.stringify(existing) === JSON.stringify(source) ||
        isEchoLikeArray(existing, source, opts?.targetLocale)) &&
      !isValueEmpty(translated)
    ) {
      return translated
    }
    return existing
  }

  const availableExisting = [...existing]
  const usedIndices = new Set<number>()
  const result: any[] = []

  for (let i = 0; i < translated.length; i++) {
    const tItem = translated[i]
    if (!tItem || typeof tItem !== 'object') {
      result.push(tItem)
      continue
    }

    const tBaseId = getBaseId(tItem)
    const tBlockType = tItem.blockType
    let matchIdx = -1

    // 1. Try matching by base ID (handles reordered blocks / array items)
    if (tBaseId) {
      matchIdx = availableExisting.findIndex((eItem, idx) => {
        if (usedIndices.has(idx)) return false
        return getBaseId(eItem) === tBaseId
      })
    }

    // 2. Fallback: match by identical blockType (if blocks) or positional index (if plain array items)
    if (matchIdx === -1) {
      if (tBlockType) {
        if (
          i < availableExisting.length &&
          !usedIndices.has(i) &&
          availableExisting[i]?.blockType === tBlockType
        ) {
          matchIdx = i
        } else {
          matchIdx = availableExisting.findIndex(
            (eItem, idx) => !usedIndices.has(idx) && eItem?.blockType === tBlockType,
          )
        }
      } else {
        // Simple array item (e.g. items without blockType)
        if (i < availableExisting.length && !usedIndices.has(i) && !availableExisting[i]?.blockType) {
          matchIdx = i
        }
      }
    }

    // Locate corresponding source item
    let sItem: any = undefined
    if (Array.isArray(source)) {
      if (tBaseId) {
        sItem = source.find((s) => getBaseId(s) === tBaseId)
      }
      if (!sItem && i < source.length) {
        sItem = source[i]
      }
    }

    if (matchIdx !== -1) {
      usedIndices.add(matchIdx)
      result.push(
        mergePreservingExisting(
          tItem,
          availableExisting[matchIdx],
          sItem,
          treatSourceMatchAsFallback,
          opts,
        ),
      )
    } else {
      // Newly added source block: use translated version
      result.push(tItem)
    }
  }

  return result
}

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
export function mergePreservingExisting(
  translated: any,
  existing: any,
  source?: any,
  treatSourceMatchAsFallback = true,
  opts?: { translateLayoutBlocks?: boolean; targetLocale?: string },
): any {
  if (translated === null || translated === undefined) return translated
  if (existing === null || existing === undefined) return translated
  if (typeof translated !== 'object' || typeof existing !== 'object') {
    // Scalar — use translated if existing is empty or matches source fallback
    if (isValueEmpty(existing)) return translated
    if (
      treatSourceMatchAsFallback &&
      source !== undefined &&
      (existing === source || isEchoLikeValue(existing, source, opts?.targetLocale)) &&
      !isValueEmpty(translated)
    ) {
      return translated
    }
    return existing
  }

  // Fast-path: Lexical Rich Text AST identical to source
  if (
    treatSourceMatchAsFallback &&
    source &&
    isLexicalNode(translated) &&
    isLexicalNode(existing) &&
    isLexicalNode(source) &&
    JSON.stringify(existing) === JSON.stringify(source) &&
    !isValueEmpty(translated)
  ) {
    return translated
  }

  // Arrays — merge item-by-item preserving existing while adding new items
  if (Array.isArray(translated)) {
    if (Array.isArray(existing)) {
      return mergeArraysPreservingExisting(
        translated,
        existing,
        Array.isArray(source) ? source : undefined,
        treatSourceMatchAsFallback,
        opts,
      )
    }
    return translated
  }

  // Objects — merge field by field
  if (Array.isArray(existing)) {
    // existing is array but translated is not — shouldn't happen, but be safe
    return translated
  }

  const translateLayoutBlocks = opts?.translateLayoutBlocks ?? true
  const result: Record<string, any> = {}
  const allKeys = new Set([...Object.keys(translated), ...Object.keys(existing)])

  for (const key of allKeys) {
    const tVal = translated[key]
    const eVal = existing[key]
    const sVal = source && typeof source === 'object' ? source[key] : undefined

    // Non-translatable keys (blockType, id, etc.) — always take from translated
    if (!isTranslatableField(key, undefined, false, translateLayoutBlocks)) {
      result[key] = tVal !== undefined ? tVal : eVal
      continue
    }

    // If existing is empty, take translated
    if (isValueEmpty(eVal)) {
      result[key] = tVal
    } else if (
      typeof tVal === 'object' &&
      typeof eVal === 'object' &&
      tVal !== null &&
      eVal !== null
    ) {
      // Both are objects — recurse
      result[key] = mergePreservingExisting(tVal, eVal, sVal, treatSourceMatchAsFallback, opts)
    } else if (
      treatSourceMatchAsFallback &&
      sVal !== undefined &&
      (eVal === sVal || isEchoLikeValue(eVal, sVal, opts?.targetLocale)) &&
      !isValueEmpty(tVal)
    ) {
      // Untranslated fallback detected! Replace with translated value
      result[key] = tVal
    } else {
      // Existing has a distinct value — preserve it
      result[key] = eVal
    }
  }

  return result
}

export interface DocumentTranslationResult {
  doc: Record<string, any>
  /** Strings the document needed that did not translate (echo / engine failure). Empty on full success. */
  failed: Set<string>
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
export async function translateDocument(
  doc: Record<string, any>,
  targetLocale: string,
  sourceLocale = 'en',
  engineUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
  excludedFields: string[] = [],
  allowSlug = false,
  customValueExclusions?: string[],
  customValuePatterns?: (string | RegExp)[],
  fallbackRetry?: FallbackRetryOptions,
  options?: TranslationExtractionOptions,
): Promise<Record<string, any>> {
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
    options,
  )
  return translated
}

export async function translateDocumentDetailed(
  doc: Record<string, any>,
  targetLocale: string,
  sourceLocale = 'en',
  engineUrl = 'http://127.0.0.1:5000',
  apiKey?: string,
  excludedFields: string[] = [],
  allowSlug = false,
  customValueExclusions?: string[],
  customValuePatterns?: (string | RegExp)[],
  fallbackRetry?: FallbackRetryOptions,
  options?: TranslationExtractionOptions,
): Promise<DocumentTranslationResult> {
  const excludedSet = new Set(excludedFields)
  const valExclusionsSet = customValueExclusions ? new Set(customValueExclusions) : undefined

  // 1. Collect all distinct strings across the document
  const stringSet = extractTranslatableStrings(
    doc,
    excludedSet,
    new Set(),
    allowSlug,
    valExclusionsSet,
    customValuePatterns,
    options,
  )
  const distinctStrings = Array.from(stringSet)

  if (distinctStrings.length === 0) {
    return { doc, failed: new Set() }
  }

  // 2. Batch translate all distinct strings in one go (fail-explicit: the
  // returned map holds successes only; failures are in `failed`).
  const { map: translationMap, failed } = await translateBatchViaLibreDetailed(
    distinctStrings,
    targetLocale,
    sourceLocale,
    engineUrl,
    apiKey,
    15,
    3,
    undefined,
    fallbackRetry,
  )

  // 3. Re-inject translated values into document clone (untranslated strings
  // stay as source text here — the caller decides whether that is an error).
  const translatedDoc = applyTranslationsToDocument(
    doc,
    translationMap,
    excludedSet,
    allowSlug,
    valExclusionsSet,
    customValuePatterns,
    options,
  )

  return { doc: translatedDoc, failed }
}
