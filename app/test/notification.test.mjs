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

test('new wallet presets: 一卡通 iPASS MONEY, 全盈+PAY, Pi 拍錢包', () => {
  const ipass = parse('com.ipass.ipassmoney', '一卡通 iPASS MONEY', '付款成功\n店家：範例豆花\n付款金額：NT$45')
  assert.deepEqual(ipass.draft, { date: '2026-12-06', amount: 45, category: '其他', account: '行動支付', note: '範例豆花', type: '支出' })
  const plus = parse('tw.com.pluspay.oneapp', '全盈+PAY', '您於範例藥局消費 NT$320，感謝使用全盈+PAY')
  assert.equal(plus.draft.amount, 320)
  assert.equal(plus.draft.note, '範例藥局')
  assert.equal(plus.draft.account, '行動支付')
  const pi = parse('tw.com.pchome.android.pi', 'Pi 拍錢包', '付款成功 商店名稱：範例書店 交易金額：$199')
  assert.equal(pi.draft.amount, 199)
  assert.equal(pi.draft.note, '範例書店')
})

test('Google Wallet abroad: currency symbols are foreign, never TWD', () => {
  const cases = [
    ['¥1,200，使用 Visa •••• 0000 付款', 'JPY 1,200'],
    ['JP¥1,200，使用 Visa •••• 0000 付款', 'JPY 1,200'],
    ['HK$88.00，使用 Visa •••• 0000 付款', 'HKD 88.00'],
    ['€12.50，使用 Visa •••• 0000 付款', 'EUR 12.50'],
    ['£5.20，使用 Visa •••• 0000 付款', 'GBP 5.20'],
    ['₩15,000，使用 Visa •••• 0000 付款', 'KRW 15,000'],
    ['S$9.90，使用 Visa •••• 0000 付款', 'SGD 9.90'],
    ['฿250，使用 Visa •••• 0000 付款', 'THB 250'],
  ]
  for (const [text, foreign] of cases) {
    const result = parse('com.google.android.apps.walletnfcrel', '範例拉麵', text)
    assert.ok(result, text)
    assert.equal(result.draft.amount, 0, text)
    assert.equal(result.foreign, foreign, text)
    assert.equal(result.draft.note, '範例拉麵', text)
    assert.match(result.notice, new RegExp('外幣消費 ' + foreign.replace('.', '\\.')), text)
  }
})

test('foreign amounts written after the number or as a $ variant', () => {
  assert.equal(parse('com.cathaybk.mymobibank.android', '刷卡通知', '您的信用卡於12/04在範例藥妝刷卡消費1,200円').foreign, 'JPY 1,200')
  assert.equal(parse('com.cathaybk.mymobibank.android', '刷卡通知', '您的信用卡於12/04在範例商店刷卡消費 35.5 USD').foreign, 'USD 35.5')
  assert.equal(parse('com.esunbank', '玉山銀行', '您的卡片於2026/12/06海外消費港幣 88，商店：範例茶餐廳').foreign, 'HKD 88')
  assert.equal(parse('com.samsung.android.spay', 'Samsung Wallet', 'You paid US$12.99 at Example Books').foreign, 'USD 12.99')
  // "消費 HK$88" must not be read as NT$88.
  const hk = parse('com.esunbank', '玉山銀行', '您的卡片消費 HK$88，商店：範例茶餐廳')
  assert.equal(hk.draft.amount, 0)
  assert.equal(hk.foreign, 'HKD 88')
  // Both shown: the TWD figure the bank already converted wins.
  const both = parse('com.esunbank', '玉山銀行', '您的卡片於2026/12/06海外消費 JPY 1,200（約新臺幣 260 元），商店：範例拉麵')
  assert.equal(both.draft.amount, 260)
  assert.equal(both.foreign, undefined)
})

test('labelled amount with no currency, and the paid amount over the order total', () => {
  const bare = parse('com.jkos.app', '街口支付', '付款成功\n商店名稱：範例麵店\n付款金額：120')
  assert.equal(bare.draft.amount, 120)
  assert.equal(bare.draft.note, '範例麵店')
  assert.equal(parse('com.jkos.app', '街口支付', '付款成功 付款金額 1,280').draft.amount, 1280)
  // A labelled number followed by points or a currency is not a TWD amount.
  assert.equal(parse('com.jkos.app', '街口支付', '付款成功 交易金額：1,200 JPY').foreign, 'JPY 1,200')
  const paid = parse('jp.naver.line.android', 'LINE Pay', '付款完成\n商店名稱：範例商店\n訂單金額：NT$200\n折扣：NT$20\n實付金額：NT$180')
  assert.equal(paid.draft.amount, 180)
  const points = parse('jp.naver.line.android', 'LINE Pay', 'LINE POINTS 折抵 NT$20，付款金額 NT$100，商店：範例商店')
  assert.equal(points.draft.amount, 100)
})

