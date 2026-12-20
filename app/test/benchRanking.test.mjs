import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

// The app orders OpenRouter free models by the hourly bench (bench-results/openrouter/latest.json).
// Model ids below are fake; the file shape follows tools/openrouter-tester/orbench/aggregate.py.
let server, b, m, storage
const NOW = Date.parse('2026-12-20T07:00:00Z')

function stats(score, samples) {
  return { samples, score, availability: score ? 0.9 : 0, accuracy: score ? 0.9 : null, eligible: score > 0.6 }
}

function benchFile(overrides = {}) {
  return {
    schema_version: 1,
    generated_at: '2026-12-20T06:46:00Z',
    generated_at_taipei: '2026-12-20 14:46',
    window_hours: 72,
    min_samples: 3,
    status: 'ok',
    recommended: { text: 'lab/best:free', vision: null },
    fallbacks: { text: ['lab/second:free', 'lab/gone:free'], vision: [], vision_provisional: ['lab/broken:free'] },
    models: [
      { id: 'lab/best:free', vision: true, text: stats(0.95, 24), image: stats(0.5, 24) },
      { id: 'lab/second:free', vision: false, text: stats(0.9, 40), image: stats(0, 0) },
      { id: 'lab/broken:free', vision: true, text: stats(0, 23), image: stats(0.1, 25) },
      { id: 'lab/new:free', vision: false, text: stats(0, 1), image: stats(0, 0) },
    ],
    ...overrides,
  }
}

const catalog = (ids) => ids.map(([id, vision]) => ({
  id, name: id, promptPrice: 0, completionPrice: 0, mayHaveOtherFees: false, isFree: true, isVision: vision, contextLength: 0,
}))

before(async () => {
  const local = new Map()
  globalThis.window = { localStorage: {
    getItem: (key) => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  } }
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  b = await server.ssrLoadModule('/src/ai/bench-ranking.ts')
  m = await server.ssrLoadModule('/src/ai/openrouter-models.ts')
  ;({ storage } = await server.ssrLoadModule('/src/storage.ts'))
})
after(async () => { await server?.close() })
beforeEach(async () => { await storage.setBenchCache('') })

test('latest.json gives recommended-then-fallback order and flags models that almost never answer', () => {
  const r = b.parseBenchRanking(benchFile())
  assert.deepEqual(r.preferred.text, ['lab/best:free', 'lab/second:free', 'lab/gone:free'])
  assert.deepEqual(r.preferred.vision, [])
  assert.deepEqual(r.avoid.text, ['lab/broken:free']) // lab/new has too few samples to judge
  assert.deepEqual(r.avoid.vision, ['lab/broken:free'])
  assert.equal(r.generatedAtTaipei, '2026-12-20 14:46')
})

test('unknown or broken files are ignored', () => {
  for (const raw of [null, 'x', [], {}, benchFile({ schema_version: 2 }), benchFile({ generated_at: 'soon' })]) {
    assert.equal(b.parseBenchRanking(raw), null)
  }
  const odd = b.parseBenchRanking(benchFile({ recommended: { text: 42 }, fallbacks: null, models: 'none' }))
  assert.deepEqual(odd.preferred, { text: [], vision: [] })
  assert.deepEqual(odd.avoid, { text: [], vision: [] })
})

test('bench order goes first, built-in order next, broken models last, never adding missing ones', () => {
  const ranking = b.parseBenchRanking(benchFile())
  const models = catalog([
    ['google/gemma-4-26b-a4b-it:free', true], // built-in DEFAULT_MODEL
    ['lab/broken:free', true],
    ['lab/second:free', false],
    ['lab/best:free', true],
    ['aaa/other:free', false],
  ])
  assert.deepEqual(m.rankFreeCandidates(models, 'text', ranking),
    ['lab/best:free', 'lab/second:free', 'google/gemma-4-26b-a4b-it:free', 'aaa/other:free', 'lab/broken:free'])
  // Vision: nothing passed the bench bar, so only the broken model moves (to the end).
  assert.deepEqual(m.rankFreeCandidates(models, 'vision', ranking),
    ['google/gemma-4-26b-a4b-it:free', 'lab/best:free', 'lab/broken:free'])
  // No ranking: unchanged built-in behaviour.
  assert.deepEqual(m.rankFreeCandidates(models, 'text'),
    ['google/gemma-4-26b-a4b-it:free', 'aaa/other:free', 'lab/best:free', 'lab/broken:free', 'lab/second:free'])
})

test('downloads at most hourly, keeps the last good copy offline, and drops rankings older than 3 days', async t => {
  let fetches = 0
  let respond = () => Response.json(benchFile())
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    fetches++
    assert.equal(url, b.BENCH_URL)
    assert.equal(init.credentials, 'omit')
    return respond()
  })
  assert.equal((await b.getBenchRanking({ now: NOW })).preferred.text[0], 'lab/best:free')
  await b.getBenchRanking({ now: NOW + 30 * 60 * 1000 })
  assert.equal(fetches, 1, 'second read within the hour uses the cache')

  respond = () => { throw new TypeError('offline') }
  const offline = await b.getBenchRanking({ now: NOW + 2 * 3600 * 1000 })
  assert.equal(fetches, 2)
  assert.equal(offline.preferred.text[0], 'lab/best:free', 'offline falls back to the cached copy')

  respond = () => new Response('not found', { status: 404 })
  assert.equal(await b.getBenchRanking({ now: NOW + 4 * 24 * 3600 * 1000 }), null, 'stale ranking is ignored')

  respond = () => Response.json(benchFile({ schema_version: 99 }))
  await storage.setBenchCache('')
  assert.equal(await b.getBenchRanking({ now: NOW, force: true }), null)
})

test('auto-pick uses the bench, and falls back to the built-in order when the bench is unreachable', async t => {
  await storage.setModelsCache('', 0)
  let benchUp = true
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === b.BENCH_URL) {
      if (!benchUp) throw new TypeError('offline')
      return Response.json(benchFile({ generated_at: new Date(Date.now() - 3600 * 1000).toISOString() }))
    }
    return Response.json({ data: [
      { id: 'google/gemma-4-26b-a4b-it:free', architecture: { input_modalities: ['text', 'image'] } },
      { id: 'lab/second:free' },
      { id: 'lab/broken:free' },
    ] })
  })
  const withBench = await m.resolveModelCandidates('text', 'auto-free', '')
  assert.deepEqual(withBench.ids, ['lab/second:free', 'google/gemma-4-26b-a4b-it:free', 'lab/broken:free'])

  benchUp = false
  await storage.setBenchCache('')
  const without = await m.resolveModelCandidates('text', 'auto-free', '')
  assert.deepEqual(without.ids, ['google/gemma-4-26b-a4b-it:free', 'lab/broken:free', 'lab/second:free'])
})
