import type { Transaction } from './types'

/**
 * The ledger on this phone (local first). Every booked entry, edit and delete lands here at once
 * and shows right away; the outbox holds what the Google Sheet has not received yet, oldest first.
 * The sheet is filled from the outbox; it is read only to seed a new phone (pulledAt empty) or when
 * the user asks to reload it.
 */
export type OutboxOp =
  /** New rows of one confirmed batch. batchId names the sheet's commit marker, so a replay is a no-op. */
  | { kind: 'append'; batchId: string; txs: Transaction[] }
  /** original is the row as the sheet has it, to find rows written without an id. */
  | { kind: 'update'; tx: Transaction; original: Transaction }
  | { kind: 'delete'; original: Transaction }

export interface Ledger {
  book: string
  /** When the sheet was last read into this ledger; empty until the first read. */
  pulledAt: string
  /** When the outbox was last emptied into the sheet. */
  syncedAt: string
  transactions: Transaction[]
  outbox: OutboxOp[]
}

export function emptyLedger(book: string): Ledger {
  return { book, pulledAt: '', syncedAt: '', transactions: [], outbox: [] }
}

export function normalizeLedger(value: unknown, book: string): Ledger {
  const raw = value as Partial<Ledger> | null
  if (!raw || typeof raw !== 'object' || raw.book !== book) return emptyLedger(book)
  return {
    book,
    pulledAt: typeof raw.pulledAt === 'string' ? raw.pulledAt : '',
    syncedAt: typeof raw.syncedAt === 'string' ? raw.syncedAt : '',
    transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
    outbox: Array.isArray(raw.outbox) ? raw.outbox : [],
  }
}

export function sortTransactions(list: Transaction[]): Transaction[] {
  return list.slice().sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    return (a.createdAt || '') < (b.createdAt || '') ? 1 : -1
  })
}

function strip(tx: Transaction): Transaction {
  const { rowNumber: _row, ...rest } = tx
  return rest
}

/** Adds a confirmed batch. Rows already in the ledger (a retried confirmation) are not added twice. */
export function addLocal(ledger: Ledger, batchId: string, txs: Transaction[]): { ledger: Ledger; added: number } {
  const known = new Set(ledger.transactions.map((tx) => tx.id))
  const fresh = txs.filter((tx) => !known.has(tx.id)).map(strip)
  if (!fresh.length) return { ledger, added: 0 }
  return {
    added: fresh.length,
    ledger: {
      ...ledger,
      transactions: sortTransactions([...ledger.transactions, ...fresh]),
      outbox: [...ledger.outbox, { kind: 'append', batchId, txs: fresh }],
    },
  }
}

/**
 * Changes one entry. An entry whose rows are still waiting in the outbox is changed there (unless that
 * op is being sent right now), so the sheet only ever sees the final version.
 */
export function updateLocal(ledger: Ledger, tx: Transaction, sending?: OutboxOp): Ledger {
  const current = ledger.transactions.find((item) => item.id === tx.id)
  if (!current) throw new Error('找不到這筆記錄，請重新整理後再試。')
  const next = strip({ ...current, ...tx })
  const transactions = sortTransactions(ledger.transactions.map((item) => item.id === tx.id ? next : item))
  const outbox = ledger.outbox.slice()
  const appendAt = outbox.findIndex((op) => op !== sending && op.kind === 'append' && op.txs.some((item) => item.id === tx.id))
  if (appendAt >= 0) {
    const op = outbox[appendAt] as Extract<OutboxOp, { kind: 'append' }>
    outbox[appendAt] = { ...op, txs: op.txs.map((item) => item.id === tx.id ? next : item) }
    return { ...ledger, transactions, outbox }
  }
  const updateAt = outbox.findIndex((op) => op !== sending && op.kind === 'update' && op.tx.id === tx.id)
  if (updateAt >= 0) {
    const op = outbox[updateAt] as Extract<OutboxOp, { kind: 'update' }>
    outbox[updateAt] = { ...op, tx: next }
    return { ...ledger, transactions, outbox }
  }
  return { ...ledger, transactions, outbox: [...outbox, { kind: 'update', tx: next, original: strip(remoteVersion(ledger, current, sending)) }] }
}

/** Removes one entry; rows the sheet never received just leave the outbox. */
export function deleteLocal(ledger: Ledger, id: string, sending?: OutboxOp): Ledger {
  const current = ledger.transactions.find((item) => item.id === id)
  if (!current) return ledger
  const transactions = ledger.transactions.filter((item) => item.id !== id)
  let unsent = false
  const outbox: OutboxOp[] = []
  for (const op of ledger.outbox) {
    if (op !== sending && op.kind === 'append' && op.txs.some((item) => item.id === id)) {
      unsent = true
      const txs = op.txs.filter((item) => item.id !== id)
      if (txs.length) outbox.push({ ...op, txs })
      continue
    }
    if (op !== sending && op.kind === 'update' && op.tx.id === id) continue
    outbox.push(op)
  }
  if (unsent) return { ...ledger, transactions, outbox }
  return { ...ledger, transactions, outbox: [...outbox, { kind: 'delete', original: strip(remoteVersion(ledger, current, sending)) }] }
}

/** The entry as the sheet has it: before any edit still waiting to be sent. */
function remoteVersion(ledger: Ledger, current: Transaction, sending?: OutboxOp): Transaction {
  const pending = ledger.outbox.find((op) => op !== sending && op.kind === 'update' && op.tx.id === current.id)
  return pending && pending.kind === 'update' ? pending.original : current
}

/** The sheet's rows with what this phone has not sent yet laid on top. */
export function mergePulled(ledger: Ledger, pulled: Transaction[], pulledAt: string): Ledger {
  let transactions = pulled.map(strip)
  for (const op of ledger.outbox) {
    if (op.kind === 'append') {
      const known = new Set(transactions.map((tx) => tx.id))
      transactions = [...transactions, ...op.txs.filter((tx) => !known.has(tx.id))]
    } else if (op.kind === 'update') {
      transactions = transactions.map((tx) => tx.id === op.tx.id ? op.tx : tx)
    } else {
      transactions = transactions.filter((tx) => tx.id !== op.original.id)
    }
  }
  return { ...ledger, pulledAt, transactions: sortTransactions(transactions) }
}

export function outboxCount(ledger: Ledger): number {
  return ledger.outbox.reduce((sum, op) => sum + (op.kind === 'append' ? op.txs.length : 1), 0)
}