test('more merchant labels and wallet names trimmed from the shop', () => {
  assert.equal(parse('com.easycard.wallet', '悠遊付', '付款成功\n特約機構：範例書店\n交易金額：NT$250').draft.note, '範例書店')
  assert.equal(parse('com.easycard.wallet', '悠遊付', '您已完成付款 NT$35 交易對象：範例飲料店').draft.note, '範例飲料店')
  const icash = parse('tw.com.icash.a.icashpay', 'icash Pay', '您於 7-ELEVEN 範例門市 使用 icash Pay 付款 50 元')
  assert.equal(icash.draft.note, '7-ELEVEN 範例門市')
  assert.equal(icash.draft.category, '餐飲')
})

test('money sent to you is income with the payer as the note; money you send stays an expense', () => {
  const toYou = parse('com.jkos.app', '街口支付', '王小明 轉帳 NT$500 給您')
  assert.equal(toYou.draft.type, '收入')
  assert.equal(toYou.draft.note, '王小明')
  assert.equal(toYou.draft.amount, 500)
  const received = parse('jp.naver.line.android', 'LINE Pay', '您已收到陳小華的轉帳 NT$300')
  assert.equal(received.draft.type, '收入')
  assert.equal(received.draft.note, '陳小華')
  const sent = parse('com.jkos.app', '街口支付', '您已轉帳 NT$500 給 王小明')
  assert.equal(sent.draft.type, '支出')
  assert.equal(sent.draft.note, '王小明')
  // A shop confirming it received your payment is still your purchase.
  const shop = parse('com.pxpayplus.app', '全支付', '範例超市已收到您的付款 NT$89')
  assert.equal(shop.draft.type, '支出')
})

test('Samsung Wallet and Google 錢包 on a Galaxy phone', () => {
  // Merchant as the title, amount and card in the text (both wallets do this for card taps).
  const titled = parse('com.samsung.android.spay', '範例便利商店', 'NT$65，使用 Visa •••• 0000 付款')
  assert.equal(titled.draft.amount, 65)
  assert.equal(titled.draft.note, '範例便利商店')
  assert.equal(titled.draft.account, '信用卡')
  // Generic title, merchant in prose, wallet name trimmed.
  const prose = parse('com.samsung.android.spay', 'Samsung Wallet', '您已於範例書店使用 Samsung Pay 付款 NT$320')
  assert.equal(prose.draft.amount, 320)
  assert.equal(prose.draft.note, '範例書店')
  // No merchant at all: still a draft, the review card asks for the shop.
  const bare = parse('com.samsung.android.spay', 'Samsung Wallet', '付款完成 NT$120')
  assert.equal(bare.draft.amount, 120)
  assert.match(bare.notice, /沒有讀到商家/)
  const google = parse('com.google.android.apps.walletnfcrel', 'Google 錢包', '已在範例咖啡付款 NT$95')
  assert.equal(google.draft.note, '範例咖啡')
})

test('悠遊卡 transit tap in a wallet is 交通; a top-up alone is not spending', () => {
  const ride = parse('com.samsung.android.spay', '悠遊卡', '搭乘捷運扣款 NT$20，餘額 NT$180')
  assert.equal(ride.draft.amount, 20)
  assert.equal(ride.draft.category, '交通')
  assert.equal(ride.draft.note, '悠遊卡')
  assert.equal(ride.draft.type, '支出')
  // Moving money onto the card is not a purchase; the card issuer's push covers the charge.
  assert.equal(parse('com.samsung.android.spay', '悠遊卡', '加值成功 NT$500，餘額 NT$680'), null)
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

test('bulk select adds only installed apps of the group and keeps others', () => {
  const group = ['a.pay', 'b.pay', 'c.pay']
  const result = n.bulkSelectPackages(['x.bank', 'a.pay', 'com.custom.app'], group, ['b.pay', 'a.pay', 'x.bank'], true)
  assert.deepEqual(result, ['x.bank', 'a.pay', 'com.custom.app', 'b.pay'])
})

test('bulk select falls back to the whole group when none is installed', () => {
  assert.deepEqual(n.bulkSelectPackages([], ['a.pay', 'b.pay'], [], true), ['a.pay', 'b.pay'])
})

test('bulk clear removes the whole group, installed or not, and nothing else', () => {
  const result = n.bulkSelectPackages(['a.pay', 'x.bank', 'c.pay', 'com.custom.app'], ['a.pay', 'b.pay', 'c.pay'], ['a.pay'], false)
  assert.deepEqual(result, ['x.bank', 'com.custom.app'])
})
