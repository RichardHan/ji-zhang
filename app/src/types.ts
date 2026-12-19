export type TxType = '支出' | '收入'

export type AiProviderId = 'auto' | 'local' | 'nano' | 'openrouter'

/** Default is auto-free: pick a live free OpenRouter model. Manual is an opt-in override. */
export type ModelSelectionMode = 'auto-free' | 'manual'

export type LocalModelId = 'gemma-4-e2b'

export interface Transaction {
  id: string
  date: string
  amount: number
  category: string
  account: string
  note: string
  type: TxType
  createdAt: string
  rowNumber?: number
  /** Where the record came from (ReviewSource kind); empty on rows written before 2026-12. */
  source?: string
  /** HH:MM (Taipei) of the charge when known, e.g. from a push notification. */
  time?: string
  /** Taiwan e-invoice number linked to this record. */
  invoiceNumber?: string
}

export interface DraftTransaction {
  date: string
  amount: number
  category: string
  account: string
  note: string
  type: TxType
}

export interface ReviewSource {
  kind: 'location' | 'manual' | 'video' | 'ai-text' | 'voice' | 'photo' | 'invoice' | 'mail-invoice' | 'mail-card' | 'notification'
  notice?: string
  modelUsed?: string
  mailDetail?: string
  invoiceNumber?: string
  eventId?: string
  /** HH:MM (Taipei) of the charge when known. */
  time?: string
  /** Confirming fills this invoice into an already booked charge instead of adding a row. */
  linkTo?: InvoiceLink
}

export interface InvoiceLink { transactionId: string; date: string; amount: number; note: string }

export interface PendingBatch {
  id: string
  book: string
  source: ReviewSource['kind']
  notice?: string
  modelUsed?: string
  drafts: DraftTransaction[]
  mailDetail?: string
  invoiceNumber?: string
  time?: string
  linkTo?: InvoiceLink
  submitted?: true
}

export interface UserProfile {
  email: string
  name: string
  imageUrl: string
}

export interface AppSettings {
  openRouterKey: string
  aiProvider: AiProviderId
  textModelMode: ModelSelectionMode
  visionModelMode: ModelSelectionMode
  model: string
  visionModel: string
  localModelId: LocalModelId
  wifiOnlyDownload: boolean
  enableNanoFallback: boolean
  paidFailureFallbackToFree: boolean
  spreadsheetId: string
  spreadsheetUrl: string
}
