import { HEADERS, SHEET_NAME, SPREADSHEET_TITLE } from '../constants'
import { notifiedByWithParser } from '../notificationDedupe'
import { nowISO } from '../dates'
import type { DraftTransaction, PendingBatch, Transaction, TxType } from '../types'
import { getAccessToken, refreshAccessToken } from './auth'

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'

export function parseSpreadsheetId(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  const fromUrl = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)
  if (fromUrl) return fromUrl[1]
  if (/^[a-zA-Z0-9-_]{20,}$/.test(raw)) return raw
  return null
}

export function spreadsheetUrl(id: string): string {
  return `https://docs.google.com/spreadsheets/d/${id}/edit`
}

async function api<T>(
  path: string,
  init: RequestInit = {},
  retried = false,
): Promise<T> {
  const token = await getAccessToken()
  const res = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  if (res.status === 401 && !retried) {
    await refreshAccessToken(true)
    return api<T>(path, init, true)
  }
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: { message?: string } }
      detail = body.error?.message ?? ''
    } catch {
      detail = await res.text().catch(() => '')
    }
    throw new Error(detail || `Google Sheets 請求失敗（${res.status}）`)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

interface SpreadsheetResource {
  spreadsheetId: string
  spreadsheetUrl?: string
  properties?: { title?: string }
  sheets?: { properties?: { title?: string; sheetId?: number } }[]
  namedRanges?: { namedRangeId: string }[]
}

export async function createSpreadsheet(): Promise<{ id: string; url: string }> {
  const created = await api<SpreadsheetResource>(SHEETS, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: SPREADSHEET_TITLE, locale: 'zh_TW', timeZone: 'Asia/Taipei' },
      sheets: [
        {
          properties: { title: SHEET_NAME, gridProperties: { frozenRowCount: 1 } },
        },
      ],
    }),
  })
  await api(
    `${SHEETS}/${created.spreadsheetId}/values/${encodeURIComponent(SHEET_NAME + '!A1:L1')}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [HEADERS] }),
    },
  )
  return { id: created.spreadsheetId, url: created.spreadsheetUrl || spreadsheetUrl(created.spreadsheetId) }
}

interface DriveFileList {
  files?: { id?: string; name?: string; modifiedTime?: string }[]
}

/**
 * Finds the ledger this app created before, newest first, so a fresh install (or a phone whose
 * settings were not restored) reconnects to it instead of asking again. The drive.file scope only
 * lists files this app's Google project created or the user opened with it, never anything else
 * in the user's Drive. Returns null when there is none.
 */
export async function findPreviousSpreadsheet(): Promise<string | null> {
  const q = [
    `name = '${SPREADSHEET_TITLE.replace(/'/g, "\\'")}'`,
    "mimeType = 'application/vnd.google-apps.spreadsheet'",
    'trashed = false',
  ].join(' and ')
  const params = new URLSearchParams({
    q,
    orderBy: 'modifiedTime desc',
    pageSize: '1',
    fields: 'files(id,name,modifiedTime)',
    spaces: 'drive',
  })
  const list = await api<DriveFileList>(`https://www.googleapis.com/drive/v3/files?${params}`)
  return list.files?.find((file) => file.id)?.id ?? null
}

export async function ensureSheet(spreadsheetId: string): Promise<void> {
  const meta = await api<SpreadsheetResource>(
    `${SHEETS}/${spreadsheetId}?fields=sheets.properties.title,sheets.properties.sheetId,properties.title`,
  )
  const hasSheet = (meta.sheets || []).some((s) => s.properties?.title === SHEET_NAME)
  if (!hasSheet) {
    await api(`${SHEETS}/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: { title: SHEET_NAME, gridProperties: { frozenRowCount: 1 } },
            },
          },
        ],
      }),
    })
  }
  const header = await api<{ values?: string[][] }>(
    `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(SHEET_NAME + '!A1:L1')}`,
  )
  const current = header.values?.[0] ?? []
  const matches = HEADERS.every((h, i) => (current[i] || '').trim() === h)
  if (!matches) {
    await api(
      `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(SHEET_NAME + '!A1:L1')}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [HEADERS] }),
      },
    )
  }
}

function parseAmount(value: unknown): number {
  if (typeof value === 'number') return value
  const n = Number(String(value ?? '').replace(/[,元$NTDTwd\s]/g, ''))
  return Number.isFinite(n) ? n : 0
}

