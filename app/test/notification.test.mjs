import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// Fabricated notifications modelled on common Taiwan payment / bank push formats.
// Merchants, card digits and amounts are fake.
let server, n
const posted = Date.parse('2026-12-06T12:30:00+08:00')
const item = (packageName, title, text, postedAt = posted) => ({ id: 'fixture', packageName, title, text, postedAt })

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  n = await server.ssrLoadModule('/src/notification.ts')
})
after(async () => { await server?.close() })

function parse(packageName, title, text, postedAt) {
  const app = n.PRESET_NOTIFICATION_APPS.find(entry => entry.packageName === packageName)
  return n.parseNotification(item(packageName, title, text, postedAt), app)
}

test('LINE Pay labelled receipt', () => {
  const result = parse('jp.naver.line.android', 'LINE Pay', '付款完成\n商店名稱：範例茶舖 信義店\n付款金額：NT$120\n付款方式：LINE Pay Money')
  assert.deepEqual(result.draft, { date: '2026-12-06', amount: 120, category: '餐飲', account: '行動支付', note: '範例茶舖 信義店', type: '支出' })
  assert.equal(result.notice, undefined)
})

test('街口支付 quoted merchant with $ amount and reward line ignored', () => {
  const result = parse('com.jkos.app', '街口支付', '付款成功！您已於「範例咖啡 南京店」付款 $95，獲得街口幣回饋 1 元')
  assert.equal(result.draft.amount, 95)
  assert.equal(result.draft.note, '範例咖啡 南京店')
  assert.equal(result.draft.category, '餐飲')
  assert.equal(result.draft.account, '行動支付')
})

test('bank credit-card alert in prose with MM/DD date and 新臺幣…元', () => {
  const result = parse('com.cathaybk.mymobibank.android', '信用卡消費通知',
    '您的信用卡末四碼0000於12/05 21:14在範例超市刷卡消費新臺幣1,280元，若非本人消費請洽客服。')
  assert.deepEqual(result.draft, { date: '2026-12-05', amount: 1280, category: '其他', account: '信用卡', note: '範例超市', type: '支出' })
})

test('bank alert with labelled merchant after the amount, balance not used', () => {
  const result = parse('com.esunbank', '玉山銀行', '您的卡片末4碼0000，於2026/12/06 08:02消費NT$320，商店：UBER EATS。本期可用額度NT$48,000')
  assert.equal(result.draft.amount, 320)
  assert.equal(result.draft.note, 'UBER EATS')
  assert.equal(result.draft.category, '餐飲')
  assert.equal(result.draft.date, '2026-12-06')
})

test('全支付 payee phrasing', () => {
  const result = parse('com.pxpayplus.app', '全支付', '付款成功 已付款NT$60給範例福利中心，全點折抵0點')
  assert.equal(result.draft.amount, 60)
  assert.equal(result.draft.note, '範例福利中心')
})

test('Google Wallet puts the merchant in the title', () => {
  const result = parse('com.google.android.apps.walletnfcrel', '範例漢堡', 'NT$159.00，使用 Visa •••• 0000 付款')
  assert.equal(result.draft.amount, 159)
  assert.equal(result.draft.note, '範例漢堡')
  assert.equal(result.draft.account, '信用卡')
})

test('English wallet text', () => {
  const result = parse('com.samsung.android.spay', 'Samsung Wallet', 'You paid NT$250 at Example Books with card ending 0000')
  assert.equal(result.draft.amount, 250)
  assert.equal(result.draft.note, 'Example Books')
})

test('refunds become income in 退款', () => {
  const result = parse('tw.com.taishinbank.richart', '退款通知', '您於範例購物網的交易已退款 NT$499，將於下期帳單扣抵。')
  assert.equal(result.draft.type, '收入')
  assert.equal(result.draft.category, '退款')
  assert.equal(result.draft.amount, 499)
  assert.equal(result.draft.note, '範例購物網')
})

