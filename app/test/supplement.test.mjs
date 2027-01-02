import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

// 語音補充 / 拍照補充 on a pending record. All merchants and amounts are fake.
let server, s, q

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  s = await server.ssrLoadModule('/src/supplement.ts')
  q = await server.ssrLoadModule('/src/quickParse.ts')
})
after(async () => { await server?.close() })

const pending = (extra = {}) => ({ date: '2027-01-01', amount: 380, category: '其他', account: '信用卡', note: '', type: '支出', ...extra })

test('spoken detail drops amounts and dates, keeps the words', () => {
  assert.deepEqual(q.spokenDetail('全聯 買菜跟衛生紙 三百八十塊 昨天', '支出'), { note: '全聯 買菜跟衛生紙', category: '日常', account: undefined })
  assert.equal(q.spokenDetail('晚餐 380', '支出').note, '晚餐')
  assert.equal(q.spokenDetail('晚餐 380', '支出').category, '餐飲')
  assert.equal(q.spokenDetail('三百八', '支出').note, '')
  assert.equal(q.spokenDetail('媽媽給的紅包', '收入').category, undefined)
  assert.equal(q.spokenDetail('用 line pay 付 樂活茶舖', '支出').account, '行動支付')
})

test('spoken detail reuses the category of a note seen before', () => {
  const history = [{ note: '阿明麵店', category: '餐飲', account: '現金', type: '支出' }]
  assert.equal(q.spokenDetail('阿明麵店', '支出', history).category, '餐飲')
})

test('voice fills an empty note and the default category, keeps the bank amount', () => {
  const result = s.applySupplement(pending(), { note: '全聯 買菜', category: '日常', amount: 999 })
  assert.equal(result.draft.note, '全聯 買菜')
  assert.equal(result.draft.category, '日常')
  assert.equal(result.draft.amount, 380)
  assert.deepEqual(result.filled, ['備註', '分類'])
  assert.match(result.notice, /不同/)
})

test('an existing note gets the new words added once', () => {
  assert.equal(s.mergeNote('蝦皮 洋芋片', '零食 買給小孩'), '蝦皮 洋芋片 零食 買給小孩')
  assert.equal(s.mergeNote('蝦皮', '蝦皮 洋芋片'), '蝦皮 洋芋片')
  assert.equal(s.mergeNote('蝦皮 洋芋片', '洋芋片'), '蝦皮 洋芋片')
  assert.equal(s.mergeNote('蝦皮', ''), '蝦皮')
})

test('a chosen category and payment method are not replaced', () => {
  const result = s.applySupplement(pending({ category: '購物', note: '蝦皮' }), { note: '洋芋片', category: '餐飲', account: '現金' })
  assert.equal(result.draft.category, '購物')
  assert.equal(result.draft.account, '信用卡')
  assert.deepEqual(result.filled, ['備註'])
})

test('a photo fills a missing amount and date', () => {
  const result = s.applySupplement(pending({ amount: 0, date: '' }), { note: '樂活茶舖', amount: 135, date: '2027-01-02' })
  assert.equal(result.draft.amount, 135)
  assert.equal(result.draft.date, '2027-01-02')
  assert.deepEqual(result.filled, ['備註', '金額', '日期'])
  assert.equal(result.notice, undefined)
})

test('nothing new means nothing filled', () => {
  assert.deepEqual(s.applySupplement(pending({ note: '蝦皮' }), {}).filled, [])
})

test('spoken padding is dropped, merchant and item stay', () => {
  const chips = q.spokenDetail('這個是蝦皮的洋芋片', '支出')
  assert.equal(chips.note, '蝦皮 洋芋片')
  assert.equal(chips.category, '購物')
  assert.equal(q.spokenDetail('我在全聯買的衛生紙', '支出').note, '全聯 衛生紙')
  assert.equal(q.spokenDetail('我在全聯買的衛生紙', '支出').category, '日常')
  assert.equal(q.spokenDetail('這筆是樂活茶舖的奶茶啦', '支出').note, '樂活茶舖 奶茶')
  assert.equal(q.spokenDetail('全聯 買菜跟衛生紙', '支出').note, '全聯 買菜跟衛生紙')
  assert.equal(q.spokenDetail('那個 蝦皮 洋芋片', '支出').note, '蝦皮 洋芋片')
  assert.equal(q.spokenDetail('這個是', '支出').note, '')
})

test('photo AI: on the phone in auto, cloud only when OpenRouter is chosen', async () => {
  const p = await server.ssrLoadModule('/src/photoRead.ts')
  const base = { aiProvider: 'auto', localModelId: 'x', enableNanoFallback: true }
  assert.equal(p.photoAiSettings(base, false), undefined)
  assert.equal(p.photoAiSettings(base, true).aiProvider, 'local')
  assert.equal(p.photoAiSettings({ ...base, aiProvider: 'nano' }, true).aiProvider, 'nano')
  assert.equal(p.photoAiSettings({ ...base, aiProvider: 'openrouter' }, false).aiProvider, 'openrouter')
  const ai = [{ date: '2027-01-03', amount: 999, category: '餐飲', account: '', note: '樂活茶舖', type: '支出' }]
  const [merged] = p.mergePhotoDrafts('2027/01/02\n合計 135', ai)
  assert.equal(merged.amount, 135)
  assert.equal(merged.date, '2027-01-02')
  assert.equal(merged.note, '樂活茶舖')
  assert.equal(p.mergePhotoDrafts('合計 ¥1,200', ai)[0].amount, 0)
})
