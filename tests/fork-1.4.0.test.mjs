// Fork 1.4.0 tests — PATCH-SPEC §8 (a)–(f) plus the §2 engine health probe.
//
// All tests run against a stubbed `fetch` modelling the real LibreTranslate
// behaviour: Title-Case phrases are echoed verbatim (deterministic model
// refusal), sentence-case input translates, and a HARD_ECHO set echoes in
// every form. No real engine or database is touched.
import test from 'node:test'
import assert from 'node:assert/strict'

// The queue must not create a pg pool in tests.
delete process.env.DATABASE_URL

const {
  translateBatchViaLibreDetailed,
  translateDocumentDetailed,
  buildLocalizedTextFieldPaths,
  smartSentenceCase,
  checkLibreTranslateHealth,
  mergePreservingExisting,
  TranslationQueue,
} = await import('../dist/index.js')

const ENGINE = 'http://127.0.0.1:5000'

// --- Mock LibreTranslate engine -------------------------------------------
const HARD_ECHO = new Set(['BB-DS-01']) // echoes in every form, even dotted variants
let mode = 'live' // 'live' | '500' | 'languages-down'
let fetchCalls = 0

function isTitleCaseHeadline(s) {
  const words = s.trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return false
  const cap = words.filter((w) => /^[A-Z]/.test(w)).length
  return cap / words.length >= 0.6
}

function mockTranslateOne(q, target) {
  const stripped = q.replace(/\.$/, '')
  if (HARD_ECHO.has(stripped)) return q // echo, verbatim
  if (isTitleCaseHeadline(q)) return q // engine refuses Title-Case phrases
  return `[${target}] ${q}`
}

