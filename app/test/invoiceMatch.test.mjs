import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// Fabricated 消費發票彙整 rows and charges. Shops, invoice numbers and amounts are fake.
let server, s, m, p

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  s = await server.ssrLoadModule('/src/invoiceSummary.ts')
  m = await server.ssrLoadModule('/src/invoiceMatch.ts')
  p = await server.ssrLoadModule('/src/invoiceSummaryImport.ts')
})
after(async () => { await server?.close() })

const SUMMARY = [
  '表頭=M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態|',
  '明細=D|發票號碼|小計|品項名稱|',
  'M|手機條碼|/ABC1234|20261218|12345678|統一超商股份有限公司範例門市|AB12345678|65|已確認|',
  'D|AB12345678|20|茶葉蛋|',
  'D|AB12345678|45|鮮奶|',
  'M|手機條碼|/ABC1234|2026/12/18|87654321|範例咖啡股份有限公司|CD00000001|120|已確認|',
  'M|手機條碼|/ABC1234|115/12/17|11111111|範例書店|EF00000002|300|作廢|',
  'M|手機條碼|/ABC1234|20261218|22222222|範例麵包坊|GH00000003|abc|已確認|',
].join('\r\n')

const charge = (over) => ({ ref: 'r1', where: 'booked', source: 'notification', date: '2026-12-18', amount: 65, type: '支出', note: '7-ELEVEN', ...over })
const invoice = (over) => ({ number: 'AB12345678', date: '2026-12-18', sellerId: '12345678', seller: '統一超商股份有限公司範例門市', amount: 65, status: '已確認', items: [], ...over })

test('parses header and detail rows, skipping unreadable ones', () => {
  assert.equal(s.isInvoiceSummary(SUMMARY), true)
  assert.equal(s.isInvoiceSummary('一般郵件\n總金額 65'), false)
  const { invoices, skipped } = s.parseInvoiceSummary(SUMMARY)
  assert.deepEqual(invoices.map(i => [i.number, i.date, i.amount]), [
    ['AB12345678', '2026-12-18', 65], ['CD00000001', '2026-12-18', 120], ['EF00000002', '2026-12-17', 300],
  ])
  assert.deepEqual(invoices[0].items, [{ name: '茶葉蛋', amount: 20 }, { name: '鮮奶', amount: 45 }])
  assert.equal(skipped.length, 1)
  assert.equal(s.itemSummary(invoices[0].items), '茶葉蛋 20、鮮奶 45')
})

test('date formats', () => {
  assert.equal(s.summaryDate('20261218'), '2026-12-18')
  assert.equal(s.summaryDate('1151218'), '2026-12-18')
  assert.equal(s.summaryDate('115/12/18'), '2026-12-18')
  assert.equal(s.summaryDate('2026-02-30'), '')
})

test('merchant fit uses aliases and shared names', () => {
  assert.equal(m.merchantFit('統一超商股份有限公司範例門市', '7-ELEVEN'), 'yes')
  assert.equal(m.merchantFit('範例咖啡股份有限公司', '範例咖啡 信義店'), 'yes')
  assert.equal(m.merchantFit('範例咖啡股份有限公司', '全聯福利中心'), 'no')
  assert.equal(m.merchantFit('範例咖啡股份有限公司', 'LINE Pay'), 'unknown')
  assert.equal(m.merchantFit('範例咖啡股份有限公司', ''), 'unknown')
})

test('one fitting charge links; a late invoice one day off still links', () => {
  assert.equal(m.matchInvoice(invoice(), [charge()]).outcome, 'link')
  assert.equal(m.matchInvoice(invoice(), [charge({ date: '2026-12-17' })]).outcome, 'link')
  assert.equal(m.matchInvoice(invoice(), [charge({ date: '2026-12-15' })]).outcome, 'new')
})

test('different amount, income, other source or a different shop is not the same charge', () => {
  assert.equal(m.matchInvoice(invoice(), [charge({ amount: 66 })]).outcome, 'new')
  assert.equal(m.matchInvoice(invoice(), [charge({ type: '收入' })]).outcome, 'new')
  assert.equal(m.matchInvoice(invoice(), [charge({ source: 'manual' })]).outcome, 'new')
  assert.equal(m.matchInvoice(invoice(), [charge({ source: '' })]).outcome, 'new')
  assert.equal(m.matchInvoice(invoice(), [charge({ note: '範例書店' })]).outcome, 'new')
})

test('same amount, same shop, same day twice goes to the user', () => {
  const result = m.matchInvoice(invoice(), [charge(), charge({ ref: 'r2' })])
  assert.equal(result.outcome, 'ambiguous')
  assert.equal(result.targets.length, 2)
})

test('a known time picks the nearest charge within 15 minutes', () => {
  const two = [charge({ time: '08:01' }), charge({ ref: 'r2', time: '19:40' })]
  const near = m.matchInvoice(invoice({ time: '19:45' }), two)
  assert.equal(near.outcome, 'link')
  assert.equal(near.target.ref, 'r2')
  assert.equal(m.matchInvoice(invoice({ time: '12:00' }), two).outcome, 'ambiguous')
})

test('an unknown merchant name never links on its own', () => {
  assert.equal(m.matchInvoice(invoice(), [charge({ note: 'LINE Pay' })]).outcome, 'ambiguous')
})

test('voided and already linked invoices are skipped', () => {
  assert.equal(m.matchInvoice(invoice({ status: '作廢' }), [charge()]).outcome, 'skip')
  assert.equal(m.matchInvoice(invoice(), [charge({ invoiceNumber: 'AB12345678' })]).outcome, 'skip')
})

test('two invoices claiming one charge both go to the user', () => {
  const results = m.matchInvoices([invoice(), invoice({ number: 'AB12345679' })], [charge()])
  assert.deepEqual(results.map(r => r.result.outcome), ['ambiguous', 'ambiguous'])
})

test('import plan: attach to pending, link booked, new and skip', () => {
  const transactions = [{ id: 'tx1', date: '2026-12-18', amount: 120, category: '餐飲', account: '信用卡', note: '範例咖啡', type: '支出', createdAt: '', source: 'mail-card', time: '09:10' }]
  const batches = [{ id: 'b1', book: 'x', source: 'notification', time: '18:02', drafts: [{ date: '2026-12-18', amount: 65, category: '餐飲', account: '行動支付', note: '7-ELEVEN', type: '支出' }] }]
  const candidates = p.chargeCandidates(transactions, batches)
  assert.equal(candidates.length, 2)
  const { invoices } = s.parseInvoiceSummary(SUMMARY)
  const plan = p.importPlan(m.matchInvoices(invoices, candidates))
  assert.deepEqual(plan.map(a => a.kind), ['attach', 'stage', 'skip'])
  assert.equal(plan[0].batchId, 'b1')
  assert.deepEqual(plan[1].linkTo, { transactionId: 'tx1', date: '2026-12-18', amount: 120, note: '範例咖啡' })
  assert.equal(plan[1].draft.note, '範例咖啡股份有限公司')
  assert.match(plan[0].detail, /茶葉蛋 20/)
})
