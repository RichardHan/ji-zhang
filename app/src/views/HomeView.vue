<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { hasAnyLocalReady, parseText, parseImage } from '../ai'
import { useApp } from '../composables/useApp'
import { formatDateLabel, formatTWD, todayISO } from '../dates'
import { bookkeepingSpeech, canUseBookkeepingSpeech } from '../speech'
import ReceiptPhotoInput from '../components/ReceiptPhotoInput.vue'
import { Capacitor } from '@capacitor/core'
import { storage } from '../storage'
import { pendingQuick, takeQuick } from '../quickEntry'
import { parseQuickEntry } from '../quickParse'
import { similarTransactionKey } from '../review'

const { state, reviewBook, reviewBusy, reviewTransactions, pendingBatches, stageDrafts, confirmPendingBatch, aiSettings } = useApp()
const router = useRouter()
const prompt = ref('')
const parsing = ref(false)
const parseError = ref('')
const photoName = ref('')
const photoReading = ref(false)
const photoDataUrl = ref('')
const photoInput = ref<HTMLInputElement | null>(null)
const localReady = ref(false)
const listening = ref(false)
const restoring = ref(canUseBookkeepingSpeech)
const speechBusy = computed(() => listening.value || restoring.value)
const usedVoice = ref(false)
const speechStatus = ref('')
const speechError = ref('')
const quickNotice = ref('')
const pendingCount = computed(() => pendingBatches.value.reduce((total, batch) => total + batch.drafts.length, 0))
// 「午餐 120」 said or typed: parsed on the phone by rules (quickParse.ts), confirmed with one tap.
// Sentences the rules cannot read still go through 「解析並預覽」 (AI).
const quick = computed(() => {
  if (photoName.value || photoDataUrl.value || !prompt.value.trim()) return undefined
  const result = parseQuickEntry(prompt.value, todayISO(), state.transactions)
  return result.drafts.length ? result : undefined
})
const quickBusy = ref(false)
const quickDone = ref('')
let restoredDraftId: string | null = null
let removeRestoreListener: (() => Promise<void>) | undefined
let mounted = true
let selectedVoiceText: string | null = null

function rememberPromptSelection(event: Event) {
  // Keep the original selection while the keyboard composes a replacement.
  if (event instanceof InputEvent && event.isComposing) return
  const field = event.currentTarget as HTMLTextAreaElement
  selectedVoiceText = usedVoice.value && field.selectionStart === 0 && field.selectionEnd === field.value.length
    ? field.value
    : null
}

function finishPromptEdit(event: Event) {
  if (event instanceof InputEvent && event.isComposing) return
  const field = event.currentTarget as HTMLTextAreaElement
  if (selectedVoiceText !== null && field.value !== selectedVoiceText) {
    usedVoice.value = false
    speechStatus.value = ''
  }
  selectedVoiceText = null
}

function applySpeechResult(text?: string) {
  const transcript = text?.trim()
  if (!transcript) {
    speechStatus.value = '已結束語音輸入，原有文字未變更。'
    return
  }
  const existing = prompt.value.trimEnd()
  prompt.value = existing ? `${existing}\n${transcript}` : transcript
  usedVoice.value = true
  speechStatus.value = quick.value
    ? '已轉成文字，檢查下方內容後按「確認入帳」就記好；也可以先修改文字。'
    : '已轉成文字，可先修改，再按「解析並預覽」。'
}

onMounted(async () => {
  if (!canUseBookkeepingSpeech) return
  try {
    const draft = await storage.getSpeechDraft()
    if (!mounted || !draft || draft.book !== reviewBook.value) return
    prompt.value = draft.prompt
    usedVoice.value = draft.usedVoice
    restoredDraftId = draft.id

    const listener = await bookkeepingSpeech.addListener('restoredSpeechResult', (result) => {
      if (!mounted || result.draftId !== restoredDraftId || draft.book !== reviewBook.value) return
      restoredDraftId = null
      if (result.error) speechError.value = result.error
      else applySpeechResult(result.text)
    })
    if (!mounted) {
      await listener.remove()
      return
    }
    removeRestoreListener = () => listener.remove()
    await storage.clearSpeechDraft(draft.id)
  } catch {
    speechError.value = '無法還原裝置上的語音草稿。'
  } finally {
    restoring.value = false
  }
})

onUnmounted(() => {
  mounted = false
  void removeRestoreListener?.().catch(() => {})
})

