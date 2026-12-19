import { computed, reactive, ref } from 'vue'
import { currentMonth, monthKey } from '../dates'
import {
  googleConfigError,
  isGoogleSignedIn,
  signInWithGoogle,
  signOutGoogle,
} from '../google/auth'
import {
  commitTransactionBatch,
  createSpreadsheet,
  deleteTransaction,
  ensureSheet,
  listTransactions,
  hasTransactionBatch,
  parseSpreadsheetId,
  spreadsheetUrl,
  updateTransaction,
} from '../google/sheets'
import { missingDraftFields } from '../review'
import { storage } from '../storage'
import { normalizeAutoSourceOrder, type AutoAiSource } from '../ai/source-order'
import type {
  AiProviderId,
  DraftTransaction,
  PendingBatch,
  ReviewSource,
  LocalModelId,
  ModelSelectionMode,
  Transaction,
  UserProfile,
} from '../types'

interface AppState {
  ready: boolean
  loading: boolean
  error: string
  profile: UserProfile | null
  signedIn: boolean
  spreadsheetId: string
  spreadsheetUrl: string
  openRouterKey: string
  aiProvider: AiProviderId
  autoSourceOrder: AutoAiSource[]
  textModelMode: ModelSelectionMode
  visionModelMode: ModelSelectionMode
  model: string
  visionModel: string
  localModelId: LocalModelId
  wifiOnlyDownload: boolean
  enableNanoFallback: boolean
  paidFailureFallbackToFree: boolean
  transactions: Transaction[]
  selectedMonth: string
}