globalThis.fetch = async (url, init = {}) => {
  fetchCalls++
  const u = String(url)
  if (u.endsWith('/languages')) {
    if (mode === 'languages-down') {
      return {
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: async () => 'down',
        json: async () => {
          throw new Error('down')
        },
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => [{ code: 'en' }, { code: 'es' }, { code: 'fr' }],
    }
  }
  if (u.endsWith('/translate')) {
    if (mode === '500') {
      return { ok: false, status: 500, statusText: 'Internal Server Error', text: async () => 'boom' }
    }
    const body = JSON.parse(init.body)
    const qs = Array.isArray(body.q) ? body.q : [body.q]
    const out = qs.map((q) => mockTranslateOne(q, body.target))
    return { ok: true, status: 200, json: async () => ({ translatedText: out }) }
  }
  throw new Error(`unexpected fetch: ${u}`)
}

function stubPayload(fields, existingDoc, onUpdate) {
  // Fork 1.4.2 post-write verification re-reads the target locale after
  // update; the stub must reflect the write like a real Payload would.
  let landed = { ...existingDoc }
  return {
    collections: { products: { config: { fields } } },
    findByID: async () => landed,
    update: async (args) => {
      onUpdate(args.data)
      landed = { ...landed, ...args.data }
      return {}
    },
  }
}

test('Fork 1.4.0 (a) — an echo is never returned as a translation, and never cached', async () => {
  const before = fetchCalls
  const { map, failed } = await translateBatchViaLibreDetailed(['BB-DS-01'], 'es', 'en', ENGINE)
  assert.equal(map.get('BB-DS-01'), undefined, 'echo must not enter the translation map')
  assert.ok(failed.has('BB-DS-01'), 'echo must be reported as failed')

  // A second call must hit the engine again — the module-level cache is gone.
  const { map: map2 } = await translateBatchViaLibreDetailed(['BB-DS-01'], 'es', 'en', ENGINE)
  assert.equal(map2.get('BB-DS-01'), undefined)
  assert.ok(fetchCalls > before, 'second call must re-probe the engine (no cache)')

  // translateDocumentDetailed keeps the v1.3.3 return shape (failed strings
  // stay as source text in the doc) but reports them in `failed`.
  const { doc, failed: docFailed } = await translateDocumentDetailed(
    { title: 'BB-DS-01' },
    'es',
    'en',
    ENGINE,
  )
  assert.equal(doc.title, 'BB-DS-01')
  assert.ok(docFailed.has('BB-DS-01'))
})

test('Fork 1.4.0 (b) — engine HTTP 500 makes the job throw and saves nothing', async () => {
  mode = '500'
  try {
    const queue = new TranslationQueue({ engineUrl: ENGINE, slug: { enabled: false } })
    let saved = null
    queue.setPayload(
      stubPayload(
        [
          { name: 'title', type: 'text', localized: true },
          { name: 'slug', type: 'text', localized: true },
        ],
        {},
        (data) => {
          saved = data
        },
      ),
    )
    await assert.rejects(
      queue.translateAndSaveSingleLocale({
        entityType: 'collection',
        slug: 'products',
        docId: 1,
        sourceLocale: 'en',
        targetLocale: 'es',
        data: { title: 'Hello world', slug: 'hello-world' },
      }),
      /failed to translate/,
    )
    assert.equal(saved, null, 'no update must be written when translation fails')
  } finally {
    mode = 'live'
  }
})

test('Fork 1.4.0 (c) — select / non-localized values are never translated and never saved', async () => {
  const queue = new TranslationQueue({ engineUrl: ENGINE })
  let saved = null
  const fields = [
    { name: 'title', type: 'text', localized: true },
    { name: 'linkType', type: 'select', localized: false },
    { name: 'internalNote', type: 'text', localized: false },
    { name: 'slug', type: 'text', localized: true },
  ]
  queue.setPayload(
    stubPayload(fields, {}, (data) => {
      saved = data
    }),
  )
  await queue.translateAndSaveSingleLocale({
    entityType: 'collection',
    slug: 'products',
    docId: 7,
    sourceLocale: 'en',
    targetLocale: 'es',
    data: {
      title: 'Speed gate for offices',
      linkType: 'custom',
      internalNote: 'do not translate',
      slug: 'speed-gate',
    },
  })
  assert.equal(saved.title, '[es] Speed gate for offices')
  assert.equal(saved.linkType, undefined, 'select value must not reach the update payload')
  assert.equal(saved.internalNote, undefined, 'non-localized text must not reach the update payload')
  assert.equal(saved.slug, 'speed-gate')
})

test('Fork 1.4.0 (d) — layout blocks translate, block ids untouched, human target text preserved', async () => {
  const schema = [
    {
      name: 'layout',
      type: 'blocks',
      localized: true,
      blocks: [{ slug: 'hero', fields: [{ name: 'heading', type: 'text', localized: true }] }],
    },
  ]
  const { allowlist, prefixes } = buildLocalizedTextFieldPaths(schema)
  const { doc, failed } = await translateDocumentDetailed(
    { layout: [{ id: 'hero-1', blockType: 'hero', heading: 'Welcome to EASCO' }] },
    'es',
    'en',
    ENGINE,
    undefined,
    [],
    false,
    undefined,
    undefined,
    undefined,
    { allowlist, allowlistPrefixes: prefixes, translateLayoutBlocks: true },
  )
  assert.equal(failed.size, 0)
  // The smart normalizer lower-cased the headline but kept EASCO.
  assert.equal(doc.layout[0].heading, '[es] welcome to EASCO')
  assert.equal(doc.layout[0].id, 'hero-1', 'block id must not be translated')

  // Merge: a human-edited target heading survives a re-translation.
  const merged = mergePreservingExisting(
    { layout: [{ id: 'hero-1', blockType: 'hero', heading: '[es] welcome to EASCO' }] },
    { layout: [{ id: 'hero-1_es', blockType: 'hero', heading: 'Bienvenido a EASCO' }] },
    { layout: [{ id: 'hero-1', blockType: 'hero', heading: 'Welcome to EASCO' }] },
    true,
    { translateLayoutBlocks: true, targetLocale: 'es' },
  )
  assert.equal(merged.layout[0].heading, 'Bienvenido a EASCO')
})

test('Fork 1.4.0 (e) — smart normalizer preserves KEEP words and rescues echoed Title-Case strings', async () => {
  // Per spec §5 the normalizer lowercases the first letter of EACH word
  // (including the first) except KEEP words, digit words, camelCase and "I".
  assert.equal(smartSentenceCase('What Is a Handheld Terminal?'), 'what is a handheld terminal?')
  // KEEP words match as substrings, so GODEN survives inside a heading.
  assert.equal(smartSentenceCase('GODEN Speed Gate Solutions'), 'GODEN speed gate solutions')
  assert.equal(smartSentenceCase('LED access display screens'), 'LED access display screens')

  // The mock echoes the Title-Case input but translates its sentence-case variant.
  const { map, failed } = await translateBatchViaLibreDetailed(
    ['What Is a Handheld Terminal?'],
    'es',
    'en',
    ENGINE,
  )
  assert.equal(failed.size, 0)
  assert.equal(map.get('What Is a Handheld Terminal?'), '[es] what is a handheld terminal?')
})

test('Fork 1.4.0 (f) — existing target slug is never regenerated; callback fires on first generation', async () => {
  const slugChanges = []
  const queue = new TranslationQueue({
    engineUrl: ENGINE,
    slug: {
      enabled: true,
      onSlugChange: async (info) => {
        slugChanges.push(info)
      },
    },
  })
  const fields = [
    { name: 'title', type: 'text', localized: true },
    { name: 'slug', type: 'text', localized: true },
  ]

  // Case 1: an existing target slug survives a title change.
  let saved = null
  queue.setPayload(
    stubPayload(fields, { slug: 'de-alter-titel', title: 'Alter Titel' }, (data) => {
      saved = data
    }),
  )
  await queue.translateAndSaveSingleLocale({
    entityType: 'collection',
    slug: 'products',
    docId: 42,
    sourceLocale: 'en',
    targetLocale: 'de',
    data: { title: 'New Title', slug: 'new-title' },
  })
  assert.equal(saved.slug, 'de-alter-titel', 'frozen slug must not be regenerated')
  assert.equal(slugChanges.length, 0, 'no callback when the slug did not change')

  // Case 2: first generation — no stored slug yet.
  saved = null
  queue.setPayload(
    stubPayload(fields, {}, (data) => {
      saved = data
    }),
  )
  await queue.translateAndSaveSingleLocale({
    entityType: 'collection',
    slug: 'products',
    docId: 43,
    sourceLocale: 'en',
    targetLocale: 'de',
    data: { title: 'New Title', slug: 'new-title' },
  })
  assert.ok(typeof saved.slug === 'string' && saved.slug.length > 0)
  assert.notEqual(saved.slug, 'new-title')
  assert.equal(slugChanges.length, 1)
  assert.equal(slugChanges[0].oldSlug, '')
  assert.equal(slugChanges[0].newSlug, saved.slug)
  assert.equal(slugChanges[0].collection, 'products')
  assert.equal(slugChanges[0].docId, 43)
  assert.equal(slugChanges[0].locale, 'de')
})

test('Fork 1.4.0 (§2) — engine health probe reports up/down', async () => {
  let health = await checkLibreTranslateHealth(ENGINE)
  assert.equal(health.ok, true)
  assert.ok(health.languages.includes('es'))

  mode = 'languages-down'
  try {
    health = await checkLibreTranslateHealth(ENGINE)
    assert.equal(health.ok, false)
    assert.ok(health.error)
  } finally {
    mode = 'live'
  }
})

test('Fork 1.4.2 (g) — save-back that lands in the wrong locale row fails loudly', async () => {
  const queue = new TranslationQueue({ engineUrl: ENGINE, slug: { enabled: true } })
  const fields = [
    { name: 'title', type: 'text', localized: true },
    { name: 'slug', type: 'text', localized: true },
  ]
  // Simulates the 2026-12-07 slugGuard req.locale mutation: update()
  // "succeeds" but the target-locale row stays empty (the write went to
  // the source locale instead). findByID always returns the empty doc.
  queue.setPayload({
    collections: { products: { config: { fields } } },
    findByID: async () => ({}),
    update: async () => ({}),
  })
  await assert.rejects(
    queue.translateAndSaveSingleLocale({
      entityType: 'collection',
      slug: 'products',
      docId: 44,
      sourceLocale: 'en',
      targetLocale: 'de',
      data: { title: 'New Title', slug: 'new-title' },
    }),
    /save-back verification failed/,
  )
})