function parseType(value: unknown): TxType {
  const s = String(value ?? '').trim()
  return s === '收入' ? '收入' : '支出'
}

function parseDate(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Google Sheets serial date (days since 1899-12-30)
    const utc = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000)
    const y = utc.getUTCFullYear()
    const m = String(utc.getUTCMonth() + 1).padStart(2, '0')
    const d = String(utc.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  const s = String(value ?? '').trim()
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const slash = s.match(/^(\d{4})[\/年](\d{1,2})[\/月](\d{1,2})/)
  if (slash) {
    return `${slash[1]}-${slash[2].padStart(2, '0')}-${slash[3].padStart(2, '0')}`
  }
  return s
}

function parseTime(value: unknown): string | undefined {
  // USER_ENTERED edits turn 12:30 into a time serial (fraction of a day).
  if (typeof value === 'number' && Number.isFinite(value)) {
    const total = Math.round((value % 1) * 1440)
    return String(Math.floor(total / 60) % 24).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
  }
  return String(value ?? '').trim() || undefined
}

function rowToTx(row: unknown[], index: number): Transaction | null {
  const id = String(row[7] ?? '').trim()
  const date = parseDate(row[0])
  const amount = parseAmount(row[1])
  if (!id && !date && !amount) return null
  return {
    id: id || `row-${index + 2}`,
    date,
    amount,
    category: String(row[2] ?? '').trim(),
    account: String(row[3] ?? '').trim(),
    note: String(row[4] ?? '').trim(),
    type: parseType(row[5]),
    createdAt: String(row[6] ?? '').trim(),
    rowNumber: index + 2,
    source: String(row[8] ?? '').trim() || undefined,
    time: parseTime(row[9]),
    invoiceNumber: String(row[10] ?? '').trim() || undefined,
    notifiedBy: String(row[11] ?? '').trim() || undefined,
  }
}

async function readRows(spreadsheetId: string): Promise<unknown[][]> {
  const data = await api<{ values?: unknown[][] }>(
    `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(SHEET_NAME + '!A2:L')}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
  )
  return data.values ?? []
}

export async function listTransactions(spreadsheetId: string): Promise<Transaction[]> {
  const rows = await readRows(spreadsheetId)
  const result: Transaction[] = []
  rows.forEach((row, i) => {
    const tx = rowToTx(row, i)
    if (tx) result.push(tx)
  })
  result.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1
    return (a.createdAt || '') < (b.createdAt || '') ? 1 : -1
  })
  return result
}

type RowExtras = { id: string; createdAt: string; source?: string; time?: string; invoiceNumber?: string; notifiedBy?: string }

function toRow(tx: DraftTransaction & RowExtras): (string | number)[] {
  return [tx.date, tx.amount, tx.category, tx.account, tx.note, tx.type, tx.createdAt, tx.id,
    tx.source ?? '', tx.time ?? '', tx.invoiceNumber ?? '', tx.notifiedBy ?? '']
}

export async function hasTransactionBatch(spreadsheetId: string, id: string): Promise<boolean> {
  const meta = await api<SpreadsheetResource>(
    `${SHEETS}/${spreadsheetId}?fields=namedRanges(namedRangeId)`,
  )
  return meta.namedRanges?.some(range => range.namedRangeId === `jz_batch_${id}`) ?? false
}

/** The rows one confirmed batch becomes; ids are `${batch.id}-1`, `-2`, … */
export function batchTransactions(
  batch: Pick<PendingBatch, 'id' | 'drafts'> & Partial<Pick<PendingBatch, 'source' | 'time' | 'invoiceNumber' | 'notifications'>>,
  createdAt = nowISO(),
): Transaction[] {
  const notifiedBy = batch.notifications?.length ? notifiedByWithParser(batch.notifications) : undefined
  return batch.drafts.map((draft, index) => ({
    ...draft, createdAt, id: `${batch.id}-${index + 1}`,
    source: batch.source, time: batch.time, invoiceNumber: batch.invoiceNumber, notifiedBy,
  }))
}

/**
 * Appends rows under the batch's commit marker in one atomic request, so sending the same batch
 * again (a lost response, a retry after restart, another device) never writes it twice.
 */
export async function appendTransactions(
  spreadsheetId: string,
  batchId: string,
  txs: Transaction[],
): Promise<'written' | 'already-written'> {
  const sheetId = await sheetIdOf(spreadsheetId)
  const marker = `jz_batch_${batchId}`
  const rows = txs.map((tx) => ({
    values: toRow(tx).map((value) => ({
      userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value },
    })),
  }))
  try {
    // A duplicate named range ID makes Google reject the entire atomic batch.
    // Anchor the marker on H1 so deleting a transaction does not allow replay.
    await api(`${SHEETS}/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addNamedRange: {
              namedRange: {
                namedRangeId: marker,
                name: marker,
                range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 7, endColumnIndex: 8 },
              },
            },
          },
          { appendCells: { sheetId, rows, fields: 'userEnteredValue' } },
        ],
      }),
    })
    return 'written'
  } catch (err) {
    // A timeout/lost response and a concurrent confirmation can both leave a committed marker.
    if (await hasTransactionBatch(spreadsheetId, batchId).catch(() => false)) return 'already-written'
    throw err
  }
}

