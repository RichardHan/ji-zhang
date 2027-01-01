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
  /** Apps whose push notifications announced this charge, joined with "、". */
  notifiedBy?: string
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
  /** Token of the original receipt photo kept on the phone (拍照記帳). */
  receipt?: string
}

/** One push notification folded into a pending record (several apps can announce one charge). */
export interface NotificationSeen {
  /** Native capture id (hash of package, text and posting minute). */
  id: string
  packageName: string
  /** Display name of the app, e.g. 街口支付. */
  app: string
  /** Epoch milliseconds when Android posted it. */
  postedAt: number
  /** Amount, currency and direction; '' when no amount was read (never merged). */
  charge: string
  merchant: string
  fingerprint: string
  /** How the amount was read: by the on-phone rules or by the AI retry. Missing on older records. */
  parsedBy?: 'rule' | 'ai'
  /** Model that answered when parsedBy is 'ai'. */
  model?: string
}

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
  /** Push notifications behind this record, earliest first (source 'notification' only). */
  notifications?: NotificationSeen[]
  /** Token of the original receipt photo kept on the phone until this batch is confirmed or discarded. */
  receipt?: string
  /** SHA-256 of screenshots folded into this record (分享截圖), so sharing one again adds nothing. */
  screenshots?: string[]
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
