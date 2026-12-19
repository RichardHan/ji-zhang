import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// Fabricated receipts. Shops and amounts are fake.
let server, r

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  r = await server.ssrLoadModule('/src/receipt.ts')
})
after(async () => { await server?.close() })

test('Taiwan receipt with $ keeps its TWD amount', () => {
  const draft = r.receiptDraft('全家便利商店\n2026-12-13 12:00\n茶葉蛋 $20\n合計 $340')
  assert.equal(draft.amount, 340)
  assert.equal(draft.date, '2026-12-13')
  assert.equal(draft.note, '全家便利商店')
})

test('Taiwan receipt with NT$ and no Chinese keeps its amount', () => {
  assert.equal(r.receiptDraft('SAMPLE SHOP\nTOTAL NT$340').amount, 340)
})

test('Japanese receipt with only 円 leaves the amount blank', () => {
  const draft = r.receiptDraft('サンプル商店\n2026年12月13日\nおにぎり 150円\n合計 1,280円')
  assert.equal(draft.amount, 0)
  assert.equal(draft.date, '2026-12-13')
})

test('Japanese receipt with ¥ leaves the amount blank', () => {
  assert.equal(r.receiptDraft('サンプル商店\n合計 ¥1,280').amount, 0)
})

test('US receipt with only $ leaves the amount blank', () => {
  assert.equal(r.receiptDraft('SAMPLE DINER\n12/13/2026\nBURGER $12.00\nTAX $3.00\nTOTAL $15.00').amount, 0)
})

test('currency check reads full-width signs', () => {
  assert.equal(r.foreignCurrency('合計 １２８０円'), true)
  assert.equal(r.foreignCurrency('SHOP\nTOTAL ＄15'), true)
  assert.equal(r.foreignCurrency('小吃店\n合計 ＄80'), false)
})
