import { validReviewAmount, validReviewDate } from './review'

// 財政部電子發票整合服務平台「消費發票彙整通知」email attachment. The platform does not
// publish this format; the layout below is what the attachment itself declares in its
// first lines (seen in user reports, 2026-02):
//   表頭=M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態|
//   明細=D|發票號碼|小計|品項名稱|
// It has no issue time and no item quantity. Everything here runs on the device.

export interface SummaryItem { name: string; amount: number }

export interface SummaryInvoice {
  number: string
  /** YYYY-MM-DD (Taipei). */
  date: string
  sellerId: string
  seller: string
  amount: number
  status: string
  items: SummaryItem[]
  /** HH:MM when known; the summary never has it. */
  time?: string
}

export interface InvoiceSummary { invoices: SummaryInvoice[]; skipped: string[] }

const INVOICE_NUMBER = /^[A-Z]{2}\d{8}$/

function cells(line: string): string[] {
  const parts = line.split('|').map(cell => cell.trim())
  if (parts.length && parts[parts.length - 1] === '') parts.pop()
  return parts
}

/** 20261219, 2026/12/19, 2026-12-19, 115/12/19 or 1151219 -> 2026-12-19. */
export function summaryDate(value: string): string {
  const text = value.trim()
  let match = text.match(/^(\d{4}|\d{3})[./-](\d{1,2})[./-](\d{1,2})$/)
  if (!match) match = text.match(/^(\d{4}|\d{3})(\d{2})(\d{2})$/)
  if (!match) return ''
  const year = Number(match[1]) + (match[1].length === 3 ? 1911 : 0)
  const date = [year, match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-')
  return validReviewDate(date) ? date : ''
}

function money(value: string): number {
  const amount = Number(value.replace(/[,\s$元]/g, ''))
  return Number.isFinite(amount) ? Math.round(amount) : NaN
}

/** True when the text carries summary rows (M| header lines). */
export function isInvoiceSummary(text: string): boolean {
  return /^\s*M\|/m.test(text.normalize('NFKC'))
}

export function voidedStatus(status: string): boolean {
  return /作廢|註銷|void/i.test(status)
}

export function parseInvoiceSummary(text: string): InvoiceSummary {
  const invoices: SummaryInvoice[] = []
  const skipped: string[] = []
  const byNumber = new Map<string, SummaryInvoice>()
  const lines = text.normalize('NFKC').replace(/^\ufeff/, '').split(/\r\n?|\n/)
  for (const raw of lines) {
    const line = raw.trim()
    if (line.startsWith('M|')) {
      const [, , , date, sellerId = '', seller = '', number = '', total = '', status = ''] = cells(line)
      const invoiceNumber = number.replace(/[-\s]/g, '').toUpperCase()
      const parsedDate = summaryDate(date ?? '')
      const amount = money(total)
      if (!INVOICE_NUMBER.test(invoiceNumber) || !parsedDate || !validReviewAmount(amount)) {
        skipped.push(line)
        continue
      }
      const invoice: SummaryInvoice = { number: invoiceNumber, date: parsedDate, sellerId, seller, amount, status, items: [] }
      // The same number can appear twice when a status changes; the later row wins.
      const previous = byNumber.get(invoiceNumber)
      if (previous) invoices.splice(invoices.indexOf(previous), 1, invoice)
      else invoices.push(invoice)
      byNumber.set(invoiceNumber, invoice)
    } else if (line.startsWith('D|')) {
      const [, number = '', subtotal = '', ...name] = cells(line)
      const invoice = byNumber.get(number.replace(/[-\s]/g, '').toUpperCase())
      const amount = money(subtotal)
      if (invoice && Number.isFinite(amount)) invoice.items.push({ name: name.join('|'), amount })
    }
  }
  return { invoices, skipped }
}

/** Short item list for the review card, e.g. 「茶葉蛋 10、鮮奶 45」. */
export function itemSummary(items: readonly SummaryItem[], limit = 6): string {
  const shown = items.slice(0, limit).map(item => item.name + ' ' + item.amount)
  const rest = items.length - shown.length
  return shown.join('、') + (rest > 0 ? ` 等 ${items.length} 項` : '')
}
