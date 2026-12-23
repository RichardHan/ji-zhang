import { foreignCurrency } from './receipt'
import type { Transaction } from './types'

// Monthly statistics for the 月報 page. Pure functions so they can be unit tested.
//
// Currency: the ledger stores TWD only. Every entry path makes the user convert a foreign
// amount to TWD before it is written, and a cell that is not a plain TWD number (e.g. "JPY 1200"
// typed into the sheet) reads back as 0. So a positive amount is TWD; an amount that is not
// positive is "not filled in" and is left out of every total instead of being guessed at.
// Records whose note mentions a foreign currency are counted as TWD and listed separately
// so the user can check they were converted.

export function shiftMonthKey(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/** True when the amount can go into a TWD total. */
export function isCounted(t: Transaction): boolean {
  return Number.isFinite(t.amount) && t.amount > 0
}

function inMonth(t: Transaction, month: string): boolean {
  return t.date.slice(0, 7) === month
}

export interface MonthTotals {
  income: number
  expense: number
  /** Records in the month whose amount is missing (e.g. a foreign amount not yet converted). */
  uncounted: Transaction[]
  /** Counted records whose note mentions a foreign currency. */
  foreignNoted: Transaction[]
}

export function monthTotals(txs: readonly Transaction[], month: string): MonthTotals {
  const totals: MonthTotals = { income: 0, expense: 0, uncounted: [], foreignNoted: [] }
  for (const t of txs) {
    if (!inMonth(t, month)) continue
    if (!isCounted(t)) {
      totals.uncounted.push(t)
      continue
    }
    if (t.type === '收入') totals.income += t.amount
    else totals.expense += t.amount
    if (t.note && foreignCurrency(t.note)) totals.foreignNoted.push(t)
  }
  return totals
}

export interface Change {
  delta: number
  /** Relative change, null when last month was 0. */
  ratio: number | null
}

export function change(current: number, previous: number): Change {
  return { delta: current - previous, ratio: previous > 0 ? (current - previous) / previous : null }
}

export interface CategoryRow extends Change {
  category: string
  amount: number
  previous: number
}

/** Expense by category for the month, next to last month. Includes categories only seen last month. */
export function compareCategories(txs: readonly Transaction[], month: string): CategoryRow[] {
  const previousMonth = shiftMonthKey(month, -1)
  const rows = new Map<string, { amount: number; previous: number }>()
  for (const t of txs) {
    if (t.type !== '支出' || !isCounted(t)) continue
    const key = inMonth(t, month) ? 'amount' : inMonth(t, previousMonth) ? 'previous' : null
    if (!key) continue
    const category = t.category || '其他'
    const row = rows.get(category) ?? { amount: 0, previous: 0 }
    row[key] += t.amount
    rows.set(category, row)
  }
  return Array.from(rows, ([category, r]) => ({ category, ...r, ...change(r.amount, r.previous) }))
    .sort((a, b) => b.amount - a.amount || b.previous - a.previous || a.category.localeCompare(b.category))
}

/**
 * Merchant key used to match a recurring charge across months. Drops dates, billing-period
 * words and punctuation so "Netflix 12月" and "NETFLIX 2026/11" match.
 */
export function merchantKey(note: string): string {
  return note
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\d{2,4}\s*[\/\-.年]\s*\d{1,2}(?:\s*[\/\-.月]\s*\d{1,2}\s*日?)?/g, '')
    .replace(/\d+\s*(?:月份|月|期|年度|年)/g, '')
    .replace(/月費|年費|扣款|自動扣繳|代扣|訂閱費|訂閱|續訂|帳單/g, '')
    .replace(/\d+/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

export interface RecurringCharge {
  key: string
  /** Note of the latest matching charge. */
  label: string
  category: string
  /** Typical (median) TWD amount. */
  amount: number
  /** Typical day of month the charge lands on. */
  day: number
  /** Consecutive months the charge was seen, ending at the month or the month before. */
  streak: number
  /** The charge in the selected month, or null when it has not shown up there. */
  thisMonth: Transaction | null
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function dayOf(t: Transaction): number {
  return Number(t.date.slice(8, 10)) || 1
}

/** Within 15% (at least NT$30) of the typical amount. */
export function similarAmount(amount: number, typical: number): boolean {
  return Math.abs(amount - typical) <= Math.max(typical * 0.15, 30)
}

/**
 * Charges that repeat every month: same merchant, similar amount, at most twice a month,
 * in at least two consecutive months ending at the selected month or the month before.
 * Two-month matches also need to land within a week of the same day of month.
 */
export function findRecurring(txs: readonly Transaction[], month: string, lookback = 6): RecurringCharge[] {
  const windowMonths = Array.from({ length: lookback }, (_, i) => shiftMonthKey(month, i - lookback + 1))
  const inWindow = new Set(windowMonths)
  const groups = new Map<string, Map<string, Transaction[]>>()
  for (const t of txs) {
    if (t.type !== '支出' || !isCounted(t)) continue
    const m = t.date.slice(0, 7)
    if (!inWindow.has(m)) continue
    const key = merchantKey(t.note)
    if (key.length < 2) continue
    const byMonth = groups.get(key) ?? new Map<string, Transaction[]>()
    byMonth.set(m, [...(byMonth.get(m) ?? []), t])
    groups.set(key, byMonth)
  }

  const found: RecurringCharge[] = []
  for (const [key, byMonth] of groups) {
    if (byMonth.size < 2) continue
    // A shop visited often is not a fixed charge.
    if ([...byMonth.values()].some((list) => list.length > 2)) continue
    const typical = median([...byMonth.values()].flat().map((t) => t.amount))
    const picks = new Map<string, Transaction>()
    for (const [m, list] of byMonth) {
      const best = list.reduce((a, b) => (Math.abs(b.amount - typical) < Math.abs(a.amount - typical) ? b : a))
      if (similarAmount(best.amount, typical)) picks.set(m, best)
    }
    const start = picks.has(month) ? lookback - 1 : lookback - 2
    const run: Transaction[] = []
    for (let i = start; i >= 0 && picks.has(windowMonths[i]); i--) run.push(picks.get(windowMonths[i])!)
    if (run.length < 2) continue
    const days = run.map(dayOf)
    if (run.length === 2 && Math.abs(days[0] - days[1]) > 7) continue
    found.push({
      key,
      label: run[0].note,
      category: run[0].category || '其他',
      amount: Math.round(median(run.map((t) => t.amount))),
      day: Math.round(median(days)),
      streak: run.length,
      thisMonth: picks.get(month) ?? null,
    })
  }
  return found.sort((a, b) => a.day - b.day || b.amount - a.amount)
}