async function dictate() {
  if (!canUseBookkeepingSpeech || speechBusy.value || parsing.value) return
  const book = reviewBook.value
  let draftId: string | undefined
  restoredDraftId = null
  listening.value = true
  speechStatus.value = ''
  speechError.value = ''
  try {
    if (book) {
      const id = crypto.randomUUID()
      await storage.saveSpeechDraft({ id, book, prompt: prompt.value, usedVoice: usedVoice.value })
      draftId = id
    }
    const { text } = await bookkeepingSpeech.recognize({ draftId })
    if (book === reviewBook.value) applySpeechResult(text)
  } catch (err) {
    speechError.value = err instanceof Error ? err.message : '無法使用語音輸入，請改用鍵盤。'
  } finally {
    if (draftId) {
      await storage.clearSpeechDraft(draftId).catch(() => {
        speechError.value ||= '無法清除裝置上的語音草稿。'
      })
    }
    listening.value = false
  }
}

// 錄音記帳 from the home-screen widget, App Shortcut or jizhang://add/voice. The
// PendingIntent only opens the app; dictation starts here, in the foreground, through
// the same Android system speech flow as the 「使用語音輸入」 button.
watch(
  () => [pendingQuick.value, restoring.value, reviewBook.value, state.loading, parsing.value] as const,
  () => {
    if (restoring.value || !reviewBook.value || state.loading || parsing.value || listening.value) return
    if (!takeQuick('voice')) return
    if (!canUseBookkeepingSpeech) {
      quickNotice.value = ''
      speechError.value = '這台裝置無法使用 Android 語音辨識，請改用鍵盤輸入。'
      return
    }
    quickNotice.value = '說一句話，例如「午餐 120」或「計程車 250 昨天」，確認後就記好。'
    void dictate()
  },
  { immediate: true },
)

onMounted(async () => {
  localReady.value = await hasAnyLocalReady({
    aiProvider: state.aiProvider,
    localModelId: state.localModelId,
    enableNanoFallback: state.enableNanoFallback,
  })
})

const canUseCloud = () => Boolean(state.openRouterKey)
const canParse = () => {
  if (state.aiProvider === 'openrouter') return canUseCloud()
  if ((state.aiProvider === 'local' || state.aiProvider === 'nano')) return localReady.value
  return localReady.value || canUseCloud()
}

function providerLabel(provider: 'local' | 'nano' | 'openrouter'): string {
  if (provider === 'local') return '本機 LiteRT-LM'
  if (provider === 'nano') return '本機 Gemini Nano'
  return 'OpenRouter'
}

function onPickPhoto(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  photoDataUrl.value = ''
  photoReading.value = true
  photoName.value = file.name
  const reader = new FileReader()
  reader.onload = () => {
    photoDataUrl.value = typeof reader.result === 'string' ? reader.result : ''
  }
  reader.onerror = () => { parseError.value = '無法讀取照片，請重新選取。'; clearPhoto() }
  reader.onloadend = () => { photoReading.value = false }
  reader.readAsDataURL(file)
}

function clearPhoto() {
  photoName.value = ''
  photoDataUrl.value = ''
  if (photoInput.value) photoInput.value.value = ''
}

watch(prompt, (text) => {
  if (!text.trim()) {
    usedVoice.value = false
    speechStatus.value = ''
  } else {
    quickDone.value = ''
  }
})

const quickDisabled = computed(() => !quick.value || quickBusy.value || speechBusy.value || parsing.value || photoReading.value || reviewBusy.value || state.loading || !reviewBook.value)

function draftLabel(draft: { note: string; category: string; amount: number; type: string }): string {
  return `${draft.note || draft.category} ${draft.type === '收入' ? '+' : ''}${formatTWD(draft.amount)}`
}

