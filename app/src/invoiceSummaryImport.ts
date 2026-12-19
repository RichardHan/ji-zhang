import { invoiceEventId } from './invoice'
import type { ChargeCandidate, InvoiceMatch } from './invoiceMatch'
import { itemSummary, type SummaryInvoice } from './invoiceSummary'
import { merchantCategory } from './notification'
import type { DraftTransaction, InvoiceLink, PendingBatch, Transaction } from './types'

/** Booked rows and 待確認 batches that an invoice may belong to. */
export function chargeCandidates(transactions: readonly Transaction[], batches: readonly PendingBatch[]): ChargeCandidate[] {
  const booked: ChargeCandidate[] = transactions.map(tx => ({
    ref: tx.id, where: 'booked', source: tx.source ?? '', date: tx.date, amount: tx.amount, type: tx.type,
    note: tx.note, time: tx.time, invoiceNumber: tx.invoiceNumber,
  }))
  const pending: ChargeCandidate[] = batches
    .filter(batch => !batch.submitted && batch.drafts.length === 1)
    .map(batch => ({
      ref: batch.id, where: 'pending', source: batch.source, date: batch.drafts[0].date, amount: batch.drafts[0].amount,
      type: batch.drafts[0].type, note: batch.drafts[0].note, time: batch.time, invoiceNumber: batch.invoiceNumber,
    }))
  return [...booked, ...pending]
}

export type ImportAction =
  | { kind: 'stage'; invoice: SummaryInvoice; draft: DraftTransaction; eventId?: string; detail: string; notice?: string; linkTo?: InvoiceLink }
  | { kind: 'attach'; invoice: SummaryInvoice; batchId: string; detail: string }
  | { kind: 'skip'; invoice: SummaryInvoice; reason: string }

function describe(candidate: ChargeCandidate): string {
  return [candidate.note || '未填商家', candidate.date, candidate.time].filter(Boolean).join(' ')
    + (candidate.where === 'pending' ? '（待確認）' : '（已入帳）')
}

export function importPlan(matches: readonly InvoiceMatch[]): ImportAction[] {
  return matches.map(({ invoice, result }): ImportAction => {
    const detail = ['發票 ' + invoice.number, invoice.items.length ? '品項：' + itemSummary(invoice.items) : ''].filter(Boolean).join(' · ')
    const draft: DraftTransaction = {
      date: invoice.date, amount: invoice.amount, category: merchantCategory(invoice.seller),
      account: '', note: invoice.seller, type: '支出',
    }
    const eventId = invoiceEventId(invoice.number, invoice.date)
    if (result.outcome === 'skip') return { kind: 'skip', invoice, reason: result.reason }
    if (result.outcome === 'link' && result.target.where === 'pending') {
      return { kind: 'attach', invoice, batchId: result.target.ref, detail }
    }
    if (result.outcome === 'link') {
      const { target } = result
      return { kind: 'stage', invoice, draft, eventId, detail,
        linkTo: { transactionId: target.ref, date: target.date, amount: target.amount, note: target.note } }
    }
    if (result.outcome === 'ambiguous') {
      return { kind: 'stage', invoice, draft, eventId, detail,
        notice: '可能和這些推播或刷卡通知是同一筆，系統沒有自動合併：\n' + result.targets.map(describe).join('\n')
          + '\n若是同一筆，請略過這張發票，或刪掉重複的那筆。' }
    }
    return { kind: 'stage', invoice, draft, eventId, detail,
      notice: '沒有找到對應的推播或刷卡通知，可能是現金消費。請補上付款方式。' }
  })
}
