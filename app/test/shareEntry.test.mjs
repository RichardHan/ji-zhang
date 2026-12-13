import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server, share, quick

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  share = await server.ssrLoadModule('/src/shareEntry.ts')
  quick = await server.ssrLoadModule('/src/quickEntry.ts')
})

after(async () => { await server?.close() })

test('free-form text goes to the share screen for AI parsing', () => {
  for (const text of ['午餐 180', '午餐 180 信用卡', '昨天晚餐 350 搭車 180',
    '訂單已成立\n商品：藍牙耳機\n訂單金額 NT$ 1,290\nhttps://example.com/order/123']) {
    assert.equal(share.classifySharedText({ text }), 'share', text)
  }
})

test('receipts and invoice numbers keep going to the invoice import', () => {
  assert.equal(share.classifySharedText({ text: '商家：範例茶舖\n2026/11/28\n合計 120' }), 'invoice')
  assert.equal(share.classifySharedText({ text: '電子發票\nAB-11223344\n2026/11/28' }), 'invoice')
  assert.equal(share.classifySharedText({ text: 'AB11223344 AB55667788' }), 'invoice')
  assert.equal(share.classifySharedText({ text: '太長了', error: '分享文字過長，請一次匯入一張發票。' }), 'invoice')
})

test('mail-like text and .eml shares keep going to the mail import', () => {
  assert.equal(share.classifySharedText({ mail: true, eml: 'AAAA' }), 'mail')
  assert.equal(share.classifySharedText({ text: '信用卡消費通知\n特店名稱：範例茶舖\n交易金額：NT$ 120' }), 'mail')
  assert.equal(share.classifySharedText({ text: '你好', subject: '您的訂單' }), 'mail')
  assert.equal(share.classifySharedText({ text: 'Subject: Receipt\n\nTotal 120' }), 'mail')
})

test('a bank SMS with a card purchase is read as a card notification, not lost', () => {
  assert.equal(share.classifySharedText({ text: '您於 2026/11/28 在範例茶舖刷卡 NT$ 120' }), 'mail')
})

test('stageEach keeps going after an unreadable or failing image', async () => {
  const seen = []
  const outcome = await share.stageEach(
    [{ id: 'a' }, { id: 'b', error: '壞圖' }, { id: 'c' }, { id: 'd' }],
    async (item) => {
      if (item.id === 'c') throw new Error('解析失敗')
      seen.push(item.id)
    },
    item => item.error,
  )
  assert.deepEqual(seen, ['a', 'd'])
  assert.equal(outcome.staged, 2)
  assert.deepEqual(outcome.failed, [{ index: 1, message: '壞圖' }, { index: 2, message: '解析失敗' }])
})

test('stageEach stages in order, one at a time', async () => {
  let running = 0
  let peak = 0
  const order = []
  await share.stageEach([1, 2, 3], async (n) => {
    peak = Math.max(peak, ++running)
    await new Promise(resolve => setTimeout(resolve, 5))
    order.push(n)
    running--
  })
  assert.equal(peak, 1)
  assert.deepEqual(order, [1, 2, 3])
})

test('after setup a pending share opens the share screen, ahead of a widget action', () => {
  quick.pendingQuick.value = undefined
  quick.requestQuick('photo')
  assert.deepEqual(quick.routeAfterSetup('share'), { name: 'share' })
  quick.pendingQuick.value = undefined
})
