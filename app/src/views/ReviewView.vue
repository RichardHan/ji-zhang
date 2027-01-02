<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import TransactionForm from '../components/TransactionForm.vue'
import { useApp } from '../composables/useApp'
import { formatTWD } from '../dates'
import { missingDraftFields, similarTransactionKey, validReviewAmount } from '../review'
import { sameChargeKey } from '../notification'
import { notificationParseLine } from '../notificationDedupe'
import type { DraftTransaction, PendingBatch, ReviewSource } from '../types'
import { sourceLabels } from '../sources'
import { bookkeepingSpeech, canUseBookkeepingSpeech } from '../speech'
import { nativeReceipts, receiptPlugin } from '../receiptInput'
import { receiptDraft } from '../receipt'
import { spokenDetail } from '../quickParse'
import { applySupplement, type FoundDetail } from '../supplement'
import { hasAnyLocalReady, parseImage } from '../ai'
import { photoAiSettings } from '../photoRead'

const duplicateLabels: Record<string, string> = {
  booked: '疑似重複：明細有相同日期、金額和備註',
  pending: '疑似重複：待確認清單有相似項目',
  'booked-charge': '可能是同一筆：明細已有同一天、同金額的交易（推播、郵件或發票）',
  'pending-charge': '可能是同一筆：待確認清單有同一天、同金額的推播、郵件或發票',
}

const {
  state, receiptPreviews, reviewBook, reviewBusy, reviewError, pendingBatches, reviewTransactions,
  refreshTransactions, editPendingDraft, supplementPendingDraft, confirmPendingBatch, discardPendingBatch, aiSettings,
} = useApp()
const editing = ref<{ batchId: string; index: number; draft: DraftTransaction } | null>(null)
const error = ref('')
const notice = ref('')
const warnings = ref<string[]>([])
const busy = computed(() => reviewBusy.value || state.loading || Boolean(reviewError.value))

// The same card charge can arrive as a push notification, a Gmail card alert and an
// e-invoice, each with a different merchant spelling. Same day + amount + direction
// across those channels is flagged as a likely duplicate (a hint, never auto-merged).
const chargeSources = new Set<ReviewSource['kind']>(['notification', 'mail-card', 'mail-invoice', 'invoice'])

const batches = computed(() => {
  const booked = new Set(reviewTransactions.value.map(similarTransactionKey))
  const bookedCharges = new Set(reviewTransactions.value.map(sameChargeKey))
  const pendingCharges = new Map<string, Set<string>>()
  for (const batch of pendingBatches.value) {
    if (!chargeSources.has(batch.source)) continue
    for (const draft of batch.drafts) {
      const key = sameChargeKey(draft)
      if (key) pendingCharges.set(key, (pendingCharges.get(key) ?? new Set()).add(batch.id))
    }
  }
  const counts = new Map<string, number>()
  const groups = pendingBatches.value.map((batch) => ({
    batch,
    rows: batch.drafts.map((draft) => {
      const key = similarTransactionKey(draft)
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
      return { draft, key, missing: missingDraftFields(draft, batch.source) }
    }),
  }))
  return groups.map(({ batch, rows }) => {
    const reviewed = rows.map(({ draft, key, missing }) => {
      const charge = chargeSources.has(batch.source) ? sameChargeKey(draft) : ''
      const exact = key && (booked.has(key) ? 'booked' : (counts.get(key) ?? 0) > 1 ? 'pending' : '')
      const other = charge && [...(pendingCharges.get(charge) ?? [])].some((id) => id !== batch.id)
      return {
        draft,
        missing,
        duplicate: exact || (charge && bookedCharges.has(charge) ? 'booked-charge' : other ? 'pending-charge' : ''),
      }
    })
    return {
      batch,
      rows: reviewed,
      hasDuplicates: reviewed.some(({ duplicate }) => duplicate),
      needsInput: reviewed.some(({ missing }) => missing.length > 0),
    }
  })
})

// 確認入帳 no longer makes the card vanish: it turns into a short 「已入帳」 line in the same
// place, with 復原 for a few seconds, and only then is the record written. The next card
// slides up gently instead of jumping under the finger, and taps right after a confirm are
// ignored briefly so a double tap cannot hit the next card.
const UNDO_MS = 5000
interface Settled {
  id: string
  label: string
  index: number
  phase: 'waiting' | 'saving' | 'saved'
  note?: string
  timer?: ReturnType<typeof setTimeout>
}
const settled = ref<Settled[]>([])
const cooldown = ref(false)
let cooldownTimer: ReturnType<typeof setTimeout> | undefined
let chain: Promise<void> = Promise.resolve()

