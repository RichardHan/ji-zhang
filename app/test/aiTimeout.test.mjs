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
  const started = Date.now()
  const added = await c.drainNotificationQueue(app, queue, async () => true, never, 50)
  assert.ok(Date.now() - started < 2000)
  assert.equal(added, 2)
  assert.deepEqual(acked, ['a', 'b'])
  assert.equal(staged[0].draft.amount, 0)
  assert.equal(staged[0].draft.note, '範例麵店')
  assert.equal(staged[1].draft.amount, 95)
})
