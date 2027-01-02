<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { hasAnyLocalReady, parseImage, parseText } from '../ai'
import { useApp } from '../composables/useApp'
import { receiptArchive } from '../receiptArchive'
import { sharedImages, sharedInvoice, sharedMail, sharedText, type SharedImage } from '../receiptInput'
import { completeScreenshotDrafts, screenshotDraft, SCREENSHOT_HINT, type ScreenshotDraft } from '../screenshot'
import { stageEach } from '../shareEntry'

// 分享到拾帳 (#13). Text and screenshots sent from the Android share sheet land here. Nothing is
// saved without the user: everything goes to the 待確認 list like every other source.
// Screenshots (分享截圖自動記帳) are read as soon as they arrive, with the AI source chosen in
// 設定 when one is ready, otherwise with on-device OCR, so the record waits in 待確認 prefilled
// and one tap books it. Text still waits for the user to pick how to read it.
type SharedItem = SharedImage & { failure?: string }

const { state, reviewBook, reviewBusy, stageDrafts, stageScreenshot, receiptPreviews, aiSettings } = useApp()
const router = useRouter()
const text = ref('')
const images = ref<SharedItem[]>([])
const busy = ref(false)
const notice = ref('')
const error = ref('')
const localReady = ref(false)
const sourcesChecked = ref(false)
/** Set when new screenshots arrive; cleared once the automatic read has started. */
const autoRead = ref(false)
let sharedAt = Date.now()
let mounted = true

function receive() {
  const sharedT = sharedText.value
  const sharedI = sharedImages.value
  if (!sharedT && !sharedI) return
  sharedText.value = undefined
  sharedImages.value = undefined
  error.value = ''
  notice.value = ''
  if (sharedI) {
    text.value = ''
    discardOriginals(images.value)
    images.value = sharedI.images.map(image => ({ ...image }))
    sharedAt = Date.now()
    autoRead.value = images.value.length > 0
    if (sharedI.skipped) notice.value = `一次最多讀取 ${images.value.length} 張，其餘 ${sharedI.skipped} 張已略過。`
  } else if (sharedT) {
    images.value = []
    text.value = sharedT.text ?? ''
    if (sharedT.error) error.value = sharedT.error
  }
}
watch([sharedText, sharedImages], () => { if (!busy.value) receive() }, { immediate: true })

onMounted(async () => {
  localReady.value = await hasAnyLocalReady({
    aiProvider: state.aiProvider,
    localModelId: state.localModelId,
    enableNanoFallback: state.enableNanoFallback,
  }).catch(() => false)
  sourcesChecked.value = true
})
onUnmounted(() => { mounted = false })

const canParse = () => {
  if (state.aiProvider === 'openrouter') return Boolean(state.openRouterKey)
  if (state.aiProvider === 'local' || state.aiProvider === 'nano') return localReady.value
  return localReady.value || Boolean(state.openRouterKey)
}

function providerLabel(provider: 'local' | 'nano' | 'openrouter'): string {
  if (provider === 'local') return '本機 LiteRT-LM'
  if (provider === 'nano') return '本機 Gemini Nano'
  return 'OpenRouter'
}

const blocked = () => busy.value || reviewBusy.value || state.loading