test('incoming transfer is income', () => {
  const result = parse('com.linebank.tw', 'LINE Bank', '您的帳戶有一筆轉入 NT$5,000，帳戶餘額 NT$25,000')
  assert.equal(result.draft.type, '收入')
  assert.equal(result.draft.amount, 5000)
  assert.equal(result.draft.account, '轉帳')
})

test('foreign-currency purchases ask for TWD instead of guessing', () => {
  const result = parse('com.chinatrust.mobilebank', '刷卡通知', '您的信用卡於12/04在EXAMPLE STORE刷卡消費USD 12.99')
  assert.equal(result.draft.amount, 0)
  assert.equal(result.draft.note, 'EXAMPLE STORE')
  assert.match(result.notice, /外幣消費 USD 12\.99/)
})

test('missing merchant keeps the notification text in the review notice only', () => {
  const result = parse('com.fubon.aibank', 'Fubon+', '信用卡消費 NT$88')
  assert.equal(result.draft.amount, 88)
  assert.equal(result.draft.note, '')
  assert.match(result.notice, /沒有讀到商家/)
  assert.match(result.notice, /通知內容：Fubon\+｜信用卡消費 NT\$88/)
})

test('OTP, declined, cancelled, promotions and redacted notifications are dropped', () => {
  assert.equal(parse('com.esunbank', '玉山銀行', '您的交易驗證碼為 000000，消費金額 NT$1,000，請勿告訴他人'), null)
  assert.equal(parse('com.esunbank', '玉山銀行', 'OTP 000000 for NT$500 purchase'), null)
  assert.equal(parse('com.cathaybk.mymobibank.android', '刷卡失敗', '您於範例商店的刷卡交易 NT$300 未核准'), null)
  assert.equal(parse('com.jkos.app', '街口支付', '您於範例咖啡的付款 $95 已取消'), null)
  assert.equal(parse('com.jkos.app', '街口支付', '週末限定！指定店家最高回饋 10%'), null)
  assert.equal(parse('com.jkos.app', '街口支付', ''), null)
  assert.equal(parse('com.jkos.app', '', '   '), null)
})

test('a December purchase notified in January keeps last year', () => {
  const january = Date.parse('2027-01-01T00:20:00+08:00')
  assert.equal(n.notificationDate('於12/31 23:58消費', january), '2026-12-31')
  assert.equal(n.notificationDate('於115/12/30消費', january), '2026-12-30')
  assert.equal(n.notificationDate('沒有日期', january), '2027-01-01')
})

test('posting date uses Asia/Taipei, not UTC', () => {
  const lateNight = Date.parse('2026-12-06T23:50:00+08:00')
  assert.equal(n.notificationDate('', lateNight), '2026-12-06')
  assert.equal(n.notificationTime(lateNight), '2026-12-06 23:50')
})

test('allowlist rejects chat, SMS, mail and malformed package names', () => {
  assert.equal(n.packageAllowed('com.example.bank'), true)
  for (const blocked of ['com.google.android.apps.messaging', 'com.samsung.android.messaging', 'com.whatsapp', 'com.google.android.gm', 'com.richardhan.jizhang', 'not a package', 'bank']) {
    assert.equal(n.packageAllowed(blocked), false, blocked)
  }
  // Presets never include blocked apps and are unique.
  const ids = n.PRESET_NOTIFICATION_APPS.map(entry => entry.packageName)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.every(id => n.packageAllowed(id)))
})

test('cross-channel duplicate key ignores merchant spelling', () => {
  const push = parse('jp.naver.line.android', 'LINE Pay', '付款完成\n商店名稱：7-ELEVEN 範例門市\n付款金額：NT$85').draft
  const invoice = { date: '2026-12-06', amount: 85, type: '支出', note: '統一超商股份有限公司範例門市', category: '餐飲', account: '' }
  assert.equal(n.sameChargeKey(push), n.sameChargeKey(invoice))
  assert.notEqual(n.sameChargeKey(push), n.sameChargeKey({ ...invoice, amount: 86 }))
  assert.equal(n.sameChargeKey({ ...invoice, amount: 0 }), '')
})
