import { computed, reactive, ref } from 'vue'
import { currentMonth, monthKey, nowISO } from '../dates'
import { App as CapacitorApp } from '@capacitor/app'
import {
  googleConfigError,
  isGoogleSignedIn,
  restoreGoogleSession,
  signInWithGoogle,
  signOutGoogle,
} from '../google/auth'
import {
  appendTransactions,
  batchTransactions,
  createSpreadsheet,
  ensureSheet,
  findPreviousSpreadsheet,
  listTransactions,
  hasTransactionBatch,
  parseSpreadsheetId,
  pushDelete,
  pushUpdate,
  spreadsheetUrl,
} from '../google/sheets'
import {
  addLocal,
  deleteLocal,
  mergePulled,
  outboxCount,
  updateLocal,
  type Ledger,
  type OutboxOp,
} from '../ledger'
import { missingDraftFields } from '../review'
import { planScreenshot } from '../screenshot'
import {
  notificationSourcesDetail,
  notifiedBy,
  planNotification,
  taipeiClock,
  type NotificationPlan,
} from '../notificationDedupe'
import { storage } from '../storage'
import { addNotificationLog } from '../notificationLog'
import { checkBudgetAlerts } from '../budgetAlert'
import { receiptArchive } from '../receiptArchive'
import { batchIdOf } from '../csvExport'
import { normalizeAutoSourceOrder, type AutoAiSource } from '../ai/source-order'
import type {
  AiProviderId,
  DraftTransaction,
  PendingBatch,
  ReviewSource,
  LocalModelId,
  ModelSelectionMode,
  NotificationSeen,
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
  /** Confirmed batches whose original receipt photo is kept on this phone: batch id -> URL. */
  const receiptFiles = reactive(new Map<string, string>())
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

  // ── Local-first ledger (ledger.ts) ─────────────────────────────────────────────
  // Booked entries, edits and deletes are saved on the phone first and show at once; the outbox is
  // sent to the Google Sheet in the background (after each change, when the app opens or comes back,
  // and every few minutes). The sheet is read to seed a phone that has no copy yet, or on request.
  const sync = reactive({ pending: 0, syncing: false, error: '', syncedAt: '', pulledAt: '' })
  const ledgers = new Map<string, Ledger>()
  let ledgerLock: Promise<unknown> = Promise.resolve()
  let sending: OutboxOp | undefined
  let syncRun: Promise<void> | null = null
  let syncTimer: ReturnType<typeof setTimeout> | undefined

  async function openLedger(book: string): Promise<Ledger> {
    const cached = ledgers.get(book)
    if (cached) return cached
    const loaded = await storage.getLedger(book)
    if (!ledgers.has(book)) ledgers.set(book, loaded)
    return ledgers.get(book)!
  }

  /** Forgets the in-memory copies so the next read comes from storage (tests, and after storage was cleared). */
  function resetLedgerCache(): void {
    ledgers.clear()
  }

  /** Runs one change to a sheet's local ledger at a time and saves it before the next. */
  function withLedger(book: string, change: (ledger: Ledger) => Ledger): Promise<Ledger> {
    const run = ledgerLock.then(async () => {
      const next = change(await openLedger(book))
      await storage.setLedger(next)
      ledgers.set(book, next)
      return next
    })
    ledgerLock = run.catch(() => undefined)
    return run
  }

  function showLedger(ledger: Ledger, book: string | null): void {
    if (ledger.book !== state.spreadsheetId) return
    sync.pending = outboxCount(ledger)
    sync.syncedAt = ledger.syncedAt
    sync.pulledAt = ledger.pulledAt
    if (book !== reviewBook.value) return
    state.transactions = ledger.transactions
    listedBook.value = book
  }

  async function pushOp(book: string, op: OutboxOp): Promise<void> {
    if (op.kind === 'append') await appendTransactions(book, op.batchId, op.txs)
    else if (op.kind === 'update') await pushUpdate(book, op.tx, op.original)
    else await pushDelete(book, op.original)
  }

  async function runSync(): Promise<void> {
    const book = state.spreadsheetId
    if (!book || !state.signedIn) return
    if ((await openLedger(book)).outbox.length === 0) return
    sync.syncing = true
    try {
      for (;;) {
        const op = (await openLedger(book)).outbox[0]
        if (!op) break
        sending = op
        await pushOp(book, op)
        const next = await withLedger(book, (ledger) => ({
          ...ledger,
          outbox: ledger.outbox.filter((item) => item !== op),
          syncedAt: ledger.outbox.length === 1 ? nowISO() : ledger.syncedAt,
        }))
        sending = undefined
        showLedger(next, reviewBook.value)
      }
      if (book === state.spreadsheetId) sync.error = ''
    } catch (err) {
      if (book === state.spreadsheetId) sync.error = err instanceof Error ? err.message : String(err)
    } finally {
      sending = undefined
      sync.syncing = false
    }
  }

  /** Sends everything waiting to the sheet. Never throws; a failure stays in sync.error for the next try. */
  function syncNow(): Promise<void> {
    if (syncTimer) {
      clearTimeout(syncTimer)
      syncTimer = undefined
    }
    if (!syncRun) syncRun = runSync().finally(() => { syncRun = null })
    return syncRun
  }

  function scheduleSync(delay = 1500): void {
    if (syncTimer) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      syncTimer = undefined
      void syncNow()
    }, delay)
  }

  /** Sync when the app comes back to the screen and every few minutes while it is open. */
  function startAutoSync(): () => void {
    const timer = setInterval(() => { void syncNow() }, 5 * 60 * 1000)
    let listener: { remove: () => Promise<void> } | undefined
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => { if (isActive) void syncNow() })
      .then((handle) => { listener = handle })
      .catch(() => undefined)
    return () => {
      clearInterval(timer)
      void listener?.remove()
    }
  }

  /** Reads the sheet again (edits made in Google Sheets) and keeps what this phone has not sent yet. */
  async function reloadFromSheet(): Promise<void> {
    const book = reviewBook.value
    const id = state.spreadsheetId
    if (!id) throw new Error('還沒有選擇試算表。')
    if (!state.signedIn) throw new Error('請先用 Google 登入。')
    state.loading = true
    try {
      const pulled = await listTransactions(id)
      const next = await withLedger(id, (ledger) => mergePulled(ledger, pulled, nowISO()))
      showLedger(next, book)
      void checkBudgetAlerts(next.transactions, currentMonth()).catch(() => {})
    } finally {
      state.loading = false
    }
    scheduleSync(0)
  }

  async function persistQueue(next: PendingBatch[]): Promise<void> {
    await storage.setPendingBatches(next)
    const dropped = queued.value.filter((batch) => batch.receipt && !next.some((item) => item.receipt === batch.receipt))
    queued.value = next
    for (const id of receiptPreviews.keys()) {
      if (!next.some((batch) => batch.id === id)) receiptPreviews.delete(id)
    }
    // Discarded records lose their pending original; a confirmed one was moved before this.
    for (const batch of dropped) void receiptArchive.discard(batch.receipt!).catch(() => undefined)
  }

  /** Reloads which confirmed records have an original photo, and pending photos after a restart. */
  async function loadReceipts(): Promise<void> {
    if (!receiptArchive.available) return
    const { kept, pending } = await receiptArchive.list()
    receiptFiles.clear()
    for (const [id, url] of kept) receiptFiles.set(id, url)
    for (const batch of queued.value) {
      const url = batch.receipt ? pending.get(batch.receipt) : undefined
      if (url && !receiptPreviews.has(batch.id)) receiptPreviews.set(batch.id, url)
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
        { id, book, source: source.kind, notice: source.notice, mailDetail: source.mailDetail, invoiceNumber: source.invoiceNumber, modelUsed: source.modelUsed, receipt: source.receipt, drafts: drafts.map((draft) => ({ ...draft })) },
      ])
      return id
    })
  }

  /**
   * Stage one push notification. When another app already announced the same charge (same
   * amount within 10 minutes, see notificationDedupe.ts) it is folded into that pending
   * record instead of adding a second one; ambiguous cases become their own record with a
   * notice. Returns what happened; throws 重複匯入 when this notification was already handled.
   */
  async function stageNotification(
    draft: DraftTransaction,
    seen: NotificationSeen,
    extra: { notice?: string; modelUsed?: string } = {},
    book = reviewBook.value,
  ): Promise<'added' | 'merged' | 'repeat'> {
    return changeQueue(book, async (book) => {
      const id = await sourceBatchId('notification', seen.id)
      const duplicate = await invoiceDuplicate(id, book, '這則通知')
      if (duplicate) throw new Error(duplicate)
      const mine = queued.value.filter(batch => batch.book === book)
      if (mine.some(batch => batch.id === id)) return 'repeat'
      const plan: NotificationPlan = planNotification({ draft, seen }, mine, reviewTransactions.value)
      if (plan.action === 'merge') {
        const target = mine.find(batch => batch.id === plan.batchId)!
        if (plan.repeat && plan.notifications === target.notifications) return 'repeat'
        let notice = target.notice ?? ''
        if (!plan.repeat) {
          const rest = notice.replace(/^已把 \d+ 則推播合併成這一筆[^\n]*?。\s*/, '')
          notice = ['已把 ' + plan.notifications.length + ' 則推播合併成這一筆（同金額、10 分鐘內、不同 App）。',
            plan.draft.note ? rest.replace('沒有讀到商家，請補上備註。', '').trim() : rest].filter(Boolean).join(' ')
        }
        await replaceBatch(target, {
          ...target,
          drafts: [{ ...plan.draft }],
          notifications: plan.notifications,
          time: taipeiClock(plan.notifications[0].postedAt),
          mailDetail: notificationSourcesDetail(plan.notifications),
          notice: notice || undefined,
        })
        if (!plan.repeat) {
          void addNotificationLog(notifiedBy(plan.notifications).replace(/、/g, '＋'),
            '已合併成一筆' + (plan.draft.amount ? ' $' + plan.draft.amount.toLocaleString('en-US') : '') + (plan.draft.note ? ' ' + plan.draft.note : ''))
        }
        return plan.repeat ? 'repeat' : 'merged'
      }
      const notice = [plan.notice, extra.notice].filter(Boolean).join('\n')
      await persistQueue([
        ...queued.value,
        {
          id, book, source: 'notification', drafts: [{ ...draft }],
          notice: notice || undefined, modelUsed: extra.modelUsed,
          mailDetail: notificationSourcesDetail([seen]), time: taipeiClock(seen.postedAt), notifications: [seen],
        },
      ])
      return 'added'
    })
  }

  /**
   * Stage what one shared screenshot read as (分享截圖自動記帳). The same screenshot shared again
   * adds nothing; a charge already captured from a push notification gets the screenshot folded
   * into that record (see screenshot.ts planScreenshot); anything uncertain is its own record
   * with a notice. The original image follows the record like 拍照記帳.
   */
  async function stageScreenshot(
    drafts: DraftTransaction[],
    extra: { notices?: (string | undefined)[]; modelUsed?: string; receipt?: string; sha256?: string },
    book = reviewBook.value,
  ): Promise<{ result: 'added' | 'merged' | 'repeat'; id: string }> {
    // A failed import keeps its original for a retry; app start prunes the ones never staged.
    const discardOriginal = () => { if (extra.receipt) void receiptArchive.discard(extra.receipt).catch(() => undefined) }
    return changeQueue(book, async (book) => {
      if (!drafts.length) throw new Error('這張截圖沒有讀到交易。')
      const sha = extra.sha256 && /^[0-9a-f]{64}$/.test(extra.sha256) ? extra.sha256 : undefined
      const id = sha ? await sourceBatchId('photo', 'screenshot:' + sha) : crypto.randomUUID().replaceAll('-', '')
      const mine = queued.value.filter(batch => batch.book === book)
      const folded = sha ? mine.find(batch => batch.id === id || batch.screenshots?.includes(sha)) : undefined
      if (folded) {
        discardOriginal()
        return { result: 'repeat' as const, id: folded.id }
      }
      if (sha) {
        const duplicate = await invoiceDuplicate(id, book, '這張截圖')
        if (duplicate) throw new Error(duplicate)
      }
      const notices = (extra.notices ?? []).map(item => item ?? '')
      if (drafts.length === 1) {
        const plan = planScreenshot(drafts[0], mine, reviewTransactions.value)
        if (plan.action === 'merge') {
          const target = mine.find(batch => batch.id === plan.batchId)!
          const before = target.notice ?? ''
          const rest = (plan.draft.note ? before.replace(/沒有讀到商家，請補上備註。\s*/, '') : before).trim()
          const notice = ['已把分享的截圖合併到這筆推播記錄（同一天、同金額）。', rest].filter(Boolean).join('\n')
          const keepOriginal = !target.receipt && extra.receipt
          if (!keepOriginal) discardOriginal()
          await replaceBatch(target, {
            ...target,
            drafts: [{ ...plan.draft }],
            notice,
            receipt: target.receipt ?? extra.receipt,
            screenshots: sha ? [...(target.screenshots ?? []), sha] : target.screenshots,
          })
          return { result: 'merged' as const, id: target.id }
        }
        if (plan.notice) notices.push(plan.notice)
      } else {
        for (const draft of drafts) {
          const plan = planScreenshot(draft, mine, reviewTransactions.value)
          if (plan.action === 'new' && plan.notice) notices.push(plan.notice)
          else if (plan.action === 'merge') notices.push('「' + (draft.note || draft.amount) + '」可能已有推播記錄，若重複請刪掉這一列。')
        }
      }
      const notice = [...new Set(notices.filter(Boolean))].join('\n')
      await persistQueue([
        ...queued.value,
        {
          id, book, source: 'photo', drafts: drafts.map(draft => ({ ...draft })),
          notice: notice || undefined, modelUsed: extra.modelUsed, receipt: extra.receipt,
          screenshots: sha ? [sha] : undefined,
        },
      ])
      return { result: 'added' as const, id }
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
   * 語音補充 / 拍照補充: replaces one pending draft with the filled-in version. A photo taken
   * for a record that has none yet becomes its original (kept on the phone, confirmed with the
   * record); a record that already has one keeps it and the new photo is dropped.
   */
  async function supplementPendingDraft(
    id: string,
    index: number,
    draft: DraftTransaction,
    photo?: { original?: string; preview?: string },
  ): Promise<void> {
    let drop = photo?.original
    try {
      await changeQueue(reviewBook.value, async () => {
        const batch = pendingBatch(id)
        if (batch.submitted || !batch.drafts[index]) throw new Error('這筆記錄已無法修改。')
        const drafts = batch.drafts.slice()
        drafts[index] = { ...draft }
        const keep = photo?.original && !batch.receipt ? photo.original : undefined
        await replaceBatch(batch, { ...batch, drafts, receipt: batch.receipt ?? keep })
        if (keep) {
          drop = undefined
          if (photo?.preview) receiptPreviews.set(id, photo.preview)
        }
      })
    } finally {
      if (drop) void receiptArchive.discard(drop).catch(() => undefined)
    }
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
    if (!pending.error && receiptArchive.available) {
      // Drop originals left by records that no longer exist, then show the rest again.
      void receiptArchive.prune(pending.batches.flatMap((batch) => batch.receipt ? [batch.receipt] : []))
        .then(loadReceipts)
        .catch(() => undefined)
    }

    // With a cached account, renew the session silently (see restoreGoogleSession); asking
    // isLoggedIn() first would log out an expired session and block silent sign-in.
    const signedIn = email ? (await restoreGoogleSession()) !== 'signed-out' : await isGoogleSignedIn()
    state.signedIn = signedIn
    if (signedIn && !state.spreadsheetId) await reconnectPreviousBook()
    if (signedIn && state.spreadsheetId) {
      try {
        await refreshTransactions()
      } catch (err) {
        state.error = err instanceof Error ? err.message : String(err)
      }
      void syncNow()
    } else if (!signedIn) {
      state.transactions = []
      listedBook.value = null
    }
  }

  /**
   * After a reinstall the saved sheet can be gone while Google still has the ledger this app made.
   * Reconnect to it quietly; when there is none, or Drive cannot be asked, setup stays as it is.
   */
  async function reconnectPreviousBook(): Promise<void> {
    if (state.spreadsheetId) return
    try {
      const id = await findPreviousSpreadsheet()
      if (!id || state.spreadsheetId) return
      await ensureSheet(id)
      state.spreadsheetId = id
      state.spreadsheetUrl = spreadsheetUrl(id)
      await storage.setSpreadsheetId(id)
      await storage.setSpreadsheetUrl(spreadsheetUrl(id))
    } catch {
      // Not found or not reachable: the user picks a sheet on the setup screen as before.
    }
  }

  async function signIn(): Promise<void> {
    state.loading = true
    state.error = ''
    try {
      state.profile = await signInWithGoogle()
      state.signedIn = true
      if (!state.spreadsheetId) {
        await reconnectPreviousBook()
        if (state.spreadsheetId) await refreshTransactions().catch(() => undefined)
      }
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

  /**
   * Shows the phone's ledger for the current sheet. Only a phone with no copy yet reads the sheet,
   * once; after that the phone's copy is what the app shows.
   */
  async function refreshTransactions(): Promise<void> {
    const book = reviewBook.value
    const id = state.spreadsheetId
    if (!id) {
      state.transactions = []
      return
    }
    let current = await openLedger(id)
    showLedger(current, book)
    if (!current.pulledAt && state.signedIn) {
      state.loading = true
      try {
        const pulled = await listTransactions(id)
        current = await withLedger(id, (ledger) => mergePulled(ledger, pulled, nowISO()))
      } finally {
        state.loading = false
      }
      showLedger(current, book)
    }
    if (book === reviewBook.value && id === state.spreadsheetId && state.signedIn) {
      // Budget reminders are a side effect; a failure must never break loading the ledger.
      void checkBudgetAlerts(current.transactions, currentMonth()).catch(() => {})
    }
  }

  async function confirmPendingBatch(id: string) {
    return changeQueue(reviewBook.value, async (book) => {
      const batch = pendingBatch(id)
      if (batch.drafts.some((draft) => missingDraftFields(draft, batch.source).length)) {
        throw new Error('請先補齊待確認欄位。')
      }
      // Saved on the phone first; the outbox sends it to the sheet under the batch's commit marker,
      // so a retry or a restart never writes it twice.
      let added = 0
      const next = await withLedger(state.spreadsheetId, (ledger) => {
        const result = addLocal(ledger, batch.id, batchTransactions(batch))
        added = result.added
        return result.ledger
      })
      showLedger(next, book)
      const warnings: string[] = []
      if (batch.receipt) {
        try {
          const url = await receiptArchive.keep(batch.receipt, batch.id)
          if (url) receiptFiles.set(batch.id, url)
        } catch {
          warnings.push('已入帳，但收據原圖沒有存好；這筆在明細不會有原圖。')
        }
      }
      try {
        await replaceBatch(pendingBatch(id))
      } catch {
        warnings.push('已入帳，但未能清除這台裝置的待確認項目；再次確認不會重複寫入。')
      }
      if (added) {
        void checkBudgetAlerts(next.transactions, currentMonth()).catch(() => {})
        scheduleSync()
      }
      return { result: added ? 'saved' as const : 'already-written' as const, count: batch.drafts.length, warnings }
    })
  }

  async function saveTransaction(tx: Transaction): Promise<void> {
    if (!state.spreadsheetId) throw new Error('還沒有選擇試算表。')
    state.error = ''
    try {
      const next = await withLedger(state.spreadsheetId, (ledger) => updateLocal(ledger, tx, sending))
      showLedger(next, reviewBook.value)
      scheduleSync()
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
    }
  }

  async function removeTransaction(tx: Transaction): Promise<void> {
    if (!state.spreadsheetId) throw new Error('還沒有選擇試算表。')
    state.error = ''
    try {
      const next = await withLedger(state.spreadsheetId, (ledger) => deleteLocal(ledger, tx.id, sending))
      showLedger(next, reviewBook.value)
      scheduleSync()
      // The photo belongs to the whole confirmation; remove it with the last row of that batch.
      const batchId = batchIdOf(tx.id)
      if (receiptFiles.has(batchId) && !next.transactions.some((item) => batchIdOf(item.id) === batchId)) {
        receiptFiles.delete(batchId)
        await receiptArchive.remove(batchId).catch(() => undefined)
      }
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err)
      throw err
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
    sync,
    syncNow,
    startAutoSync,
    reloadFromSheet,
    resetLedgerCache,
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
    receiptFiles,
    loadReceipts,
    reviewBook,
    reviewBusy,
    reviewError,
    pendingBatches,
    reviewTransactions,
    checkInvoiceImport,
    stageDrafts,
    stageNotification,
    stageScreenshot,
    editPendingDraft,
    supplementPendingDraft,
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
