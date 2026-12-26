// Monthly budgets per expense category, and when to remind about them.
// Pure functions only: storage, the native notification and the UI live elsewhere.

/** Key used for the optional budget on all expenses of the month. */
export const TOTAL_BUDGET = '__total__'

/** Default reminder threshold, in percent of the limit. */
export const DEFAULT_WARN_PERCENT = 80

export interface BudgetSettings {
  /** Category (or TOTAL_BUDGET) -> monthly limit in TWD. Missing or 0 means no budget. */
  limits: Record<string, number>
  /** Remind once spending reaches this percent of a limit (50-95). */
  warnPercent: number
}

export type BudgetLevel = 'ok' | 'near' | 'over'

export interface BudgetLine {
  key: string
  /** Display name: the category, or 總支出 for TOTAL_BUDGET. */
  label: string
  limit: number
  spent: number
  /** spent / limit, e.g. 0.82. */
  ratio: number
  level: BudgetLevel
  /** limit - spent; negative when over. */
  remaining: number
}

export interface BudgetAlert {
  /** month|key|level, remembered so each crossing notifies once a month. */
  id: string
  key: string
  level: Exclude<BudgetLevel, 'ok'>
  title: string
  body: string
}

/** Only the fields budgets need; Transaction from types.ts fits. */
export interface BudgetTx {
  date: string
  amount: number
  category: string
  type: string
}

export function totalLabel(key: string): string {
  return key === TOTAL_BUDGET ? '總支出' : key
}

/** Clean settings read back from storage; anything odd becomes "no budget". */
export function normalizeBudgetSettings(raw: unknown): BudgetSettings {
  const limits: Record<string, number> = {}
  let warnPercent = DEFAULT_WARN_PERCENT
  if (raw && typeof raw === 'object') {
    const value = raw as { limits?: unknown; warnPercent?: unknown }
    if (value.limits && typeof value.limits === 'object') {
      for (const [key, limit] of Object.entries(value.limits as Record<string, unknown>)) {
        const n = typeof limit === 'number' ? limit : Number(limit)
        if (key.trim() && Number.isFinite(n) && n > 0) limits[key.trim()] = Math.round(n)
      }
    }
    const percent = Number(value.warnPercent)
    if (Number.isFinite(percent)) warnPercent = Math.min(95, Math.max(50, Math.round(percent)))
  }
  return { limits, warnPercent }
}

export function hasBudgets(settings: BudgetSettings): boolean {
  return Object.keys(settings.limits).length > 0
}

/**
 * Spending against each budget for one month (YYYY-MM).
 * Expenses only; records with no amount yet (0, e.g. foreign currency not converted) are skipped,
 * the same way the 月報 totals skip them. A blank category counts as 其他.
 */
export function budgetLines(transactions: readonly BudgetTx[], month: string, settings: BudgetSettings): BudgetLine[] {
  const spentBy = new Map<string, number>()
  let total = 0
  for (const tx of transactions) {
    if (tx.type !== '支出' || tx.date.slice(0, 7) !== month) continue
    if (!Number.isFinite(tx.amount) || tx.amount <= 0) continue
    const category = tx.category.trim() || '其他'
    spentBy.set(category, (spentBy.get(category) ?? 0) + tx.amount)
    total += tx.amount
  }
  const warn = settings.warnPercent / 100
  const lines: BudgetLine[] = []
  for (const [key, limit] of Object.entries(settings.limits)) {
    if (!(limit > 0)) continue
    const spent = key === TOTAL_BUDGET ? total : spentBy.get(key) ?? 0
    const ratio = spent / limit
    const level: BudgetLevel = spent > limit ? 'over' : ratio >= warn ? 'near' : 'ok'
    lines.push({ key, label: totalLabel(key), limit, spent, ratio, level, remaining: limit - spent })
  }
  // Total first, then the tightest category first.
  return lines.sort((a, b) => {
    if (a.key === TOTAL_BUDGET) return -1
    if (b.key === TOTAL_BUDGET) return 1
    return b.ratio - a.ratio
  })
}

/** Ids for every reminder the current state would trigger, e.g. to mark what the user already saw. */
export function levelIds(month: string, lines: readonly BudgetLine[]): string[] {
  const ids: string[] = []
  for (const line of lines) {
    if (line.level === 'ok') continue
    ids.push(`${month}|${line.key}|near`)
    if (line.level === 'over') ids.push(`${month}|${line.key}|over`)
  }
  return ids
}

function money(n: number): string {
  return 'NT$' + new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 }).format(Math.round(n))
}

/**
 * Reminders not sent yet this month. Going straight past the limit sends only the 超支 one;
 * a later crossing from 快到上限 to 超支 sends 超支 once more.
 */
export function newAlerts(month: string, lines: readonly BudgetLine[], sent: ReadonlySet<string>): BudgetAlert[] {
  const alerts: BudgetAlert[] = []
  for (const line of lines) {
    if (line.level === 'ok') continue
    const id = `${month}|${line.key}|${line.level}`
    if (sent.has(id)) continue
    // Already told 超支 this month; a deletion that drops it back near the limit stays quiet.
    if (line.level === 'near' && sent.has(`${month}|${line.key}|over`)) continue
    const percent = Math.floor(line.ratio * 100)
    if (line.level === 'over') {
      alerts.push({
        id, key: line.key, level: 'over',
        title: `${line.label}本月已超支`,
        body: `已花 ${money(line.spent)}，預算 ${money(line.limit)}，超出 ${money(-line.remaining)}。`,
      })
    } else {
      alerts.push({
        id, key: line.key, level: 'near',
        title: `${line.label}快到本月預算`,
        body: `已花 ${money(line.spent)}，是預算 ${money(line.limit)} 的 ${percent}%，還剩 ${money(line.remaining)}。`,
      })
    }
  }
  return alerts
}

/** Keep only this month's sent ids so the list never grows. */
export function pruneSent(month: string, sent: Iterable<string>): string[] {
  return [...new Set([...sent].filter((id) => id.startsWith(month + '|')))]
}
