<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { registerPlugin } from '@capacitor/core'
import { parseText } from '../ai'
import { useApp } from '../composables/useApp'
import { missingDraftFields } from '../review'
import { videoDrafts, transcribeVideoAudio } from '../video'
import { bookkeepingSpeech, canUseBookkeepingSpeech } from '../speech'
import { parseQuickEntry } from '../quickParse'
import { todayISO } from '../dates'
import type { DraftTransaction } from '../types'

const plugin = registerPlugin<{
  select(options: { camera: boolean; audio: boolean }): Promise<{ frames: string[]; audio?: string; audioNotice?: string } | undefined>
}>('VideoReceipt')
const { state, reviewBook, reviewBusy, stageDrafts, aiSettings } = useApp()
const router = useRouter()
// 口述金額: 'say' asks for one sentence with the phone's own speech input after the clip is read
// (free); 'clip' sends the clip's sound to OpenRouter (paid, tiny), offered only when OpenRouter
// is the chosen AI source with a key.
type AudioMode = 'none' | 'say' | 'clip'
const canUseClipAudio = computed(() => state.aiProvider === 'openrouter' && Boolean(state.openRouterKey))
const audioMode = ref<AudioMode>(canUseBookkeepingSpeech ? 'say' : 'none')
const status = ref('')
const notice = ref('')
const transcript = ref('')
const drafts = ref<DraftTransaction[]>([])
let controller: AbortController | undefined
let sourceBook: string | null = null

function reset() {
  controller?.abort()
  controller = undefined
  status.value = notice.value = transcript.value = ''
  drafts.value = []
  sourceBook = null
}

onUnmounted(reset)
watch(reviewBook, reset)

async function select(camera: boolean) {
  if (status.value) return
  reset()
  const request = new AbortController()
  controller = request
  sourceBook = reviewBook.value
  const audio = audioMode.value === 'clip' && canUseClipAudio.value
  status.value = '正在讀取影片畫面…'
  try {
    const clip = await plugin.select({ camera, audio })
    if (!clip?.frames || request.signal.aborted) return
    const frames = clip.frames
    let spoken: DraftTransaction[] = []
    notice.value = clip.audioNotice ?? ''
    if (audio && clip.audio) {
      status.value = '正在轉錄與解析音軌…'
      try {
        const text = await transcribeVideoAudio(state.openRouterKey, clip.audio, request.signal)
        if (request.signal.aborted) return
        transcript.value = text
        if (text) {
          const result = await parseText(aiSettings(), text)
          spoken = result.transactions
          notice.value = result.notice ?? ''
        }
        else notice.value = '影片裡沒聽到口述內容。'
      } catch (error) {
        if (request.signal.aborted) return
        notice.value = error instanceof Error && error.message.startsWith('沒讀到') ? error.message : '沒讀到影片裡的聲音，可以繼續核對畫面。'
      }
    } else if (audioMode.value === 'say' && canUseBookkeepingSpeech) {
      status.value = '說一句商家和金額，例如「全聯 380」'
      try {
        const { text } = await bookkeepingSpeech.recognize({})
        if (request.signal.aborted) return
        const said = text?.trim() ?? ''
        transcript.value = said
        if (said) spoken = parseQuickEntry(said, todayISO(), state.transactions).drafts
        if (said && !spoken.length) notice.value = '沒聽到金額，請在待確認清單補上。'
      } catch (error) {
        if (request.signal.aborted) return
        notice.value = error instanceof Error ? error.message : '無法使用語音輸入。'
      }
    }
    if (!request.signal.aborted) drafts.value = videoDrafts(frames, spoken)
  } catch (error) {
    if (!request.signal.aborted) notice.value = error instanceof Error ? error.message : '無法讀取短片。'
  } finally {
    if (!request.signal.aborted) status.value = ''
  }
}

async function stage() {
  if (!drafts.value.length || status.value || reviewBusy.value) return
  status.value = '正在加入清單…'
  try {
    await stageDrafts(drafts.value, { kind: 'video' }, sourceBook)
    if (router.currentRoute.value.name === 'video') await router.push('/review')
  } catch (error) {
    notice.value = error instanceof Error ? error.message : '無法加入清單。'
  } finally {
    status.value = ''
  }
}
</script>

<template>
  <div class="page stack">
    <h1 class="page-title">影片記帳</h1>
    <p class="page-sub">錄或選 60 秒內的短片，讓收據的店名、日期、金額清楚入鏡。</p>
    <div v-if="!drafts.length && !status" class="card stack">
      <strong>口述金額</strong>
      <div class="chip-row" role="radiogroup" aria-label="口述金額">
        <button v-if="canUseBookkeepingSpeech" type="button" role="radio" class="chip" :class="{ on: audioMode === 'say' }" :aria-checked="audioMode === 'say'" @click="audioMode = 'say'">錄完說一句（免費）</button>
        <button v-if="canUseClipAudio" type="button" role="radio" class="chip" :class="{ on: audioMode === 'clip' }" :aria-checked="audioMode === 'clip'" @click="audioMode = 'clip'">讀影片裡的聲音（要一點費用）</button>
        <button type="button" role="radio" class="chip" :class="{ on: audioMode === 'none' }" :aria-checked="audioMode === 'none'" @click="audioMode = 'none'">不用</button>
      </div>
      <button class="btn accent" @click="select(true)">錄製短片</button>
      <button class="btn ghost" @click="select(false)">選取短片</button>
    </div>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="notice" class="banner warn" role="alert">{{ notice }}</p>
    <template v-if="drafts.length">
      <h2>候選交易（{{ drafts.length }} 筆）</h2>
      <details v-if="transcript"><summary>查看口述內容</summary><p>{{ transcript }}</p></details>
      <div v-for="(draft, i) in drafts" :key="i" class="card stack">
        <strong>{{ draft.note || '商家待補' }}</strong>
        <span>{{ draft.date || '日期待補' }} · {{ draft.amount ? 'TWD ' + draft.amount : '金額待補' }}</span>
        <span v-if="missingDraftFields(draft, 'video').length" class="muted small">請在待確認清單補齊資料。</span>
      </div>
      <button class="btn accent" :disabled="Boolean(status) || reviewBusy" @click="stage">加入待確認清單</button>
      <button class="btn ghost" :disabled="Boolean(status)" @click="reset">捨棄候選</button>
    </template>
  </div>
</template>
