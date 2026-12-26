import { sourceLabels } from './sources'
import type { Transaction } from './types'

/** Column order of the CSV export. Amounts are TWD, as in the sheet. */
export const CSV_HEADERS = [
  '日期', '時間', '類型', '金額（TWD）', '類別', '帳戶', '備註', '來源', '發票號碼', '推播 App', '收據原圖', '建立時間', '記錄 ID',
] as const

/** Batch id of a sheet row: rows of one confirmation are `<batchId>-1`, `<batchId>-2`, … */
export function batchIdOf(transactionId: string): string {
  return transactionId.replace(/-\d+$/, '')
}

function cell(value: string | number | undefined): string {
  if (value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  let text = value
  // Spreadsheet apps run cells that start with = + - @ as formulas; keep them as text.
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

function sourceLabel(source: string | undefined): string {
  if (!source) return ''
  return (sourceLabels as Record<string, string>)[source] ?? source
}

/**
 * CSV text with a UTF-8 BOM and CRLF line ends, so Excel on Windows/Mac opens the Chinese
 * text correctly and Google 試算表 / Numbers import it as-is.
 */
export function transactionsCsv(transactions: readonly Transaction[], hasReceipt: (batchId: string) => boolean = () => false): string {
  const lines = [CSV_HEADERS.map(cell).join(',')]
  for (const t of transactions) {
    lines.push([
      t.date, t.time ?? '', t.type, t.amount, t.category, t.account, t.note, sourceLabel(t.source),
      t.invoiceNumber ?? '', t.notifiedBy ?? '', hasReceipt(batchIdOf(t.id)) ? '有（存在手機）' : '', t.createdAt, t.id,
    ].map(cell).join(','))
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

/** e.g. 拾帳-2026-12-20.csv, or 拾帳-2026-12-20-搜尋結果.csv for a filtered list. */
export function csvFileName(todayIso: string, filtered = false): string {
  return `拾帳-${todayIso}${filtered ? '-搜尋結果' : ''}.csv`
}