type Group = (typeof batches.value)[number]
type Card = { kind: 'batch'; key: string; group: Group } | { kind: 'done'; key: string; item: Settled }
const cards = computed<Card[]>(() => {
  const hidden = new Set(settled.value.map((item) => item.id))
  const list: Card[] = batches.value
    .filter((group) => !hidden.has(group.batch.id))
    .map((group) => ({ kind: 'batch', key: group.batch.id, group }))
  for (const item of [...settled.value].sort((a, b) => a.index - b.index)) {
    list.splice(Math.min(item.index, list.length), 0, { kind: 'done', key: 'done-' + item.id, item })
  }
  return list
})

function money(draft: DraftTransaction): string {
  return validReviewAmount(draft.amount) ? `${draft.type === '收入' ? '+' : '-'}${formatTWD(draft.amount)}` : ''
}

function batchLabel(batch: PendingBatch): string {
  const first = batch.drafts[0]
  if (!first) return ''
  const text = [first.note || first.category, money(first)].filter(Boolean).join(' ')
  return batch.drafts.length > 1 ? `${text} 等 ${batch.drafts.length} 筆` : text
}

function startCooldown() {
  cooldown.value = true
  clearTimeout(cooldownTimer)
  cooldownTimer = setTimeout(() => { cooldown.value = false }, 700)
}

async function storeIdle() {
  for (let i = 0; i < 75 && (reviewBusy.value || state.loading); i++) {
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

function commit(item: Settled): Promise<void> {
  clearTimeout(item.timer)
  item.timer = undefined
  if (item.phase !== 'waiting') return chain
  item.phase = 'saving'
  chain = chain.then(async () => {
    try {
      await storeIdle()
      const { result, warnings: saveWarnings } = await confirmPendingBatch(item.id)
      item.phase = 'saved'
      if (result === 'already-written') item.note = '先前已入帳，沒有再寫一次'
      if (saveWarnings.length) warnings.value = [...warnings.value, ...saveWarnings]
    } catch (err) {
      settled.value = settled.value.filter((entry) => entry.id !== item.id)
      error.value = err instanceof Error ? err.message : String(err)
    }
  })
  return chain
}

function undo(id: string) {
  const item = settled.value.find((entry) => entry.id === id)
  if (!item || item.phase !== 'waiting') return
  clearTimeout(item.timer)
  settled.value = settled.value.filter((entry) => entry.id !== id)
}

function flushWaiting() {
  for (const item of settled.value) if (item.phase === 'waiting') void commit(item)
}

function onVisibility() {
  if (document.visibilityState === 'hidden') flushWaiting()
}

onMounted(() => document.addEventListener('visibilitychange', onVisibility))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  clearTimeout(cooldownTimer)
  flushWaiting()
})

// 語音補充 / 拍照補充: say a sentence or take a photo for the card you are looking at; what it
// names fills the note (and category, payment method) of that card. The amount from the bank
// stays. Photos are read on the phone (OCR rules, plus an on-device model if ready); only an
// explicit OpenRouter choice in Settings sends them to the cloud (photoRead.ts).
const helping = ref('')
const helpKind = ref<'voice' | 'photo' | ''>('')
const helpResults = reactive(new Map<string, { filled: string[]; heard?: string; notice?: string; error?: string }>())
const localReady = ref(false)
const rowKey = (id: string, index: number) => `${id}:${index}`

onMounted(async () => {
  try {
    localReady.value = await hasAnyLocalReady({
      aiProvider: state.aiProvider,
      localModelId: state.localModelId,
      enableNanoFallback: state.enableNanoFallback,
    })
  } catch {
    localReady.value = false
  }
})

function currentDraft(id: string, index: number): DraftTransaction | undefined {
  return pendingBatches.value.find((batch) => batch.id === id)?.drafts[index]
}

function helpBlocked(): boolean {
  return Boolean(helping.value) || busy.value || cooldown.value || Boolean(editing.value)
}

async function addByVoice(id: string, index: number) {
  if (!canUseBookkeepingSpeech || helpBlocked()) return
  const k = rowKey(id, index)
  helping.value = k
  helpKind.value = 'voice'
  helpResults.delete(k)
  try {
    const { text } = await bookkeepingSpeech.recognize({})
    const heard = text?.trim()
    if (!heard) {
      helpResults.set(k, { filled: [], notice: '沒有聽到內容，可以再按一次。' })
      return
    }
    const draft = currentDraft(id, index)
    if (!draft) return
    const result = applySupplement(draft, spokenDetail(heard, draft.type, state.transactions))
    if (!result.filled.length) {
      helpResults.set(k, { filled: [], heard, notice: '沒有聽出新的內容，可以再說一次，或按「修改」。' })
      return
    }
    await chain
    await storeIdle()
    await supplementPendingDraft(id, index, result.draft)
    helpResults.set(k, { filled: result.filled, heard, notice: result.notice })
    void keepCardInView(id)
  } catch (err) {
    helpResults.set(k, { filled: [], error: err instanceof Error ? err.message : '無法使用語音輸入。' })
  } finally {
    helping.value = ''
    helpKind.value = ''
  }
}