// One tap: stage the parsed rows and write them to the sheet. Rows that look like a record
// already in the ledger go to the review list instead, where the duplicate hint is shown.
async function quickConfirm(review = false) {
  const result = quick.value
  if (!result || quickDisabled.value) return
  const book = reviewBook.value
  const drafts = result.drafts.map((draft) => ({ ...draft }))
  const kind = usedVoice.value ? 'voice' : 'manual'
  quickBusy.value = true
  quickDone.value = ''
  parseError.value = ''
  speechError.value = ''
  restoredDraftId = null
  let staged = false
  try {
    const booked = new Set(reviewTransactions.value.map(similarTransactionKey))
    const keys = drafts.map(similarTransactionKey)
    const duplicate = keys.some((key, i) => key && (booked.has(key) || keys.indexOf(key) !== i))
    const id = await stageDrafts(drafts, { kind, modelUsed: '本機規則（不經 AI）' }, book)
    staged = true
    if (!mounted || book !== reviewBook.value) return
    prompt.value = ''
    if (review || duplicate || !id) {
      if (router.currentRoute.value.name === 'home') await router.push({ name: 'review' })
      return
    }
    const { count, warnings } = await confirmPendingBatch(id)
    if (!mounted) return
    quickDone.value = [`已記好 ${count} 筆：${drafts.map(draftLabel).join('、')}`, ...warnings].join(' ')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    parseError.value = staged ? `${message} 這幾筆已放在待確認清單，可稍後再確認。` : message
  } finally {
    quickBusy.value = false
  }
}

async function parse() {
  if (photoReading.value || speechBusy.value || parsing.value || reviewBusy.value || state.loading || (!prompt.value.trim() && !photoDataUrl.value) || !canParse()) return
  restoredDraftId = null
  const book = reviewBook.value
  parseError.value = ''
  speechError.value = ''
  parsing.value = true

  try {
    const result = photoDataUrl.value
      ? await parseImage(aiSettings(), photoDataUrl.value, prompt.value)
      : await parseText(aiSettings(), prompt.value)
    if (!mounted || book !== reviewBook.value) return
    const kind = photoDataUrl.value ? 'photo' : usedVoice.value ? 'voice' : 'ai-text'
    await stageDrafts(result.transactions, { kind, modelUsed: providerLabel(result.provider) + ' · ' + result.modelUsed, notice: result.notice }, book)
    prompt.value = ''
    clearPhoto()
    if (router.currentRoute.value.name === 'home') await router.push({ name: 'review' })
  } catch (err) {
    parseError.value = err instanceof Error ? err.message : String(err)
  } finally {
    parsing.value = false
  }
}

const recent = () => state.transactions.slice(0, 5)
</script>