async function readText() {
  const body = text.value.trim()
  if (!body || blocked() || !canParse()) return
  const book = reviewBook.value
  busy.value = true
  error.value = ''
  try {
    const result = await parseText(aiSettings(), body)
    if (!mounted || book !== reviewBook.value) return
    await stageDrafts(result.transactions, { kind: 'ai-text', modelUsed: providerLabel(result.provider) + ' · ' + result.modelUsed, notice: result.notice }, book)
    text.value = ''
    if (mounted) await router.push({ name: 'review' })
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function openAs(target: 'invoice' | 'mail') {
  if (!text.value.trim() || busy.value) return
  if (target === 'mail') sharedMail.value = { text: text.value }
  else sharedInvoice.value = { text: text.value }
  void router.push({ name: target })
}

// One record per screenshot. An unreadable or failing image stays on screen for a retry and does
// not stop the others. withAi: undefined = the AI source when ready, else OCR (automatic read);
// false = on-device OCR only.
async function readImages(withAi?: boolean) {
  const book = reviewBook.value
  if (!book || !images.value.length || blocked()) return
  const useAi = withAi !== false && canParse()
  busy.value = true
  error.value = ''
  notice.value = ''
  const list = images.value.slice()
  let merged = 0
  let repeats = 0
  try {
    const outcome = await stageEach(list, async (image) => {
      let read: ScreenshotDraft[] | undefined
      let modelUsed: string | undefined
      const notices: (string | undefined)[] = []
      if (useAi) {
        try {
          const result = await parseImage(aiSettings(), image.preview!, SCREENSHOT_HINT)
          read = completeScreenshotDrafts(result.transactions, sharedAt)
          modelUsed = providerLabel(result.provider) + ' · ' + result.modelUsed
          notices.push(result.notice)
        } catch (err) {
          notices.push('AI 沒有讀出這張截圖（' + (err instanceof Error ? err.message : String(err)) + '），已改用裝置 OCR，請核對。')
        }
      }
      if (!read?.length) read = [screenshotDraft(image.text ?? '', sharedAt)]
      notices.push(...read.map(item => item.notice))
      const staged = await stageScreenshot(read.map(item => item.draft), {
        notices, modelUsed, receipt: image.original, sha256: image.sha256,
      }, book)
      if (staged.result === 'merged') merged++
      if (staged.result === 'repeat') repeats++
      if (image.preview && !receiptPreviews.has(staged.id)) receiptPreviews.set(staged.id, image.preview)
    }, image => image.error ?? (image.preview ? undefined : '無法讀取這張圖片。'))
    if (!mounted || book !== reviewBook.value) return
    images.value = outcome.failed.map(({ index, message }) => ({ ...list[index], failure: message }))
    const parts = [
      merged ? merged + ' 張和已收到的推播是同一筆，已合併' : '',
      repeats ? repeats + ' 張已在待確認清單，沒有重複加入' : '',
    ].filter(Boolean)
    if (outcome.failed.length) {
      notice.value = [outcome.staged ? `已加入 ${outcome.staged} 張到待確認清單` : '', ...parts].filter(Boolean).join('；')
      error.value = `${outcome.failed.length} 張沒有加入，可以重試或略過。`
    } else {
      await router.push({ name: 'review' })
    }
  } finally {
    busy.value = false
  }
}

// Read new screenshots right away, once the sheet, the account and the AI sources are known.
watch(
  () => [autoRead.value, sourcesChecked.value, reviewBook.value, blocked()] as const,
  () => {
    if (!autoRead.value || !sourcesChecked.value || !reviewBook.value || blocked()) return
    autoRead.value = false
    void readImages()
  },
  { immediate: true },
)

function discardOriginals(list: readonly SharedItem[]) {
  for (const image of list) if (image.original) void receiptArchive.discard(image.original).catch(() => undefined)
}

function clear() {
  text.value = ''
  discardOriginals(images.value)
  images.value = []
  autoRead.value = false
  error.value = ''
  notice.value = ''
}
</script>

<template>
  <div class="page stack">
    <h1 class="page-title">分享進來的內容</h1>
    <p class="page-sub">從其他 App 分享過來的文字或截圖。截圖會自動讀進待確認清單，按「確認入帳」才寫入試算表；和已收到的推播是同一筆時會合併，不會記兩次。</p>
    <button v-if="sharedText || sharedImages" class="btn ghost" :disabled="busy" @click="receive">讀取新分享的內容</button>
    <p v-if="notice" class="banner ok" role="status">{{ notice }}</p>
    <p v-if="error" class="banner error" role="alert">{{ error }}</p>

    <section v-if="text || images.length" class="card stack">
      <template v-if="images.length">
        <div v-for="(image, i) in images" :key="i" class="stack" style="gap: 6px">
          <img v-if="image.preview" class="receipt-thumb" :src="image.preview" :alt="'分享的圖片 ' + (i + 1)" />
          <p v-if="image.error || image.failure" class="banner warn small" role="status">{{ image.error || image.failure }}</p>
        </div>
        <p class="muted small" style="margin: 0">
          截圖一收到就自動讀取：AI 來源就緒時用 AI，否則用裝置 OCR。{{ (state.aiProvider === 'local' || state.aiProvider === 'nano') ? '圖片只在裝置上解析。' : state.aiProvider === 'auto' ? 'AI 會按設定的優先順序嘗試；若輪到 OpenRouter，會將圖片送至雲端，只使用免費模型。「用裝置 OCR 讀取」不會上傳。' : 'AI 解析會將圖片送至 OpenRouter。「用裝置 OCR 讀取」不會上傳。' }}
        </p>
        <p v-if="!canParse()" class="banner warn">AI 來源尚未就緒，可先用裝置 OCR；或到<router-link to="/settings">設定</router-link>下載本機模型或貼上金鑰。</p>
        <p v-if="busy" class="muted small" role="status">正在讀取截圖…</p>
        <p v-else-if="!reviewBook" class="banner warn">登入並選好試算表後，截圖會自動讀進待確認清單。</p>
        <button v-if="canParse()" class="btn accent block" :disabled="blocked()" @click="readImages()">{{ images.some(image => image.failure) ? '重試 AI 解析' : '用 AI 解析並加入待確認' }}</button>
        <button class="btn block" :class="canParse() ? 'ghost' : 'accent'" :disabled="blocked()" @click="readImages(false)">用裝置 OCR 讀取（不上傳）</button>
      </template>
      <template v-else>
        <label for="share-text">分享的文字</label>
        <textarea id="share-text" v-model="text" rows="5" maxlength="65536" :disabled="busy" />
        <p class="muted small" style="margin: 0">
          {{ (state.aiProvider === 'local' || state.aiProvider === 'nano') ? '文字只在裝置上解析。' : state.aiProvider === 'auto' ? '按設定的優先順序嘗試；若輪到 OpenRouter，會將文字送至雲端，只使用免費模型。' : '按下解析會將文字送至 OpenRouter。' }}
        </p>
        <p v-if="!canParse()" class="banner warn">AI 來源尚未就緒。可改用下方的收據或郵件匯入，或到<router-link to="/settings">設定</router-link>下載本機模型或貼上金鑰。</p>
        <button class="btn accent block" :disabled="blocked() || !text.trim() || !canParse()" @click="readText">{{ busy ? '解析中…' : '用 AI 解析並加入待確認' }}</button>
        <button class="btn ghost block" :disabled="busy || !text.trim()" @click="openAs('invoice')">當作收據／發票匯入</button>
        <button class="btn ghost block" :disabled="busy || !text.trim()" @click="openAs('mail')">當作郵件匯入</button>
      </template>
      <button class="btn ghost block" :disabled="busy" @click="clear">清除</button>
    </section>
    <p v-else class="muted">目前沒有分享內容。在其他 App 按「分享」並選擇「拾帳」即可。</p>
    <router-link class="btn ghost block" to="/review">查看待確認清單</router-link>
  </div>
</template>
