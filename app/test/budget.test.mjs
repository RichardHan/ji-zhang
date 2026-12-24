import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// Monthly budgets and when to remind. All amounts and notes are fake.
let server, b

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  b = await server.ssrLoadModule('/src/budget.ts')
})
after(async () => { await server?.close() })

const tx = (date, amount, category, type = '支出') => ({ date, amount, category, type })
const ledger = [
  tx('2026-12-01', 1200, '餐飲'),
  tx('2026-12-10', 2900, '餐飲'),
  tx('2026-12-11', 0, '餐飲'), // foreign currency not converted yet
  tx('2026-12-12', 500, '交通'),
  tx('2026-12-13', 300, ''), // blank category counts as 其他
  tx('2026-11-30', 9999, '餐飲'), // last month
  tx('2026-12-14', 50000, '薪水', '收入'),
]

test('normalize drops bad limits and clamps the threshold', () => {
  const s = b.normalizeBudgetSettings({ limits: { 餐飲: '5000', 交通: 0, 購物: -3, '': 100, 娛樂: 'abc', 日常: 1234.6 }, warnPercent: 120 })
  assert.deepEqual(s, { limits: { 餐飲: 5000, 日常: 1235 }, warnPercent: 95 })
  assert.deepEqual(b.normalizeBudgetSettings(null), { limits: {}, warnPercent: 80 })
  assert.equal(b.normalizeBudgetSettings({ warnPercent: 10 }).warnPercent, 50)
})

test('lines count this month expenses only, skip blank amounts, total first', () => {
  const lines = b.budgetLines(ledger, '2026-12', { limits: { 餐飲: 5000, 交通: 2000, 其他: 200, [b.TOTAL_BUDGET]: 10000 }, warnPercent: 80 })
  assert.deepEqual(lines.map((l) => [l.label, l.spent, l.level]), [
    ['總支出', 4900, 'ok'],
    ['其他', 300, 'over'],
    ['餐飲', 4100, 'near'],
    ['交通', 500, 'ok'],
  ])
  assert.equal(lines[1].remaining, -100)
})

test('exactly at the limit is near, not over', () => {
  const [line] = b.budgetLines([tx('2026-12-01', 1000, '餐飲')], '2026-12', { limits: { 餐飲: 1000 }, warnPercent: 80 })
  assert.equal(line.level, 'near')
})

test('each crossing alerts once a month', () => {
  const settings = { limits: { 餐飲: 5000 }, warnPercent: 80 }
  const near = b.budgetLines(ledger, '2026-12', settings)
  const first = b.newAlerts('2026-12', near, new Set())
  assert.equal(first.length, 1)
  assert.equal(first[0].id, '2026-12|餐飲|near')
  assert.equal(first[0].title, '餐飲快到本月預算')
  assert.match(first[0].body, /NT\$4,100.*82%.*還剩 NT\$900/)
  assert.deepEqual(b.newAlerts('2026-12', near, new Set([first[0].id])), [])

  const over = b.budgetLines([...ledger, tx('2026-12-20', 1000, '餐飲')], '2026-12', settings)
  const second = b.newAlerts('2026-12', over, new Set([first[0].id]))
  assert.deepEqual(second.map((a) => a.id), ['2026-12|餐飲|over'])
  assert.equal(second[0].title, '餐飲本月已超支')
  assert.match(second[0].body, /超出 NT\$100/)

  // A deletion that drops back near the limit stays quiet after 超支 was sent.
  assert.deepEqual(b.newAlerts('2026-12', near, new Set(['2026-12|餐飲|over'])), [])
})

test('jumping straight past the limit sends only 超支; a new month starts over', () => {
  const lines = b.budgetLines([tx('2026-12-02', 800, '交通')], '2026-12', { limits: { 交通: 500 }, warnPercent: 80 })
  assert.deepEqual(b.newAlerts('2026-12', lines, new Set()).map((a) => a.level), ['over'])
  const jan = b.budgetLines([tx('2027-01-02', 450, '交通')], '2027-01', { limits: { 交通: 500 }, warnPercent: 80 })
  assert.deepEqual(b.newAlerts('2027-01', jan, new Set(['2026-12|交通|over'])).map((a) => a.id), ['2027-01|交通|near'])
})

test('levelIds marks what is already visible; pruneSent keeps this month', () => {
  const lines = b.budgetLines(ledger, '2026-12', { limits: { 餐飲: 5000, 其他: 200, 交通: 2000 }, warnPercent: 80 })
  assert.deepEqual(b.levelIds('2026-12', lines).sort(), ['2026-12|其他|near', '2026-12|其他|over', '2026-12|餐飲|near'])
  assert.deepEqual(b.pruneSent('2026-12', ['2026-11|餐飲|near', '2026-12|餐飲|near', '2026-12|餐飲|near']), ['2026-12|餐飲|near'])
  assert.equal(b.hasBudgets({ limits: {}, warnPercent: 80 }), false)
})
