import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// Cross-app dedupe of push notifications. All merchants, amounts and card digits are fake.
let server, d, n
const at = (hhmm) => Date.parse('2026-12-06T' + hhmm + ':00+08:00')

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  d = await server.ssrLoadModule('/src/notificationDedupe.ts')
  n = await server.ssrLoadModule('/src/notification.ts')
})
after(async () => { await server?.close() })

let serial = 0
/** Parse a fabricated notification the way the drain does and build what the planner sees. */
function incoming(packageName, title, text, hhmm) {
  const app = n.PRESET_NOTIFICATION_APPS.find(entry => entry.packageName === packageName)
  const item = { id: 'id-' + (++serial), packageName, title, text, postedAt: at(hhmm) }
  const parsed = n.parseNotification(item, app)
  assert.ok(parsed, 'fixture should parse: ' + text)
  return {
    draft: parsed.draft,
    seen: {
      id: item.id, packageName, app: app?.label.replace(/（.*$/, '') ?? packageName, postedAt: item.postedAt,
      charge: d.notificationChargeKey(parsed.draft, parsed.foreign), merchant: parsed.draft.note, fingerprint: parsed.fingerprint,
    },
  }
}

/** A pending record built from one or more incoming notifications (as stageNotification stores it). */
function pending(id, first, ...more) {
  return { id, book: 'b', source: 'notification', drafts: [first.draft], notifications: [first.seen, ...more.map(x => x.seen)] }
}

const linePay = (hhmm, amount = 120, shop = '山海茶舖 信義店') =>
  incoming('jp.naver.line.android', 'LINE Pay', '付款完成\n商店名稱：' + shop + '\n付款金額：NT$' + amount + '\n付款方式：信用卡', hhmm)
const cathay = (hhmm, amount = 120, shop = 'LINE Pay-山海茶舖') =>
  incoming('com.cathaybk.mymobibank.android', '信用卡消費通知', '您的信用卡末四碼0000於12/06 ' + hhmm + '在' + shop + '刷卡消費新臺幣' + amount + '元，若非本人消費請洽客服。', hhmm)
const esun = (hhmm, amount = 120) =>
  incoming('com.esunbank', '玉山銀行', '您的卡片末4碼0000，於2026/12/06 ' + hhmm + '消費NT$' + amount + '。本期可用額度NT$48,000', hhmm)

test('wallet push + card issuer push for one charge within 10 minutes merge into one record', () => {
  const first = linePay('12:30')
  const second = cathay('12:31')
  const plan = d.planNotification(second, [pending('p1', first)])
  assert.equal(plan.action, 'merge')
  assert.equal(plan.batchId, 'p1')
  assert.equal(plan.repeat, false)
  assert.equal(plan.draft.amount, 120)
  assert.equal(plan.draft.note, '山海茶舖 信義店', 'keeps the fuller merchant name')
  assert.equal(plan.draft.account, '信用卡')
  assert.deepEqual(plan.notifications.map(item => item.packageName), ['jp.naver.line.android', 'com.cathaybk.mymobibank.android'])
})

test('a bank push without a merchant merges and the wallet merchant is kept', () => {
  const first = esun('09:00')
  assert.equal(first.draft.note, '')
  const second = incoming('com.jkos.app', '街口支付', '付款成功！您已於「範例咖啡 南京店」付款 $120', '09:02')
  const plan = d.planNotification(second, [pending('p1', first)])
  assert.equal(plan.action, 'merge')
  assert.equal(plan.draft.note, '範例咖啡 南京店')
  assert.equal(plan.draft.account, '信用卡', 'the card beats the wallet as payment method')
  assert.equal(plan.draft.category, '餐飲', 'a known merchant replaces 其他')
})

test('three apps announcing the same charge end up in one record', () => {
  const a = linePay('12:30')
  const b = cathay('12:31')
  const first = d.planNotification(b, [pending('p1', a)])
  const merged = { ...pending('p1', a), drafts: [first.draft], notifications: first.notifications }
  const third = d.planNotification(esun('12:34'), [merged])
  assert.equal(third.action, 'merge')
  assert.equal(third.notifications.length, 3)
})

test('the same app re-posting the same words is a repeat, folded in without a new record', () => {
  const first = linePay('12:30')
  const again = linePay('12:33')
  const plan = d.planNotification(again, [pending('p1', first)])
  assert.equal(plan.action, 'merge')
  assert.equal(plan.repeat, true)
  assert.deepEqual(plan.draft, first.draft)
})

test('the same capture id delivered again is a repeat even outside the window', () => {
  const first = linePay('12:30')
  const plan = d.planNotification({ ...first, seen: { ...first.seen, postedAt: at('18:00') } }, [pending('p1', first)])
  assert.equal(plan.action, 'merge')
  assert.equal(plan.repeat, true)
  assert.equal(plan.notifications.length, 1)
})

test('the same app with different words and the same amount stays separate (could be a 2nd purchase)', () => {
  const first = linePay('12:30', 65, '山海茶舖 信義店')
  const second = linePay('12:36', 65, '山海茶舖 南京店')
  const plan = d.planNotification(second, [pending('p1', first)])
  assert.equal(plan.action, 'new')
  assert.match(plan.notice, /LINE Pay 在 12:30 也通知過同金額/)
})

test('two pending same-amount purchases close together: a third push is not guessed', () => {
  const a = linePay('12:30', 65, '山海茶舖 信義店')
  const b = incoming('com.jkos.app', '街口支付', '付款成功！您已於「範例麵店」付款 $65', '12:33')
  const plan = d.planNotification(esun('12:35', 65), [pending('p1', a), pending('p2', b)])
  assert.equal(plan.action, 'new')
  assert.match(plan.notice, /已有 2 筆同金額/)
})

