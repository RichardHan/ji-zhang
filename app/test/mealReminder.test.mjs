import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server, meal

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  meal = await server.ssrLoadModule('/src/mealReminder.ts')
})

after(async () => { await server?.close() })

const tx = (over) => ({ id: 'x', date: '2026-12-22', amount: 120, category: '餐飲', account: '現金', note: '牛肉麵',
  type: '支出', createdAt: '2026-12-22T05:10:00.000Z', ...over })

test('only recent expenses are synced, without amounts or accounts', () => {
  const entries = meal.syncEntries([
    tx({}),
    tx({ id: 'old', date: '2026-12-10' }),
    tx({ id: 'in', type: '收入', note: '薪水' }),
    tx({ id: 't', time: '12:35', note: '' }),
  ], [{ id: 'b', book: 'k', source: 'notification', time: '18:40',
    drafts: [{ date: '2026-12-22', amount: 95, category: '餐飲', account: 'LINE Pay', note: '範例咖啡', type: '支出' }] }], '2026-12-24')
  assert.deepEqual(entries, [
    { date: '2026-12-22', createdAt: '2026-12-22T05:10:00.000Z', time: '', category: '餐飲', note: '牛肉麵' },
    { date: '2026-12-22', createdAt: '2026-12-22T05:10:00.000Z', time: '12:35', category: '餐飲', note: '' },
    { date: '2026-12-22', createdAt: '', time: '18:40', category: '餐飲', note: '範例咖啡' },
  ])
  for (const e of entries) {
    assert.equal('amount' in e, false)
    assert.equal('account' in e, false)
  }
})

test('notification links open one stay or the habit list', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
  assert.equal(meal.parseMealUrl('jizhang://meal/' + id), id)
  assert.equal(meal.parseMealUrl('jizhang://meal/demo-' + id), 'demo-' + id)
  assert.equal(meal.parseMealUrl('jizhang://meal/habits'), 'habits')
  assert.equal(meal.parseMealUrl('jizhang://add/manual'), undefined)
  assert.equal(meal.parseMealUrl('https://meal/' + id), undefined)
  assert.equal(meal.parseMealUrl('jizhang://meal/../settings'), undefined)
  assert.equal(meal.parseMealUrl(''), undefined)
})

test('a picked restaurant becomes a draft that only needs the amount', () => {
  assert.deepEqual(meal.mealDraft({ date: '2026-12-22', meal: '午餐' }, ' 範例麵店 '),
    { date: '2026-12-22', amount: 0, note: '午餐 · 範例麵店', category: '餐飲', account: '', type: '支出' })
  assert.equal(meal.mealDraft({ date: '2026-12-22', meal: '晚餐' }).note, '晚餐')
})
