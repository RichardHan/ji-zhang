import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } })
const { addLocal, deleteLocal, emptyLedger, mergePulled, normalizeLedger, outboxCount, updateLocal } = await server.ssrLoadModule('/src/ledger.ts')
await server.close()

const tx = (id, amount, extra = {}) => ({ id, date: '2026-12-30', amount, category: '餐飲', account: '現金', note: id, type: '支出', createdAt: '2026-12-30T02:00:00Z', ...extra })

test('reloading the sheet keeps what this phone has not sent yet', () => {
  let ledger = { ...emptyLedger('book'), pulledAt: 'x', transactions: [tx('a-1', 100), tx('b-1', 200)] }
  ledger = addLocal(ledger, 'c', [tx('c-1', 300)]).ledger
  ledger = updateLocal(ledger, { ...tx('a-1', 100), amount: 110 })
  ledger = deleteLocal(ledger, 'b-1')
  assert.equal(outboxCount(ledger), 3)
  const merged = mergePulled(ledger, [tx('a-1', 100), tx('b-1', 200), tx('d-1', 400)], 'now')
  assert.deepEqual(merged.transactions.map((item) => [item.id, item.amount]).sort(), [['a-1', 110], ['c-1', 300], ['d-1', 400]])
  assert.equal(merged.outbox.length, 3)
})

test('an edit or delete of an unsent entry never sends the old version', () => {
  let ledger = addLocal(emptyLedger('book'), 'c', [tx('c-1', 300), tx('c-2', 50)]).ledger
  ledger = updateLocal(ledger, { ...tx('c-1', 300), amount: 310 })
  ledger = deleteLocal(ledger, 'c-2')
  assert.deepEqual(ledger.outbox, [{ kind: 'append', batchId: 'c', txs: [{ ...tx('c-1', 300), amount: 310 }] }])
  assert.deepEqual(deleteLocal(ledger, 'c-1').outbox, [])
})

test('an op being sent is left alone; the change goes after it', () => {
  let ledger = addLocal(emptyLedger('book'), 'c', [tx('c-1', 300)]).ledger
  const sending = ledger.outbox[0]
  ledger = updateLocal(ledger, { ...tx('c-1', 300), amount: 320 }, sending)
  assert.equal(ledger.outbox[0], sending)
  assert.equal(ledger.outbox[1].kind, 'update')
  assert.equal(ledger.outbox[1].tx.amount, 320)
})

test('a retried batch is not added twice and a stored ledger for another sheet is ignored', () => {
  const first = addLocal(emptyLedger('book'), 'c', [tx('c-1', 300)])
  assert.equal(addLocal(first.ledger, 'c', [tx('c-1', 300)]).added, 0)
  assert.deepEqual(normalizeLedger({ ...first.ledger, book: 'other' }, 'book'), emptyLedger('book'))
})