<template>
  <div class="page">
    <h1 class="page-title ledger-title">記一筆</h1>
    <p class="page-sub">說或打一句話，例如「午餐 120 信用卡」或「計程車 250 昨天」。抓得到金額就能直接確認入帳，不用等 AI。</p>

    <div v-if="!canParse()" class="banner warn">
      目前選擇的 AI 來源尚未就緒。「午餐 120」這種一句話不用 AI 也能記；其他可以先用手動記帳，或到
      <router-link to="/settings">設定</router-link>
      下載本機模型或貼上金鑰（預設會自動選免費模型）。
    </div>
    <div v-if="parseError" class="banner error">{{ parseError }}</div>
    <div v-if="quickNotice" class="banner ok" role="status">{{ quickNotice }}</div>
    <div v-if="quickDone" class="banner ok" role="status">{{ quickDone }}</div>
    <p><router-link to="/review">待確認清單（{{ pendingCount }} 筆）</router-link></p>

    <div class="card stack ai-box">
      <div class="field">
        <label for="ai-transaction-input">一句話記帳（TWD）</label>
        <textarea
          id="ai-transaction-input"
          v-model="prompt"
          placeholder="午餐 120 信用卡"
          :disabled="speechBusy || parsing"
          @beforeinput="rememberPromptSelection"
          @compositionstart="rememberPromptSelection"
          @input="finishPromptEdit"
          @compositionend="finishPromptEdit"
          @keydown.ctrl.enter.prevent="parse"
        />
      </div>
      <input ref="photoInput" class="sr-only" type="file" accept="image/*" @change="onPickPhoto" />
      <div class="row">
        <button type="button" class="btn ghost grow" :disabled="parsing || speechBusy || photoReading" @click="photoInput?.click()">選取收據照片</button>
        <button v-if="photoDataUrl" type="button" class="btn ghost" :disabled="parsing" @click="clearPhoto">清除照片</button>
      </div>
      <p v-if="photoName" class="muted small">已選：{{ photoName }}</p>
      <img v-if="photoDataUrl" class="receipt-thumb" :src="photoDataUrl" alt="收據預覽" />
      <template v-if="canUseBookkeepingSpeech">
        <p id="speech-privacy" class="muted small" style="margin: 0">
          Android 的語音辨識服務可能會透過網路處理音訊；記帳 App 只接收轉成的文字。
        </p>
        <button type="button" class="btn ghost block" aria-describedby="speech-privacy" :disabled="speechBusy || parsing" @click="dictate">
          {{ listening ? '語音辨識中…' : '使用語音輸入' }}
        </button>
        <p v-if="speechStatus" class="muted small" role="status" style="margin: 0">{{ speechStatus }}</p>
        <p v-if="speechError" class="banner error" role="alert" style="margin: 0">{{ speechError }}</p>
      </template>
      <div v-if="quick" class="quick-preview stack" aria-live="polite">
        <div class="muted small">直接記這幾筆（在手機上解析，不經 AI）</div>
        <div v-for="(d, i) in quick.drafts" :key="i" class="tx-item">
          <div>
            <div>{{ d.note || d.category }}</div>
            <div class="meta">{{ formatDateLabel(d.date) }} · {{ d.category }}{{ d.account ? ' · ' + d.account : '' }}</div>
          </div>
          <div class="amount" :class="d.type === '收入' ? 'income' : 'expense'">
            {{ d.type === '收入' ? '+' : '-' }}{{ formatTWD(d.amount) }}
          </div>
        </div>
        <p v-if="quick.leftovers.length" class="banner warn" style="margin: 0">
          沒抓到金額，不會記：「{{ quick.leftovers.join('」「') }}」。要整句交給 AI，請按「解析並預覽」。
        </p>
        <button type="button" class="btn accent block" :disabled="quickDisabled" @click="quickConfirm()">
          {{ quickBusy ? '入帳中…' : quick.leftovers.length ? `只記這 ${quick.drafts.length} 筆` : `確認入帳（${quick.drafts.length} 筆）` }}
        </button>
        <button type="button" class="btn ghost block" :disabled="quickDisabled" @click="quickConfirm(true)">先放待確認，改一下再記</button>
      </div>
      <p class="muted small" style="margin: 0">{{ (state.aiProvider === 'local' || state.aiProvider === 'nano') ? '文字與所選照片只在裝置上解析。' : state.aiProvider === 'auto' ? '按設定的優先順序嘗試；若輪到 OpenRouter，會將文字與所選照片送至雲端，只使用免費模型。' : '按下解析會將文字與所選照片送至 OpenRouter。' }}</p>
      <button class="btn block" :class="quick && !quick.leftovers.length ? 'ghost' : 'accent'" :disabled="photoReading || speechBusy || parsing || quickBusy || reviewBusy || state.loading || (!prompt.trim() && !photoDataUrl) || !canParse()" @click="parse">
        {{ parsing ? '解析中…' : '解析並預覽' }}
      </button>
      <button class="btn ghost block" @click="router.push('/add')">改用手動記一筆</button>
    </div>

    <ReceiptPhotoInput />
    <router-link v-if="Capacitor.isPluginAvailable('StayLocation')" class="btn ghost block" style="margin-top: 12px" to="/location">停留記帳建議</router-link>
    <router-link v-if="Capacitor.isPluginAvailable('MealReminder')" class="btn ghost block" style="margin-top: 12px" to="/meal">漏記餐費提醒</router-link>
    <router-link v-if="Capacitor.isPluginAvailable('VideoReceipt')" class="btn ghost block" style="margin-top: 12px" to="/video">影片記帳</router-link>
    <router-link class="btn ghost block" style="margin-top: 12px" to="/mail">匯入 Gmail 郵件</router-link>
    <router-link class="btn ghost block" style="margin-top: 12px" to="/invoice">匯入電子發票／收據</router-link>

    <div style="margin-top: 24px">
      <div class="row space">
        <h2 style="margin: 0; font-size: 1.05rem">最近記錄</h2>
        <router-link to="/list" class="small">查看全部</router-link>
      </div>
      <div v-if="!state.transactions.length" class="muted small" style="margin-top: 12px">還沒有記錄。</div>
      <div v-else class="card" style="padding: 4px 16px; margin-top: 10px">
        <div v-for="t in recent()" :key="t.id" class="tx-item">
          <div>
            <div>{{ t.note || t.category }}</div>
            <div class="meta">{{ t.date }} · {{ t.category }}{{ t.account ? ' · ' + t.account : '' }}</div>
          </div>
          <div class="amount" :class="t.type === '收入' ? 'income' : 'expense'">
            {{ t.type === '收入' ? '+' : '-' }}{{ formatTWD(t.amount) }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