export async function commitTransactionBatch(
  spreadsheetId: string,
  batch: Pick<PendingBatch, 'id' | 'drafts'> & Partial<Pick<PendingBatch, 'source' | 'time' | 'invoiceNumber' | 'notifications'>>,
): Promise<'written' | 'already-written'> {
  return appendTransactions(spreadsheetId, batch.id, batchTransactions(batch))
}

function sameEntry(a: Transaction, b: Transaction): boolean {
  return a.date === b.date && a.amount === b.amount && a.category === b.category
    && a.note === b.note && a.type === b.type
}

/**
 * Finds the sheet row of an entry now, since rows move when others are deleted. Rows written with an
 * id are found by it; rows typed into the sheet without one by their content. Null when it is gone.
 */
async function findRow(spreadsheetId: string, original: Transaction): Promise<number | null> {
  const rows = await readRows(spreadsheetId)
  const byId = !original.id.startsWith('row-')
  for (let i = 0; i < rows.length; i++) {
    const tx = rowToTx(rows[i], i)
    if (!tx) continue
    if (byId ? tx.id === original.id : !String(rows[i][7] ?? '').trim() && sameEntry(tx, original)) return i + 2
  }
  return null
}

/** Sends one local edit. Returns false when the row is no longer in the sheet. */
export async function pushUpdate(spreadsheetId: string, tx: Transaction, original: Transaction): Promise<boolean> {
  const rowNumber = await findRow(spreadsheetId, original)
  if (!rowNumber) return false
  await updateTransaction(spreadsheetId, { ...tx, rowNumber })
  return true
}

/** Sends one local delete. A row that is already gone counts as done. */
export async function pushDelete(spreadsheetId: string, original: Transaction): Promise<void> {
  const rowNumber = await findRow(spreadsheetId, original)
  if (rowNumber) await deleteTransaction(spreadsheetId, { ...original, rowNumber })
}

export async function updateTransaction(
  spreadsheetId: string,
  tx: Transaction,
): Promise<void> {
  if (!tx.rowNumber) {
    throw new Error('找不到這筆記錄在試算表中的列，請重新整理後再試。')
  }
  const range = `${SHEET_NAME}!A${tx.rowNumber}:L${tx.rowNumber}`
  await api(
    `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [toRow({ ...tx, createdAt: tx.createdAt || nowISO() })],
      }),
    },
  )
}

async function sheetIdOf(spreadsheetId: string): Promise<number> {
  const meta = await api<SpreadsheetResource>(
    `${SHEETS}/${spreadsheetId}?fields=sheets.properties.title,sheets.properties.sheetId`,
  )
  const sheet = (meta.sheets || []).find((s) => s.properties?.title === SHEET_NAME)
  const id = sheet?.properties?.sheetId
  if (id === undefined) throw new Error(`找不到工作表「${SHEET_NAME}」`)
  return id
}

export async function deleteTransaction(spreadsheetId: string, tx: Transaction): Promise<void> {
  if (!tx.rowNumber) {
    throw new Error('找不到這筆記錄在試算表中的列，請重新整理後再試。')
  }
  const sid = await sheetIdOf(spreadsheetId)
  await api(`${SHEETS}/${spreadsheetId}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId: sid,
              dimension: 'ROWS',
              startIndex: tx.rowNumber - 1,
              endIndex: tx.rowNumber,
            },
          },
        },
      ],
    }),
  })
}