async function readPhoto(preview: string, text: string, draft: DraftTransaction): Promise<FoundDetail> {
  const ocr = receiptDraft(text)
  const found: FoundDetail = {
    note: ocr.note || undefined,
    amount: ocr.amount || undefined,
    date: ocr.date || undefined,
  }
  const settings = photoAiSettings(aiSettings(), localReady.value)
  if (!settings) return found
  try {
    const known = [draft.type, draft.amount ? `${draft.amount} 元` : '', draft.date ? `日期 ${draft.date}` : ''].filter(Boolean).join('，')
    const hint = `這筆交易已知：${known}。請讀出店名和買了什麼，簡短寫在 note。`
    const tx = (await parseImage(settings, preview, hint)).transactions[0]
    if (!tx) return found
    return {
      note: tx.note || found.note,
      category: tx.category && tx.category !== '其他' ? tx.category : undefined,
      account: tx.account || undefined,
      amount: found.amount ?? (validReviewAmount(tx.amount) ? tx.amount : undefined),
      date: found.date || tx.date || undefined,
    }
  } catch {
    return found
  }
}

async function addByPhoto(id: string, index: number) {
  if (!nativeReceipts || helpBlocked()) return
  const k = rowKey(id, index)
  helping.value = k
  helpKind.value = 'photo'
  helpResults.delete(k)
  let original: string | undefined
  try {
    const photo = await receiptPlugin.select({ camera: true })
    if (!photo?.preview) {
      helpResults.set(k, { filled: [], notice: '沒有拍到照片，可以再按一次。' })
      return
    }
    original = photo.original
    const draft = currentDraft(id, index)
    if (!draft) return
    const found = await readPhoto(photo.preview, photo.text ?? '', draft)
    const latest = currentDraft(id, index) ?? draft
    const result = applySupplement(latest, found)
    await chain
    await storeIdle()
    const handed = original
    original = undefined
    await supplementPendingDraft(id, index, result.draft, { original: handed, preview: photo.preview })
    helpResults.set(k, {
      filled: result.filled,
      notice: [result.notice, result.filled.length ? '' : '照片上沒讀到店名，照片已附上，可以按「修改」自己補。'].filter(Boolean).join(' ') || undefined,
    })
    void keepCardInView(id)
  } catch (err) {
    helpResults.set(k, { filled: [], error: err instanceof Error ? err.message : '無法讀取照片。' })
  } finally {
    if (original) void receiptPlugin.discardReceipt({ token: original }).catch(() => undefined)
    helping.value = ''
    helpKind.value = ''
  }
}

onMounted(async () => {
  if (!reviewBook.value || busy.value) return
  try {
    await refreshTransactions()
  } catch {
    warnings.value = ['目前無法更新明細，重複提示可能不完整。']
  }
})

