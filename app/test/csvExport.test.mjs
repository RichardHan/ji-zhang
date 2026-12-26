import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// Fabricated records. Shops and amounts are fake.
let server, c

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  c = await server.ssrLoadModule('/src/csvExport.ts')
})
after(async () => { await server?.close() })

const tx = (over = {}) => ({
  id: 'abc123-1', date: '2026-12-20', amount: 340, category: '餐飲', account: '現金',
  note: '範例便利商店', type: '支出', createdAt: '2026-12-20T04:00:00.000Z', ...over,
})

test('batch id strips the row suffix', () => {
  assert.equal(c.batchIdOf('abc123-1'), 'abc123')
  assert.equal(c.batchIdOf('abc123-12'), 'abc123')
  assert.equal(c.batchIdOf('abc123'), 'abc123')
})

test('CSV has BOM, Chinese header, CRLF and one line per record', () => {
  const csv = c.transactionsCsv([tx(), tx({ id: 'def-1', amount: 1200, type: '收入', note: '薪資' })])
  assert.ok(csv.startsWith('\uFEFF日期,時間,類型,金額（TWD）'))
  const lines = csv.slice(1).split('\r\n')
  assert.equal(lines.length, 4) // header + 2 rows + trailing empty
  assert.equal(lines[3], '')
  assert.equal(lines[1], '2026-12-20,,支出,340,餐飲,現金,範例便利商店,,,,,2026-12-20T04:00:00.000Z,abc123-1')
  assert.ok(lines[2].includes(',收入,1200,'))
})

test('quotes commas, quotes and newlines', () => {
  const csv = c.transactionsCsv([tx({ note: '早餐, "大"杯\n加蛋' })])
  assert.ok(csv.includes('"早餐, ""大""杯\n加蛋"'))
})

test('cells that look like formulas stay text', () => {
  const csv = c.transactionsCsv([tx({ note: '=HYPERLINK("x")', account: '+886', category: '@a' })])
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`))
  assert.ok(csv.includes(",'+886,"))
  assert.ok(csv.includes(",'@a,"))
})

test('source, time, invoice, notified apps and photo flag', () => {
  const csv = c.transactionsCsv(
    [tx({ source: 'photo', time: '12:30', invoiceNumber: 'AB12345678', notifiedBy: '街口支付、LINE Pay' })],
    (id) => id === 'abc123',
  )
  assert.ok(csv.includes('2026-12-20,12:30,支出,340,餐飲,現金,範例便利商店,收據照片,AB12345678,街口支付、LINE Pay,有（存在手機）,'))
})

test('file name uses the given Taipei date', () => {
  assert.equal(c.csvFileName('2026-12-20'), '拾帳-2026-12-20.csv')
  assert.equal(c.csvFileName('2026-12-20', true), '拾帳-2026-12-20-搜尋結果.csv')
})
