<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { registerPlugin } from '@capacitor/core'
import { useApp } from '../composables/useApp'
import { missingDraftFields } from '../review'
import { videoDrafts } from '../video'
import { bookkeepingSpeech, canUseBookkeepingSpeech } from '../speech'
import { parseQuickEntry } from '../quickParse'
import { todayISO } from '../dates'
import type { DraftTransaction } from '../types'

const plugin = registerPlugin<{
  select(options: { camera: boolean }): Promise<{ frames: string[] } | undefined>
}>('VideoReceipt')
const { state, reviewBook, reviewBusy, stageDrafts } = useApp()
const router = useRouter()
// 口述金額: after the frames are read, one sentence with the phone's own speech input, parsed on
// the phone (free). Everything on this screen stays on the phone and costs nothing.
type AudioMode = 'none' | 'say'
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
  status.value = '正在讀取影片畫面…'
  try {
    const clip = await plugin.select({ camera })
    if (!clip?.frames || request.signal.aborted) return
    const frames = clip.frames
    let spoken: DraftTransaction[] = []
    if (audioMode.value === 'say' && canUseBookkeepingSpeech) {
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