async function run(action: () => Promise<void>) {
  if (busy.value) return
  error.value = ''
  notice.value = ''
  try {
    await action()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function startEdit(batchId: string, index: number, draft: DraftTransaction) {
  if (cooldown.value) return
  editing.value = { batchId, index, draft: { ...draft } }
}

// Closing the tall edit form (or adding a photo above the row) shifts everything below it, so
// the next card slid under the screen. Keep this card's 確認入帳 button in view instead; only
// 確認入帳 and 略過 move on to the next card.
async function keepCardInView(id: string) {
  await nextTick()
  const button = [...document.querySelectorAll<HTMLElement>('[data-confirm]')].find((node) => node.dataset.confirm === id)
  if (!button) return
  const box = button.getBoundingClientRect()
  if (box.top >= 0 && box.bottom <= window.innerHeight) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  button.scrollIntoView({ block: 'end', behavior: reduce ? 'auto' : 'smooth' })
}

function applyEdit() {
  const current = editing.value
  if (!current) return
  return run(async () => {
    await editPendingDraft(current.batchId, current.index, current.draft)
    editing.value = null
    await keepCardInView(current.batchId)
  })
}

function cancelEdit() {
  const current = editing.value
  editing.value = null
  if (current) void keepCardInView(current.batchId)
}

function skip(id: string, index: number) {
  if (cooldown.value) return
  return run(() => editPendingDraft(id, index))
}

function confirmBatch(id: string) {
  if (busy.value || cooldown.value || helping.value || settled.value.some((item) => item.id === id)) return
  const batch = pendingBatches.value.find((item) => item.id === id)
  if (!batch) return
  error.value = ''
  notice.value = ''
  startCooldown()
  const index = cards.value.findIndex((card) => card.key === id)
  settled.value = [...settled.value, { id, label: batchLabel(batch), index: index < 0 ? cards.value.length : index, phase: 'waiting' }]
  const item = settled.value[settled.value.length - 1]
  // A retry of a batch whose earlier write is unclear goes straight away; there is nothing to undo.
  if (batch.submitted) void commit(item)
  else item.timer = setTimeout(() => { void commit(item) }, UNDO_MS)
}

function stopRetry(id: string) {
  if (!window.confirm('這批可能已入帳。停止重試只會從本機清單移除，不會刪除試算表資料。確定嗎？')) return
  return run(() => discardPendingBatch(id))
}
</script>

<template>
  <div class="page stack">
    <header>
      <h1 class="page-title">待確認入帳</h1>
      <p class="page-sub">檢查金額、日期與來源。確認之前不會寫入 Google 試算表。</p>
    </header>
    <p v-if="reviewError || error" class="banner error" role="alert">{{ reviewError || error }}</p>
    <p v-if="notice" class="banner ok" role="status">{{ notice }}</p>
    <p v-for="warning in warnings" :key="warning" class="banner warn" role="status">{{ warning }}</p>
    <p v-if="!cards.length && !reviewError" class="muted">沒有待確認的記錄。</p>
    <TransitionGroup tag="div" name="review" class="stack review-list">
      <template v-for="card in cards" :key="card.key">
    <div v-if="card.kind === 'done'" class="card done-strip" role="status">
      <div class="done-text">
        <strong>已入帳</strong> {{ card.item.label }}
        <div v-if="card.item.note" class="muted small">{{ card.item.note }}</div>
      </div>
      <button v-if="card.item.phase === 'waiting'" type="button" class="btn ghost" @click="undo(card.item.id)">復原</button>
      <span v-else-if="card.item.phase === 'saving'" class="muted small">寫入中…</span>
      <span v-else class="done-check" aria-hidden="true">✓</span>
      <div v-if="card.item.phase === 'waiting'" class="undo-bar" :style="{ animationDuration: UNDO_MS + 'ms' }" />
    </div>
    <template v-else>
    <section v-for="{ batch, rows, hasDuplicates, needsInput } in [card.group]" :key="batch.id" class="card stack">
      <h2 style="margin: 0; font-size: 1rem">{{ sourceLabels[batch.source] }}</h2>
      <small v-if="batch.invoiceNumber">發票號碼 {{ batch.invoiceNumber }}</small>
      <small v-if="batch.mailDetail">{{ batch.mailDetail }}</small>
      <p v-if="batch.source === 'mail-invoice' && !batch.submitted" class="banner warn">請核對付款紀錄，已付款再確認入帳。</p>
      <details v-if="receiptPreviews.has(batch.id)" open>
        <summary>核對收據照片</summary>
        <img :src="receiptPreviews.get(batch.id)" alt="本次收據照片" style="width: 100%; max-height: 42vh; object-fit: contain" />
      </details>
      <p v-if="batch.notice" class="banner warn" role="status" style="white-space: pre-line">{{ batch.notice }}</p>
      <small v-if="batch.source === 'notification' && batch.notifications && notificationParseLine(batch.notifications)">{{ notificationParseLine(batch.notifications) }}</small>
      <small v-else-if="batch.modelUsed" class="muted">模型：{{ batch.modelUsed }}</small>
      <p v-if="batch.submitted" class="banner warn" role="status">
        這批已嘗試寫入。如果上次結果不明，可以安全重試；不會重複入帳。
      </p>
      <div v-for="({ draft, missing, duplicate }, index) in rows" :key="index" class="stack">
        <div class="tx-item">
          <div>
            <div>{{ draft.note || draft.category }} · {{ draft.category }}</div>
            <div class="meta">{{ draft.date || '日期未確認' }} · {{ draft.account || '未指定帳戶' }}</div>
            <div v-if="missing.length" class="meta">待補：{{ missing.join('、') }}</div>
            <div v-if="!batch.submitted && duplicate" class="meta">
              {{ duplicateLabels[duplicate] }}
            </div>
          </div>
          <span v-if="validReviewAmount(draft.amount)" class="amount" :class="draft.type === '收入' ? 'income' : 'expense'">
            {{ draft.type === '收入' ? '+' : '-' }}{{ formatTWD(draft.amount) }}
          </span>
        </div>
        <TransactionForm
          v-if="editing && editing.batchId === batch.id && editing.index === index"
          v-model="editing.draft"
          submit-label="套用修改"
          :disabled="busy"
          @submit="applyEdit"
          @cancel="cancelEdit"
        />
        <template v-else-if="!batch.submitted">
          <div class="row actions">
            <button type="button" class="btn ghost" :disabled="busy || !!editing || !!helping" @click="startEdit(batch.id, index, draft)">修改</button>
            <button type="button" class="btn ghost" :disabled="busy || !!editing || !!helping" @click="skip(batch.id, index)">
              {{ duplicate === 'booked' || duplicate === 'booked-charge' ? '保留原交易並略過' : '略過' }}
            </button>
            <button
              v-if="canUseBookkeepingSpeech"
              type="button"
              class="btn ghost"
              aria-label="語音補充"
              title="說一句話補上商家和品項"
              :disabled="busy || !!editing || !!helping"
              @click="addByVoice(batch.id, index)"
            >
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" /></svg>
              {{ helping === rowKey(batch.id, index) && helpKind === 'voice' ? '聽取中' : '語音' }}
            </button>
            <button
              v-if="nativeReceipts"
              type="button"
              class="btn ghost"
              aria-label="拍照補充"
              title="拍收據補上商家"
              :disabled="busy || !!editing || !!helping"
              @click="addByPhoto(batch.id, index)"
            >
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3 7.17 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.17L15 3H9Zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /></svg>
              {{ helping === rowKey(batch.id, index) && helpKind === 'photo' ? '讀取中' : '拍照' }}
            </button>
          </div>
          <template v-if="helpResults.get(rowKey(batch.id, index))">
            <p v-if="helpResults.get(rowKey(batch.id, index))!.filled.length" class="banner ok small" role="status">
              已補上{{ helpResults.get(rowKey(batch.id, index))!.filled.join('、') }}<template v-if="helpResults.get(rowKey(batch.id, index))!.heard">（聽到「{{ helpResults.get(rowKey(batch.id, index))!.heard }}」）</template>，請看一下再確認。
            </p>
            <p v-if="helpResults.get(rowKey(batch.id, index))!.notice" class="banner warn small" role="status">{{ helpResults.get(rowKey(batch.id, index))!.notice }}</p>
            <p v-if="helpResults.get(rowKey(batch.id, index))!.error" class="banner error small" role="alert">{{ helpResults.get(rowKey(batch.id, index))!.error }}</p>
          </template>
        </template>
      </div>
      <button type="button" class="btn accent block confirm-btn" :data-confirm="batch.id" :disabled="busy || needsInput || !!editing || !!helping" @click="confirmBatch(batch.id)">
        {{ batch.submitted ? '重試確認' : batch.source === 'mail-invoice' ? '已付款，確認入帳' : hasDuplicates ? '保留並確認入帳' : '確認入帳' }}
      </button>
      <button v-if="batch.submitted" type="button" class="btn ghost block" :disabled="busy" @click="stopRetry(batch.id)">
        停止重試
      </button>
    </section>
    </template>
      </template>
    </TransitionGroup>
    <router-link class="btn ghost block" to="/">返回記帳</router-link>
  </div>
</template>

<style scoped>
.page { gap: 16px; }
.page-sub, .banner { margin: 0; }
.actions { flex-wrap: wrap; gap: 8px; }
.confirm-btn { scroll-margin-bottom: 96px; }
.actions .btn { flex: 1 1 0; min-width: max-content; padding: 0 12px; gap: 4px; }
.icon { width: 20px; height: 20px; fill: currentColor; flex: none; }
.review-list { position: relative; }
.done-strip {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 12px;
  background: var(--accent-soft);
  border-color: transparent;
}
.done-text { flex: 1; min-width: 0; color: #0b4f45; }
.done-check { color: var(--accent); font-size: 1.3rem; font-weight: 700; padding: 0 8px; }
.undo-bar {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 3px;
  width: 100%;
  background: var(--accent);
  transform-origin: left;
  animation: undo-countdown linear forwards;
}
@keyframes undo-countdown { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.review-move { transition: transform 0.35s ease; }
.review-enter-active { transition: opacity 0.3s ease, transform 0.3s ease; }
.review-enter-from { opacity: 0; transform: scale(0.98); }
.review-leave-active { transition: opacity 0.15s ease; position: absolute; left: 0; right: 0; }
.review-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .review-move, .review-enter-active, .review-leave-active { transition: none; }
  .undo-bar { animation: none; }
}
</style>
