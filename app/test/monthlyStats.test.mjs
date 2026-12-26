import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// 月報 statistics. All merchants and amounts are fake.
let server, s

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  s = await server.ssrLoadModule('/src/monthlyStats.ts')
})
after(async () => { await server?.close() })

let serial = 0
function tx(date, amount, note, category = '其他', type = '支出') {
  return { id: 't' + (++serial), date, amount, category, account: '', note, type, createdAt: '' }
}

test('month keys roll over the year', () => {
  assert.equal(s.shiftMonthKey('2026-01', -1), '2025-12')
  assert.equal(s.shiftMonthKey('2026-12', 1), '2027-01')
  assert.equal(s.shiftMonthKey('2026-03', -5), '2025-10')
})

test('totals leave out amounts that are not filled in and flag foreign notes', () => {
  const totals = s.monthTotals([
    tx('2026-12-01', 120, '範例午餐', '餐飲'),
    tx('2026-12-02', 0, '範例日本藥妝 JPY 3,200', '購物'),
    tx('2026-12-03', Number.NaN, '範例壞資料'),
    tx('2026-12-04', 820, '範例拉麵 ¥3,800 已換算', '餐飲'),
    tx('2026-12-05', 3000, '範例收入', '薪水', '收入'),
    tx('2026-11-30', 999, '上個月'),
  ], '2026-12')
  assert.equal(totals.expense, 940)
  assert.equal(totals.income, 3000)
  assert.deepEqual(totals.uncounted.map((t) => t.note), ['範例日本藥妝 JPY 3,200', '範例壞資料'])
  assert.deepEqual(totals.foreignNoted.map((t) => t.note), ['範例拉麵 ¥3,800 已換算'])
})

test('categories compare with last month, including ones only seen last month', () => {
  const rows = s.compareCategories([
    tx('2026-12-01', 300, 'a', '餐飲'),
    tx('2026-12-09', 200, 'b', '餐飲'),
    tx('2026-12-10', 100, 'c', '交通'),
    tx('2026-11-03', 400, 'd', '餐飲'),
    tx('2026-11-04', 250, 'e', '娛樂'),
    tx('2026-11-05', 0, 'foreign, not converted', '娛樂'),
    tx('2026-10-05', 9999, 'two months ago', '餐飲'),
    tx('2026-12-02', 5000, 'income', '薪水', '收入'),
  ], '2026-12')
  assert.deepEqual(rows.map(({ category, amount, previous }) => [category, amount, previous]), [
    ['餐飲', 500, 400],
    ['交通', 100, 0],
    ['娛樂', 0, 250],
  ])
  assert.equal(rows[0].delta, 100)
  assert.equal(rows[0].ratio, 0.25)
  assert.equal(rows[1].ratio, null)
  assert.equal(rows[2].ratio, -1)
})

test('merchant keys ignore billing periods and punctuation', () => {
  assert.equal(s.merchantKey('Netflix 12月'), s.merchantKey('NETFLIX（2026/11）'))
  assert.equal(s.merchantKey('範例電信 月費 11月份'), s.merchantKey('範例電信'))
  assert.equal(s.merchantKey('12/05'), '')
})

test('finds a monthly charge with a similar amount on a similar day', () => {
  const txs = [
    tx('2026-10-05', 390, 'Netflix 10月', '娛樂'),
    tx('2026-11-05', 390, 'Netflix 11月', '娛樂'),
    tx('2026-12-06', 390, 'Netflix 12月', '娛樂'),
    tx('2026-11-20', 1180, '範例電費', '居家'),
    tx('2026-12-21', 1320, '範例電費', '居家'),
  ]
  const found = s.findRecurring(txs, '2026-12')
  assert.deepEqual(found.map((r) => [r.label, r.amount, r.day, r.streak, r.thisMonth?.date ?? null]), [
    ['Netflix 12月', 390, 5, 3, '2026-12-06'],
    ['範例電費', 1250, 21, 2, '2026-12-21'],
  ])
})

test('a charge not yet seen this month stays listed with no charge', () => {
  const found = s.findRecurring([
    tx('2026-10-28', 599, '範例健身房', '運動'),
    tx('2026-11-28', 599, '範例健身房', '運動'),
  ], '2026-12')
  assert.equal(found.length, 1)
  assert.equal(found[0].thisMonth, null)
  assert.equal(found[0].streak, 2)
})

test('frequent shops, one-off months, far-apart amounts and broken streaks are not fixed charges', () => {
  const txs = [
    // Same café three times a month.
    tx('2026-11-02', 80, '範例咖啡'), tx('2026-11-09', 80, '範例咖啡'), tx('2026-11-16', 80, '範例咖啡'),
    tx('2026-12-02', 80, '範例咖啡'), tx('2026-12-09', 80, '範例咖啡'),
    // Very different amounts.
    tx('2026-11-10', 300, '範例百貨'), tx('2026-12-10', 2400, '範例百貨'),
    // Two months, but three weeks apart in the month.
    tx('2026-11-01', 150, '範例洗衣'), tx('2026-12-24', 150, '範例洗衣'),
    // Last seen two months ago.
    tx('2026-08-03', 199, '範例雲端空間'), tx('2026-09-03', 199, '範例雲端空間'), tx('2026-10-03', 199, '範例雲端空間'),
    // Amount not filled in (foreign, not converted) does not count.
    tx('2026-11-15', 0, '範例海外訂閱 USD 9.99'), tx('2026-12-15', 0, '範例海外訂閱 USD 9.99'),
    // Income is never a fixed charge.
    tx('2026-11-05', 50000, '範例薪水', '薪水', '收入'), tx('2026-12-05', 50000, '範例薪水', '薪水', '收入'),
  ]
  assert.deepEqual(s.findRecurring(txs, '2026-12'), [])
})

test('amounts are compared in TWD with a floor for small charges', () => {
  assert.equal(s.similarAmount(150, 120), true)
  assert.equal(s.similarAmount(160, 120), false)
  assert.equal(s.similarAmount(1140, 1000), true)
  assert.equal(s.similarAmount(1200, 1000), false)
})