function createAppStore() {
  const state = reactive<AppState>({
    ready: false,
    loading: false,
    error: '',
    profile: null,
    signedIn: false,
    spreadsheetId: '',
    spreadsheetUrl: '',
    openRouterKey: '',
    aiProvider: 'auto',
    autoSourceOrder: normalizeAutoSourceOrder(null),
    textModelMode: 'auto-free',
    visionModelMode: 'auto-free',
    model: '',
    visionModel: '',
    localModelId: 'gemma-4-e2b',
    wifiOnlyDownload: true,
    enableNanoFallback: true,
    paidFailureFallbackToFree: true,
    transactions: [],
    selectedMonth: currentMonth(),
  })

  const configError = computed(() => googleConfigError())
  const hasSheet = computed(() => state.spreadsheetId.length > 0)
  const monthTransactions = computed(() =>
    state.transactions.filter((t) => monthKey(t.date) === state.selectedMonth),
  )

  const receiptPreviews = reactive(new Map<string, string>())
  const queued = ref<PendingBatch[]>([])
  const reviewBusy = ref(false)
  const reviewError = ref('')
  const listedBook = ref<string | null>(null)
  const reviewBook = computed(() => {
    const email = state.profile?.email.trim().toLowerCase()
    return state.signedIn && email && state.spreadsheetId
      ? JSON.stringify([email, state.spreadsheetId])
      : null
  })
  const pendingBatches = computed(() => queued.value.filter((batch) => batch.book === reviewBook.value))
  const reviewTransactions = computed(() => listedBook.value === reviewBook.value ? state.transactions : [])

  async function persistQueue(next: PendingBatch[]): Promise<void> {
    await storage.setPendingBatches(next)
    queued.value = next
    for (const id of receiptPreviews.keys()) {
      if (!next.some((batch) => batch.id === id)) receiptPreviews.delete(id)
    }
  }

  async function changeQueue<T>(book: string | null, run: (book: string) => Promise<T>): Promise<T> {
    if (!book || book !== reviewBook.value) throw new Error('帳號或試算表已變更，請重新開始。')
    if (reviewError.value) throw new Error(reviewError.value)
    if (reviewBusy.value || state.loading) throw new Error('處理中，請稍候。')
    reviewBusy.value = true
    try {
      return await run(book)
    } finally {
      reviewBusy.value = false
    }
  }

  function checkReviewIdle(): void {
    if (reviewBusy.value) throw new Error('正在處理待確認記錄，請稍候。')
  }

  async function sourceBatchId(kind: ReviewSource['kind'], eventId: string): Promise<string> {
    const bytes = new TextEncoder().encode(JSON.stringify([kind, eventId]))
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
  }

  async function invoiceDuplicate(id: string, book: string, item = '這張發票'): Promise<string> {
    if (book !== reviewBook.value) return ''
    if (queued.value.some(batch => batch.book === book && batch.id === id)) return '重複匯入：' + item + '已在待確認清單。'
    const booked = reviewTransactions.value.some(tx => tx.id === id + '-1')
    // Offline imports can still be reviewed; confirmation uses the same atomic marker.
    if (booked || await hasTransactionBatch(state.spreadsheetId, id).catch(() => false)) return '重複匯入：' + item + '已入帳。'
    return ''
  }

  async function checkInvoiceImport(eventId: string, book: string): Promise<string> {
    return invoiceDuplicate(await sourceBatchId('invoice', eventId), book)
  }

  async function stageDrafts(
    drafts: DraftTransaction[],
    source: ReviewSource,
    book = reviewBook.value,
  ): Promise<string | undefined> {
    if (drafts.length === 0) return
    return changeQueue(book, async (book) => {
      const kind = source.kind === 'mail-invoice' && source.invoiceNumber ? 'invoice' : source.kind
      const id = source.eventId ? await sourceBatchId(kind, source.eventId) : crypto.randomUUID().replaceAll('-', '')
      if ((kind === 'invoice' || kind === 'mail-invoice' || kind === 'mail-card' || kind === 'notification') && source.eventId) {
        const duplicate = await invoiceDuplicate(id, book, kind === 'invoice' ? '這張發票' : kind === 'notification' ? '這則通知' : '這封郵件')
        if (duplicate) throw new Error(duplicate)
      }
      if (queued.value.some(batch => batch.book === book && batch.id === id)) return id
      await persistQueue([
        ...queued.value,
        { id, book, source: source.kind, notice: source.notice, mailDetail: source.mailDetail, invoiceNumber: source.invoiceNumber, modelUsed: source.modelUsed,
          ...(source.time ? { time: source.time } : {}), ...(source.linkTo ? { linkTo: { ...source.linkTo } } : {}),
          drafts: drafts.map((draft) => ({ ...draft })) },
      ])
      return id
    })
  }

  function pendingBatch(id: string): PendingBatch {
    const batch = pendingBatches.value.find((item) => item.id === id)
    if (!batch) throw new Error('找不到這批待確認記錄。')
    return batch
  }

  function replaceBatch(batch: PendingBatch, replacement?: PendingBatch): Promise<void> {
    return persistQueue(replacement
      ? queued.value.map((item) => item === batch ? replacement : item)
      : queued.value.filter((item) => item !== batch))
  }

  async function editPendingDraft(id: string, index: number, draft?: DraftTransaction): Promise<void> {
    await changeQueue(reviewBook.value, async () => {
      const batch = pendingBatch(id)
      if (batch.submitted || !batch.drafts[index]) throw new Error('這筆記錄已無法修改。')
      const drafts = batch.drafts.slice()
      if (draft) drafts[index] = { ...draft }
      else drafts.splice(index, 1)
      await replaceBatch(batch, drafts.length ? { ...batch, drafts } : undefined)
    })
  }

  /**
   * An e-invoice arrived for a charge still in 待確認: the invoice's merchant and number
   * replace the notification's, the payment method and time stay. The user still confirms.
   */
  async function attachInvoiceToPending(
    id: string,
    invoice: { number: string; seller: string; detail?: string },
  ): Promise<void> {
    await changeQueue(reviewBook.value, async () => {
      const batch = pendingBatch(id)
      if (batch.submitted || batch.drafts.length !== 1) throw new Error('這筆通知已無法合併發票。')
      if (batch.invoiceNumber) throw new Error('這筆通知已經有發票。')
      const drafts = [{ ...batch.drafts[0], note: invoice.seller.trim() || batch.drafts[0].note }]
      const notice = ['已和電子發票 ' + invoice.number + ' 合併，商家改用發票上的名稱。', batch.notice].filter(Boolean).join('\n')
      const mailDetail = [batch.mailDetail, invoice.detail].filter(Boolean).join('\n')
      await replaceBatch(batch, { ...batch, drafts, invoiceNumber: invoice.number, notice, mailDetail })
    })
  }

  async function discardPendingBatch(id: string): Promise<void> {
    await changeQueue(reviewBook.value, async () => replaceBatch(pendingBatch(id)))
  }

  async function hydrate(): Promise<void> {
    state.error = ''
    reviewError.value = ''
    // Local Preferences reads are independent; start them together instead of
    // 16+ sequential round-trips before the first frame can paint.
    const pendingResult = storage.getPendingBatches().then(
      (batches) => ({ batches, error: '' as string }),
      () => ({
        batches: [] as PendingBatch[],
        error: '無法讀取裝置上的待確認清單，未覆蓋現有資料。',
      }),
    )
    const [
      openRouterKey,
      aiProvider,
      autoSourceOrder,
      textModelMode,
      visionModelMode,
      model,
      visionModel,
      localModelId,
      wifiOnlyDownload,
      enableNanoFallback,
      paidFailureFallbackToFree,
      spreadsheetId,
      spreadsheetUrl,
      email,
      name,
      imageUrl,
      pending,
    ] = await Promise.all([
      storage.getOpenRouterKey(),
      storage.getAiProvider(),
      storage.getAutoSourceOrder(),
      storage.getTextModelMode(),
      storage.getVisionModelMode(),
      storage.getModel(),
      storage.getVisionModel(),
      storage.getLocalModelId(),
      storage.getWifiOnlyDownload(),
      storage.getEnableNanoFallback(),
      storage.getPaidFailureFallbackToFree(),
      storage.getSpreadsheetId(),
      storage.getSpreadsheetUrl(),
      storage.getEmail(),
      storage.getName(),
      storage.getImageUrl(),
      pendingResult,
    ])
    state.openRouterKey = openRouterKey
    state.aiProvider = aiProvider
    state.autoSourceOrder = autoSourceOrder
    state.textModelMode = textModelMode
    state.visionModelMode = visionModelMode
    state.model = model
    state.visionModel = visionModel
    state.localModelId = localModelId
    state.wifiOnlyDownload = wifiOnlyDownload
    state.enableNanoFallback = enableNanoFallback
    state.paidFailureFallbackToFree = paidFailureFallbackToFree
    state.spreadsheetId = spreadsheetId
    state.spreadsheetUrl = spreadsheetUrl
    state.profile = email ? { email, name, imageUrl } : null
    // Cached email is the optimistic signed-in hint so routing can skip the
    // setup page without waiting for the live Google session check.
    state.signedIn = Boolean(email)
    reviewError.value = pending.error
    if (!pending.error) queued.value = pending.batches
    state.ready = true

    const signedIn = await isGoogleSignedIn()
    state.signedIn = signedIn
    if (signedIn && state.spreadsheetId) {
      try {
        await refreshTransactions()
      } catch (err) {
        state.error = err instanceof Error ? err.message : String(err)
      }
    } else if (!signedIn) {
      state.transactions = []
      listedBook.value = null
    }
  }

  async function signIn(): Promise<void> {
    state.loading = true
    state.error = ''
    try {
      state.profile = await signInWithGoogle()
      state.signedIn = true
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      state.loading = false
    }
  }

  async function createBook(): Promise<void> {
    checkReviewIdle()
    state.loading = true
    state.error = ''
    try {
      const created = await createSpreadsheet()
      state.spreadsheetId = created.id
      state.spreadsheetUrl = created.url
      await storage.setSpreadsheetId(created.id)
      await storage.setSpreadsheetUrl(created.url)
      await refreshTransactions()
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      state.loading = false
    }
  }

  async function connectSheet(input: string): Promise<void> {
    checkReviewIdle()
    const id = parseSpreadsheetId(input)
    if (!id) {
      throw new Error('請貼上 Google 試算表連結或試算表 ID。')
    }
    state.loading = true
    state.error = ''
    try {
      await ensureSheet(id)
      state.spreadsheetId = id
      state.spreadsheetUrl = spreadsheetUrl(id)
      await storage.setSpreadsheetId(id)
      await storage.setSpreadsheetUrl(spreadsheetUrl(id))
      await refreshTransactions()
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      state.loading = false
    }
  }

  async function changeSheet(input?: string): Promise<void> {
    if (input && input.trim()) {
      await connectSheet(input)
      return
    }
    await createBook()
  }

  async function refreshTransactions(): Promise<void> {
    const book = reviewBook.value
    const id = state.spreadsheetId
    if (!id) {
      state.transactions = []
      return
    }
    state.loading = true
    try {
      const transactions = await listTransactions(id)
      if (book === reviewBook.value && id === state.spreadsheetId && state.signedIn) {
        state.transactions = transactions
        listedBook.value = book
      }
    } finally {
      state.loading = false
    }
  }

  async function confirmPendingBatch(id: string) {
    return changeQueue(reviewBook.value, async () => {
      const batch = pendingBatch(id)
      if (batch.drafts.some((draft) => missingDraftFields(draft, batch.source).length)) {
        throw new Error('請先補齊待確認欄位。')
      }
      if (batch.linkTo) return linkInvoiceBatch(batch)
      // Persist the intent before the write; retries after a restart use the same batch and payload.
      if (!batch.submitted) await replaceBatch(batch, { ...batch, submitted: true })
      const result = await commitTransactionBatch(state.spreadsheetId, batch)
      const warnings: string[] = []
      try {
        await replaceBatch(pendingBatch(id))
      } catch {
        warnings.push('已入帳，但未能清除這台裝置的待確認項目；再次確認不會重複寫入。')
      }
      try {
        await refreshTransactions()
      } catch {
        warnings.push('已入帳，但無法更新明細；請稍後重新整理。')
      }
      return { result, count: batch.drafts.length, warnings }
    })
  }

  // Fill the invoice into the booked charge; no new row, so the ledger keeps one record.
  async function linkInvoiceBatch(batch: PendingBatch) {
    const link = batch.linkTo!
    const draft = batch.drafts[0]
    await refreshTransactions()
    const tx = state.transactions.find((item) => item.id === link.transactionId)
    if (!tx) throw new Error('找不到要合併的那筆交易，可能已刪除。請略過或改成新增。')
    if (tx.invoiceNumber && tx.invoiceNumber !== batch.invoiceNumber) throw new Error('那筆交易已經有另一張發票。')
    if (tx.amount !== link.amount || tx.date !== link.date) throw new Error('那筆交易的日期或金額已經改過，請重新匯入發票再比對。')
    await updateTransaction(state.spreadsheetId, { ...tx, note: draft.note.trim() || tx.note, invoiceNumber: batch.invoiceNumber })
    const warnings: string[] = []
    try {
      await replaceBatch(pendingBatch(batch.id))
    } catch {
      warnings.push('已補上發票，但未能清除這台裝置的待確認項目；再次確認不會重複寫入。')
    }
    try {
      await refreshTransactions()
    } catch {
      warnings.push('已補上發票，但無法更新明細；請稍後重新整理。')
    }
    return { result: 'linked' as const, count: 1, warnings }
  }

  async function saveTransaction(tx: Transaction): Promise<void> {
    if (!state.spreadsheetId) throw new Error('還沒有選擇試算表。')
    state.loading = true
    state.error = ''
    try {
      await updateTransaction(state.spreadsheetId, tx)
      await refreshTransactions()
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      state.loading = false
    }
  }

  async function removeTransaction(tx: Transaction): Promise<void> {
    if (!state.spreadsheetId) throw new Error('還沒有選擇試算表。')
    state.loading = true
    state.error = ''
    try {
      await deleteTransaction(state.spreadsheetId, tx)
      await refreshTransactions()
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      state.loading = false
    }
  }

  async function saveSettings(next: {
    openRouterKey?: string
    aiProvider?: AiProviderId
    autoSourceOrder?: readonly AutoAiSource[]
    textModelMode?: ModelSelectionMode
    visionModelMode?: ModelSelectionMode
    model?: string
    visionModel?: string
    localModelId?: LocalModelId
    wifiOnlyDownload?: boolean
    enableNanoFallback?: boolean
    paidFailureFallbackToFree?: boolean
  }): Promise<void> {
    if (next.openRouterKey !== undefined) {
      state.openRouterKey = next.openRouterKey
      await storage.setOpenRouterKey(next.openRouterKey)
    }
    if (next.aiProvider !== undefined) {
      state.aiProvider = next.aiProvider
      await storage.setAiProvider(next.aiProvider)
    }
    if (next.autoSourceOrder !== undefined) {
      const order = normalizeAutoSourceOrder(next.autoSourceOrder)
      await storage.setAutoSourceOrder(order)
      state.autoSourceOrder = order
    }
    if (next.textModelMode !== undefined) {
      state.textModelMode = next.textModelMode
      await storage.setTextModelMode(next.textModelMode)
    }
    if (next.visionModelMode !== undefined) {
      state.visionModelMode = next.visionModelMode
      await storage.setVisionModelMode(next.visionModelMode)
    }
    if (next.model !== undefined) {
      state.model = next.model
      await storage.setModel(next.model)
    }
    if (next.visionModel !== undefined) {
      state.visionModel = next.visionModel
      await storage.setVisionModel(next.visionModel)
    }
    if (next.localModelId !== undefined) {
      state.localModelId = next.localModelId
      await storage.setLocalModelId(next.localModelId)
    }
    if (next.wifiOnlyDownload !== undefined) {
      state.wifiOnlyDownload = next.wifiOnlyDownload
      await storage.setWifiOnlyDownload(next.wifiOnlyDownload)
    }
    if (next.enableNanoFallback !== undefined) {
      state.enableNanoFallback = next.enableNanoFallback
      await storage.setEnableNanoFallback(next.enableNanoFallback)
    }
    if (next.paidFailureFallbackToFree !== undefined) {
      state.paidFailureFallbackToFree = next.paidFailureFallbackToFree
      await storage.setPaidFailureFallbackToFree(next.paidFailureFallbackToFree)
    }
  }

  function aiSettings() {
    return {
      apiKey: state.openRouterKey,
      aiProvider: state.aiProvider,
      autoSourceOrder: state.autoSourceOrder,
      textModelMode: state.textModelMode,
      visionModelMode: state.visionModelMode,
      textModel: state.model,
      visionModel: state.visionModel,
      localModelId: state.localModelId,
      enableNanoFallback: state.enableNanoFallback,
      paidFailureFallbackToFree: state.paidFailureFallbackToFree,
    }
  }

  async function signOut(): Promise<void> {
    checkReviewIdle()
    state.loading = true
    try {
      await signOutGoogle()
      receiptPreviews.clear()
      state.signedIn = false
      state.profile = null
      state.transactions = []
      listedBook.value = null
    } finally {
      state.loading = false
    }
  }

  async function disconnectSheet(): Promise<void> {
    checkReviewIdle()
    state.spreadsheetId = ''
    state.spreadsheetUrl = ''
    state.transactions = []
    await storage.clearSpreadsheet()
  }

  return {
    state,
    configError,
    hasSheet,
    monthTransactions,
    hydrate,
    signIn,
    createBook,
    connectSheet,
    changeSheet,
    refreshTransactions,
    receiptPreviews,
    reviewBook,
    reviewBusy,
    reviewError,
    pendingBatches,
    reviewTransactions,
    checkInvoiceImport,
    stageDrafts,
    attachInvoiceToPending,
    editPendingDraft,
    discardPendingBatch,
    confirmPendingBatch,
    saveTransaction,
    removeTransaction,
    saveSettings,
    aiSettings,
    signOut,
    disconnectSheet,
  }
}

export type AppStore = ReturnType<typeof createAppStore>

let singleton: AppStore | null = null

export function useApp(): AppStore {
  if (!singleton) singleton = createAppStore()
  return singleton
}
