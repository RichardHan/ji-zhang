import type { SummaryInvoice } from './invoiceSummary'
import { voidedStatus } from './invoiceSummary'
import type { TxType } from './types'

// An e-invoice is the primary record when one exists; push notifications and card mails
// fill in what has no invoice. Notifications arrive at once, invoices days later, so an
// invoice looks for the charge it belongs to. Rules (docs/bookkeeping-e-invoice-proposal.md):
//  1. Candidates: expense charges from a notification or card mail, no invoice yet,
//     exactly the same TWD amount, dated the same day or one day either side.
//  2. One candidate whose merchant fits -> link (invoice merchant, items and number win;
//     the charge keeps its payment method and time).
//  3. Several fitting candidates -> nearest time within 15 minutes when both sides have a
//     time; otherwise the user picks. Never merged automatically.
//  4. No candidate -> the invoice is its own record (usually cash).
//  5. A candidate whose merchant clearly differs is not the same charge.
//  6. A voided invoice is not imported; an invoice number already booked is skipped.
//  7. A charge that never gets an invoice (foreign card charge, transfer, overseas shop)
//     simply stays as booked: nothing here touches it.

export type ChargeSource = 'notification' | 'mail-card'

export interface ChargeCandidate {
  /** Transaction id when booked, pending batch id when still in 待確認. */
  ref: string
  where: 'booked' | 'pending'
  source: string
  date: string
  amount: number
  type: TxType
  note: string
  time?: string
  invoiceNumber?: string
}

export type MatchOutcome =
  | { outcome: 'link'; target: ChargeCandidate }
  | { outcome: 'ambiguous'; targets: ChargeCandidate[] }
  | { outcome: 'new' }
  | { outcome: 'skip'; reason: string }

export interface InvoiceMatch { invoice: SummaryInvoice; result: MatchOutcome }

const CHARGE_SOURCES = new Set<string>(['notification', 'mail-card'])
const TIME_WINDOW_MINUTES = 15

// A payment app's own name says nothing about the shop.
const WRAPPER = /^(?:line ?pay|街口(?:支付)?|全支付|悠遊付|icash ?pay|apple ?pay|google ?(?:pay|錢包|wallet)|samsung ?(?:pay|wallet)|玉山 ?wallet|台灣pay|行動支付|信用卡)$/i

// Same shop, different spellings on the invoice and the notification.
const ALIASES: readonly (readonly string[])[] = [
  ['7-eleven', '7eleven', 'seveneleven', '統一超商', '小七'],
  ['familymart', '全家'],
  ['hilife', '萊爾富'],
  ['okmart', 'ok超商', '來來超商'],
  ['pxmart', '全聯'],
  ['carrefour', '家樂福', '家福'],
  ['costco', '好市多'],
  ['starbucks', '星巴克', '統一星巴克'],
  ['mcdonald', '麥當勞', '和德昌'],
  ['louisa', '路易莎'],
]

function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase()
    .replace(/股份有限公司|有限公司|企業社|商行|門市|分公司|[\s\-_.,，。·・'’"“”()（）[\]【】「」]/g, '')
}

function aliasGroup(value: string): number {
  return ALIASES.findIndex(group => group.some(name => value.includes(normalize(name))))
}

function longestCommon(a: string, b: string): number {
  let best = 0
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0
      while (a[i + k] && a[i + k] === b[j + k]) k++
      if (k > best) best = k
    }
  }
  return best
}

/** 'yes' when the names point to the same shop, 'no' when they clearly differ. */
export function merchantFit(seller: string, note: string): 'yes' | 'no' | 'unknown' {
  const a = normalize(seller)
  const b = normalize(note)
  if (!a || !b || WRAPPER.test(note.trim()) || WRAPPER.test(b)) return 'unknown'
  if (a.includes(b) || b.includes(a)) return 'yes'
  const group = aliasGroup(a)
  if (group >= 0 && group === aliasGroup(b)) return 'yes'
  const common = longestCommon(a, b)
  const cjk = /[\u3400-\u9fff]/.test(a + b)
  return common >= (cjk ? 3 : 4) ? 'yes' : 'no'
}

function dayDiff(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / 86400000
}

function minutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

function byTime(invoice: SummaryInvoice, targets: ChargeCandidate[]): ChargeCandidate | undefined {
  if (!invoice.time || targets.some(target => !target.time || target.date !== invoice.date)) return undefined
  const ranked = targets
    .map(target => ({ target, gap: Math.abs(minutes(target.time!) - minutes(invoice.time!)) }))
    .sort((x, y) => x.gap - y.gap)
  const [first, second] = ranked
  if (first.gap > TIME_WINDOW_MINUTES || (second && second.gap === first.gap)) return undefined
  return first.target
}

export function matchInvoice(invoice: SummaryInvoice, candidates: readonly ChargeCandidate[]): MatchOutcome {
  if (voidedStatus(invoice.status)) return { outcome: 'skip', reason: '發票已作廢，不匯入。' }
  if (candidates.some(candidate => candidate.invoiceNumber === invoice.number)) {
    return { outcome: 'skip', reason: '這張發票已經記過。' }
  }
  const eligible = candidates.filter(candidate =>
    CHARGE_SOURCES.has(candidate.source) && candidate.type === '支出' && !candidate.invoiceNumber
    && candidate.amount === invoice.amount && dayDiff(candidate.date, invoice.date) <= 1)
  const fits = eligible
    .map(candidate => ({ candidate, fit: merchantFit(invoice.seller, candidate.note) }))
    .filter(({ fit }) => fit !== 'no')
  if (!fits.length) return { outcome: 'new' }
  const sure = fits.filter(({ fit }) => fit === 'yes').map(({ candidate }) => candidate)
  if (sure.length === 1 && fits.length === 1) return { outcome: 'link', target: sure[0] }
  const pool = fits.map(({ candidate }) => candidate)
  const timed = byTime(invoice, sure.length ? sure : pool)
  if (timed && sure.includes(timed)) return { outcome: 'link', target: timed }
  return { outcome: 'ambiguous', targets: pool }
}

/** Matches every invoice; two invoices claiming the same charge both go to the user. */
export function matchInvoices(invoices: readonly SummaryInvoice[], candidates: readonly ChargeCandidate[]): InvoiceMatch[] {
  const matches = invoices.map(invoice => ({ invoice, result: matchInvoice(invoice, candidates) }))
  const claims = new Map<string, number>()
  for (const { result } of matches) {
    if (result.outcome === 'link') claims.set(result.target.ref, (claims.get(result.target.ref) ?? 0) + 1)
  }
  return matches.map(match => {
    const { result } = match
    if (result.outcome === 'link' && (claims.get(result.target.ref) ?? 0) > 1) {
      return { ...match, result: { outcome: 'ambiguous', targets: [result.target] } }
    }
    return match
  })
}
