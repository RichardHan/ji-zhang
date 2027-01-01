import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { AiTimeoutError, fetchWithTimeout, withTimeout } from '../src/ai/timeout.ts'

// A model that never answers must not stall bookkeeping.
const never = () => new Promise(() => {})

test('fetchWithTimeout aborts a request that never answers', async () => {
  let aborted = false
  const hanging = (_url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
  })
  const started = Date.now()
  await assert.rejects(fetchWithTimeout('https://example.invalid', {}, 50, hanging), AiTimeoutError)
  assert.ok(aborted)
  assert.ok(Date.now() - started < 1000)
})

test('fetchWithTimeout passes answers and other errors through', async () => {
  const ok = await fetchWithTimeout('https://example.invalid', {}, 1000, async () => new Response('{}'))
  assert.equal(ok.status, 200)
  await assert.rejects(fetchWithTimeout('https://example.invalid', {}, 1000, async () => { throw new TypeError('offline') }), TypeError)
})

test('withTimeout resolves fast work and rejects slow work', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50), 7)
  await assert.rejects(withTimeout(never(), 30), /秒沒有回應/)
})

let server, c
before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  c = await server.ssrLoadModule('/src/notificationCapture.ts')
})
after(async () => { await server?.close() })

test('a stuck AI does not hold up the notifications behind it', async () => {
  const posted = Date.parse('2026-12-06T12:30:00+08:00')
  const items = [
    // No amount the rules can read: goes to the AI, which never answers.
    { id: 'a', packageName: 'com.jkos.app', title: '街口支付', text: '您已於「範例麵店」付款，金額九十五元', postedAt: posted },
    { id: 'b', packageName: 'com.jkos.app', title: '街口支付', text: '付款成功！您已於「範例咖啡」付款 $95', postedAt: posted },
  ]
  const staged = []
  const acked = []
  const app = {
    aiSettings: () => ({}),
    stageNotification: async (draft, seen, opts) => { staged.push({ draft, seen, opts }); return 'added' },
  }
  const queue = { pending: async () => ({ items }), ack: async ({ ids }) => { acked.push(...ids) } }
  const logged = []
  const log = async (appName, text) => { logged.push([appName, text]) }
  const started = Date.now()
  const added = await c.drainNotificationQueue(app, queue, async () => true, never, 50, log)
  assert.ok(Date.now() - started < 2000)
  assert.equal(added, 2)
  assert.deepEqual(acked, ['a', 'b'])
  assert.equal(staged[0].draft.amount, 0)
  assert.equal(staged[0].draft.note, '範例麵店')
  assert.equal(staged[1].draft.amount, 95)
  assert.match(logged[0][1], /秒沒回應，改用規則結果/)
  assert.match(logged[0][1], /請你補金額/)
  assert.equal(staged[0].seen.parsedBy, 'rule')
  assert.deepEqual(logged[1], ['街口支付', '規則讀到 $95 範例咖啡'])
})

function harness() {
  const staged = []
  const logged = []
  return {
    staged, logged,
    app: { aiSettings: () => ({}), stageNotification: async (draft, seen, opts) => { staged.push({ draft, seen, opts }); return 'added' } },
    queue: (items) => ({ pending: async () => ({ items }), ack: async () => {} }),
    log: async (appName, text) => { logged.push([appName, text]) },
  }
}
const vague = { id: 'v', packageName: 'com.jkos.app', title: '街口支付', text: '您已於「範例麵店」付款，金額九十五元', postedAt: Date.parse('2026-12-06T12:30:00+08:00') }

test('an AI answer is marked AI with the model on the record and in the log', async () => {
  const h = harness()
  const answer = async () => ({ transactions: [{ date: '', amount: 95, category: '餐飲', account: '', note: '範例麵店', type: '支出' }], modelUsed: 'google/gemma-3-27b-it:free' })
  await c.drainNotificationQueue(h.app, h.queue([vague]), async () => true, answer, 1000, h.log)
  assert.equal(h.staged[0].draft.amount, 95)
  assert.equal(h.staged[0].seen.parsedBy, 'ai')
  assert.equal(h.staged[0].seen.model, 'google/gemma-3-27b-it:free')
  assert.deepEqual(h.logged[0], ['街口支付', 'AI 讀到（gemma-3-27b-it） $95 範例麵店'])
})

test('models that time out or fail on the way are listed before the result', async () => {
  const h = harness()
  const trace = await server.ssrLoadModule('/src/ai/trace.ts')
  const failing = async () => {
    trace.aiStep('OpenRouter model-a 20 秒沒回應')
    trace.aiStep('OpenRouter model-b 錯誤 429')
    throw new Error('全部免費模型都失敗')
  }
  await c.drainNotificationQueue(h.app, h.queue([vague]), async () => true, failing, 1000, h.log)
  assert.equal(h.logged[0][1], 'OpenRouter model-a 20 秒沒回應；OpenRouter model-b 錯誤 429；AI 失敗（全部免費模型都失敗），改用規則結果 範例麵店，請你補金額')
})

test('review card line and sheet column say how each app was read', async () => {
  const d = await server.ssrLoadModule('/src/notificationDedupe.ts')
  const seen = (app, parsedBy, model) => ({ id: app, packageName: 'x', app, postedAt: 0, charge: '', merchant: '', fingerprint: '', parsedBy, model })
  assert.equal(d.notificationParseLine([seen('LINE Pay', 'rule')]), '解析：規則')
  assert.equal(d.notificationParseLine([seen('街口支付', 'ai', 'google/gemma-3-27b-it:free')]), '解析：AI（gemma-3-27b-it）')
  assert.equal(d.notificationParseLine([seen('玉山行動銀行', 'rule'), seen('LINE Pay', 'rule')]), '已合併 玉山行動銀行＋LINE Pay · 解析：玉山行動銀行 規則、LINE Pay 規則')
  assert.equal(d.notifiedByWithParser([seen('玉山行動銀行', 'rule'), seen('LINE Pay', 'ai', 'x/m:free')]), '玉山行動銀行（規則）、LINE Pay（AI：m）')
  // Records from before this change keep the plain app names.
  assert.equal(d.notifiedByWithParser([seen('LINE Pay'), seen('國泰世華 CUBE')]), 'LINE Pay、國泰世華 CUBE')
  assert.equal(d.notificationParseLine([seen('LINE Pay')]), '')
})
