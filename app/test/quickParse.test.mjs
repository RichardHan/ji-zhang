import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server, q

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  q = await server.ssrLoadModule('/src/quickParse.ts')
})

after(async () => { await server?.close() })

// 2026-12-24 is a Thursday.
const TODAY = '2026-12-24'
const parse = (text, history) => q.parseQuickEntry(text, TODAY, history)
const one = (text, history) => {
  const { drafts, leftovers } = parse(text, history)
  assert.equal(drafts.length, 1, `one draft for ${text}`)
  assert.deepEqual(leftovers, [], `no leftovers for ${text}`)
  return drafts[0]
}

test('「午餐 120」 becomes one expense today, no AI', () => {
  assert.deepEqual(one('午餐 120'), {
    date: TODAY, amount: 120, category: '餐飲', account: '', note: '午餐', type: '支出',
  })
  assert.equal(one('午餐120元').amount, 120)
  assert.equal(one('午餐 NT$1,280').amount, 1280)
  assert.equal(one('午餐 120 塊').note, '午餐')
})

test('date words: 昨天, 前天, 大前天, 週X, 上週X, M/D, D號', () => {
  assert.equal(one('計程車 250 昨天').date, '2026-12-23')
  assert.equal(one('計程車 250 昨天').category, '交通')
  assert.equal(one('計程車 250 昨天').note, '計程車')
  assert.equal(one('前天晚餐 300').date, '2026-12-22')
  assert.equal(one('大前天晚餐 300').date, '2026-12-21')
  assert.equal(one('週一 咖啡 80').date, '2026-12-21')
  assert.equal(one('禮拜六 電影 350').date, '2026-12-19', 'a weekday still ahead means last week')
  assert.equal(one('上週五 加油 1200').date, '2026-12-18')
  assert.equal(one('12/20 房租 15000').date, '2026-12-20')
  assert.equal(one('12月20號 房租 15000').date, '2026-12-20')
  assert.equal(one('20號 電費 900').date, '2026-12-20')
  assert.equal(one('12/30 午餐 100').date, '2025-12-30', 'a future month/day is last year')
})

test('spoken Chinese numbers', () => {
  assert.equal(q.chineseToNumber('一百二十'), 120)
  assert.equal(q.chineseToNumber('一百二'), 120)
  assert.equal(q.chineseToNumber('一百零五'), 105)
  assert.equal(q.chineseToNumber('三千五'), 3500)
  assert.equal(q.chineseToNumber('兩萬五'), 25000)
  assert.equal(q.chineseToNumber('十五'), 15)
  assert.equal(q.chineseToNumber('兩百'), 200)
  assert.equal(q.chineseToNumber('一二零'), 120)
  assert.equal(q.chineseToNumber('十二萬'), 120000)
  assert.equal(one('午餐一百二十塊').amount, 120)
  assert.equal(one('便當 八十五').amount, 85)
})

test('store names with numbers are not prices', () => {
  const d = one('7-11 午餐 85')
  assert.equal(d.amount, 85)
  assert.equal(d.category, '餐飲')
  assert.equal(one('五十嵐 55').amount, 55)
  assert.equal(one('五十嵐五十五塊').amount, 55)
  assert.equal(one('711 85').amount, 85)
  assert.equal(one('85度c 蛋糕 60').amount, 60)
})

test('several items in one sentence share the date said once', () => {
  const { drafts, leftovers } = parse('昨天午餐 120，搭車 180')
  assert.deepEqual(leftovers, [])
  assert.deepEqual(drafts.map((d) => [d.date, d.amount, d.category, d.note]), [
    ['2026-12-23', 120, '餐飲', '午餐'],
    ['2026-12-23', 180, '交通', '搭車'],
  ])
  const spaced = parse('午餐 120 晚餐 200').drafts
  assert.deepEqual(spaced.map((d) => [d.amount, d.note]), [[120, '午餐'], [200, '晚餐']])
  const later = parse('午餐 120，搭車 180 昨天').drafts
  assert.deepEqual(later.map((d) => d.date), ['2026-12-23', '2026-12-23'])
})

test('payment method words set the account and leave the note', () => {
  const d = one('午餐 120 信用卡')
  assert.equal(d.account, '信用卡')
  assert.equal(d.note, '午餐')
  assert.equal(one('全聯 560 line pay').account, '行動支付')
  assert.equal(one('全聯 560 line pay').category, '日常')
  assert.equal(one('現金 便當 90').account, '現金')
  const { drafts } = parse('晚餐 350，刷卡')
  assert.equal(drafts[0].account, '信用卡')
})

test('income words', () => {
  const d = one('薪水 52000')
  assert.equal(d.type, '收入')
  assert.equal(d.category, '薪水')
  assert.equal(one('退款 300').category, '退款')
  assert.equal(one('收到 股利 1500').category, '投資')
})

test('history reuses the category and account of the same note', () => {
  const history = [{ note: '阿嬤麵店', category: '餐飲', account: '現金', type: '支出' }]
  const d = one('阿嬤麵店 90', history)
  assert.equal(d.category, '餐飲')
  assert.equal(d.account, '現金')
  assert.equal(one('阿嬤麵店 90 信用卡', history).account, '信用卡', 'what you say wins')
  assert.equal(one('不認識的店 90').category, '其他')
})

test('times are not amounts', () => {
  assert.equal(one('7點 早餐 65').amount, 65)
  assert.equal(one('12:30 午餐 150').amount, 150)
  assert.equal(one('三點半 下午茶 180').amount, 180)
})

test('parts without an amount are leftovers, never guessed', () => {
  assert.deepEqual(parse(''), { drafts: [], leftovers: [] })
  assert.deepEqual(parse('午餐').drafts, [])
  assert.deepEqual(parse('午餐').leftovers, ['午餐'])
  const mixed = parse('午餐 120，跟朋友吃飯')
  assert.equal(mixed.drafts.length, 1)
  assert.deepEqual(mixed.leftovers, ['跟朋友吃飯'])
  assert.deepEqual(parse('午餐 120 150').leftovers, ['150'])
  assert.deepEqual(parse('一蘭拉麵').drafts, [], 'a name with a numeral is not a price')
})

test('a bare amount still records, as 其他', () => {
  assert.deepEqual(one('120'), { date: TODAY, amount: 120, category: '其他', account: '', note: '', type: '支出' })
})
