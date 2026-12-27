import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// 分享截圖自動記帳. All shops, amounts and card digits are fake.
let server, s
const sharedAt = Date.parse('2026-12-27T12:40:00+08:00')

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  s = await server.ssrLoadModule('/src/screenshot.ts')
})
after(async () => { await server?.close() })

const draft = (over = {}) => ({ date: '2026-12-27', amount: 180, category: '其他', account: '', note: '', type: '支出', ...over })
const push = (id, over = {}, extra = {}) => ({
  id, book: 'b', source: 'notification', drafts: [draft(over)],
  notifications: [{ id: 'n-' + id, app: '範例銀行', packageName: 'com.example.bank', postedAt: sharedAt, charge: 'TWD 180 支出', fingerprint: 'x' }],
  ...extra,
})

test('status bar clock and battery are not read as the amount', () => {
  const read = s.screenshotDraft('12:30 ⊙ 85%\n付款成功\n範例咖啡\n付款金額 NT$180\n帳戶餘額 NT$5,000\nLINE Pay 點數 12 點', sharedAt)
  assert.equal(read.draft.amount, 180)
  assert.equal(read.draft.account, '行動支付')
  assert.equal(read.draft.date, '2026-12-27')
  assert.match(read.notice, /沒有日期/)
})

test('a dated payment screen keeps its own date, merchant and card', () => {
  const read = s.screenshotDraft('09:15\n交易成功\n商店名稱：範例書店\n交易日期 2026/12/25\n消費金額 $1,250\n信用卡 末四碼 1234', sharedAt)
  assert.equal(read.draft.date, '2026-12-25')
  assert.equal(read.draft.amount, 1250)
  assert.equal(read.draft.note, '範例書店')
  assert.equal(read.draft.account, '信用卡')
})

test('foreign currency screenshots leave the amount blank', () => {
  const yen = s.screenshotDraft('ご注文確定\n合計 ¥1,200', sharedAt)
  assert.equal(yen.draft.amount, 0)
  assert.match(yen.notice, /外幣消費 JPY 1,200/)
  const usd = s.screenshotDraft('Order confirmed\nTotal $25.00', sharedAt)
  assert.equal(usd.draft.amount, 0)
})

test('AI drafts without a date get the share date and a guessed category', () => {
  const [read] = s.completeScreenshotDrafts([draft({ date: '', note: '全家便利商店' })], sharedAt)
  assert.equal(read.draft.date, '2026-12-27')
  assert.equal(read.draft.category, '餐飲')
  assert.match(read.notice, /沒有日期/)
  const [dated] = s.completeScreenshotDrafts([draft({ date: '2026-12-20', note: '範例店' })], sharedAt)
  assert.equal(dated.draft.date, '2026-12-20')
  assert.equal(dated.notice, undefined)
})

test('a screenshot of a charge already captured from a push merges into that record', () => {
  const plan = s.planScreenshot(draft({ note: '範例咖啡 信義店', category: '餐飲' }), [push('p1', { note: '' , account: '信用卡' })])
  assert.equal(plan.action, 'merge')
  assert.equal(plan.batchId, 'p1')
  assert.equal(plan.draft.note, '範例咖啡 信義店')
  assert.equal(plan.draft.account, '信用卡')
  assert.equal(plan.draft.category, '餐飲')
})

test('uncertain matches become their own record with a notice', () => {
  const two = s.planScreenshot(draft(), [push('p1'), push('p2')])
  assert.equal(two.action, 'new')
  assert.match(two.notice, /2 筆同一天同金額的推播/)
  const conflict = s.planScreenshot(draft({ note: '晨光書店' }), [push('p1', { note: '山水拉麵' })])
  assert.equal(conflict.action, 'new')
  assert.match(conflict.notice, /商家名稱不同/)
  const otherDay = s.planScreenshot(draft({ date: '2026-12-26' }), [push('p1')])
  assert.deepEqual(otherDay, { action: 'new' })
  const submitted = s.planScreenshot(draft(), [push('p1', {}, { submitted: true })])
  assert.deepEqual(submitted, { action: 'new' })
})

test('a booked row or another pending record with the same charge adds a notice', () => {
  const booked = s.planScreenshot(draft(), [], [{ id: 'x-1', ...draft({ note: '範例咖啡' }), createdAt: '' }])
  assert.equal(booked.action, 'new')
  assert.match(booked.notice, /明細已有 2026-12-27 同金額的記錄（範例咖啡）/)
  const photo = s.planScreenshot(draft(), [{ id: 'q', book: 'b', source: 'photo', drafts: [draft({ note: '範例咖啡' })] }])
  assert.match(photo.notice, /待確認清單已有同一天同金額的記錄（範例咖啡）/)
})

test('no TWD amount: nothing to compare, nothing merged', () => {
  assert.deepEqual(s.planScreenshot(draft({ amount: 0 }), [push('p1')]), { action: 'new' })
})