test('conflicting merchant names stay separate with a notice naming the other record', () => {
  const first = linePay('12:30', 120, '山海茶舖 信義店')
  const second = cathay('12:31', 120, '範例書局')
  const plan = d.planNotification(second, [pending('p1', first)])
  assert.equal(plan.action, 'new')
  assert.match(plan.notice, /可能和 「山海茶舖 信義店」（LINE Pay 12:30） 是同一筆，但商家名稱不同/)
})

test('outside the 10-minute window, a different amount, or a refund vs a purchase: separate, no notice', () => {
  const first = linePay('12:30')
  assert.deepEqual(d.planNotification(cathay('12:41'), [pending('p1', first)]), { action: 'new' })
  assert.deepEqual(d.planNotification(cathay('12:31', 121), [pending('p1', first)]), { action: 'new' })
  const refund = incoming('tw.com.taishinbank.richart', '退款通知', '您於範例購物網的交易已退款 NT$120，將於下期帳單扣抵。', '12:31')
  assert.equal(refund.draft.type, '收入')
  assert.deepEqual(d.planNotification(refund, [pending('p1', first)]), { action: 'new' })
})

test('foreign-currency pushes compare currency and amount, never as TWD', () => {
  const yen = (pkg, title, text, hhmm) => incoming(pkg, title, text, hhmm)
  const a = yen('com.esunbank', '玉山銀行', '您的卡片末4碼0000，於2026/12/06 10:00海外消費 JPY 1,200，商店：範例拉麵', '10:00')
  const b = yen('com.cathaybk.mymobibank.android', '信用卡消費通知', '您的信用卡末四碼0000於12/06 10:01在範例拉麵刷卡消費 JPY 1,200', '10:01')
  assert.equal(a.draft.amount, 0)
  assert.equal(a.seen.charge, 'JPY 1200 支出')
  assert.equal(d.planNotification(b, [pending('p1', a)]).action, 'merge')
  const usd = yen('com.cathaybk.mymobibank.android', '信用卡消費通知', '您的信用卡末四碼0000於12/06 10:01在範例拉麵刷卡消費 USD 1,200', '10:01')
  assert.deepEqual(d.planNotification(usd, [pending('p1', a)]), { action: 'new' })
})

test('Google Wallet ¥ push and the card issuer JPY push for one charge merge', () => {
  const wallet = incoming('com.google.android.apps.walletnfcrel', '範例拉麵', '¥1,200，使用 Visa •••• 0000 付款', '10:00')
  const bank = incoming('com.cathaybk.mymobibank.android', '信用卡消費通知', '您的信用卡末四碼0000於12/06 10:01在範例拉麵刷卡消費 JPY 1,200', '10:01')
  assert.equal(wallet.seen.charge, 'JPY 1200 支出')
  assert.equal(d.planNotification(bank, [pending('p1', wallet)]).action, 'merge')
})

test('new wallet names in front of the shop name still match', () => {
  assert.ok(d.merchantsCompatible('全盈+PAY-範例藥局', '範例藥局'))
  assert.ok(d.merchantsCompatible('iPASS MONEY 範例豆花', '範例豆花'))
  assert.ok(d.merchantsCompatible('Pi拍錢包-範例書店', '範例書店'))
})

test('no amount read: never merged', () => {
  const vague = incoming('com.jkos.app', '街口支付', '您已於「範例麵店」付款，金額九十五元', '12:30')
  assert.equal(vague.seen.charge, '')
  const other = incoming('com.jkos.app', '街口支付', '您已於「範例麵店」付款，金額九十五元', '12:31')
  assert.deepEqual(d.planNotification({ ...other, seen: { ...other.seen, fingerprint: 'x' } }, [pending('p1', vague)]), { action: 'new' })
})

test('a record already being confirmed is not merged into', () => {
  const first = linePay('12:30')
  const plan = d.planNotification(cathay('12:31'), [{ ...pending('p1', first), submitted: true }])
  assert.deepEqual(plan, { action: 'new' })
})

test('an already booked notification row within the window gives a 待確認 notice, not a silent drop', () => {
  const booked = [{ id: 'x-1', date: '2026-12-06', amount: 120, category: '餐飲', account: '行動支付', note: '山海茶舖', type: '支出', createdAt: '', source: 'notification', time: '12:30' }]
  const plan = d.planNotification(cathay('12:32'), [], booked)
  assert.equal(plan.action, 'new')
  assert.match(plan.notice, /明細已有 12:30 同金額的推播記錄（山海茶舖）/)
  assert.deepEqual(d.planNotification(cathay('12:45'), [], booked), { action: 'new' })
  assert.deepEqual(d.planNotification(cathay('12:32'), [], [{ ...booked[0], source: 'manual' }]), { action: 'new' })
})

test('merchant compatibility tolerates wallet prefixes, spacing and branch names', () => {
  assert.ok(d.merchantsCompatible('LINE Pay-山海茶舖', '山海茶舖 信義店'))
  assert.ok(d.merchantsCompatible('全家便利商店', '全家 信義店'))
  assert.ok(d.merchantsCompatible('UBER EATS', 'Uber Eats Taiwan'))
  assert.ok(d.merchantsCompatible('', '範例書局'))
  assert.ok(!d.merchantsCompatible('山海茶舖', '範例書局'))
  assert.ok(!d.merchantsCompatible('Example Books', 'Sample Cafe'))
  assert.ok(!d.merchantsCompatible('範例麵店', '山海書局'))
})
