<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { LocalProvider, type CatalogModel, type ModelKind, type ParseResult } from '../ai'
import type { AiProvider } from '../ai/types'
import { OpenRouterProvider } from '../ai/openrouter'
import { resizeImageDataUrl } from '../ai/parse'
import { bookkeepingSpeech, canUseBookkeepingSpeech } from '../speech'
import type { LocalModelId } from '../types'
import ModelPicker from './ModelPicker.vue'
import { nativeReceipts, receiptPlugin } from '../receiptInput'

const props = defineProps<{ apiKey: string; catalog: CatalogModel[]; textModel: string; visionModel: string }>()
export interface ComparisonChoice {
  kind: ModelKind
  nano?: boolean
  localId?: LocalModelId
  customId?: string
}
const emit = defineEmits<{ choose: [choice: ComparisonChoice] }>()
interface Row {
  title: string
  choice: ComparisonChoice
  status: string
  seconds?: string
  result?: ParseResult
}
const sampleMode = ref<ModelKind | 'voice'>('text')
const kind = computed<ModelKind>(() => sampleMode.value === 'vision' ? 'vision' : 'text')
const transcript = ref('')
const listening = ref(false)
const speechError = ref('')

async function dictate() {
  if (!canUseBookkeepingSpeech || listening.value || running.value) return
  speechError.value = ''
  listening.value = true
  try {
    const { text } = await bookkeepingSpeech.recognize({})
    if (!mounted) return
    if (text?.trim()) transcript.value = text.trim()
    else speechError.value = '未取得語音文字，原有內容未變更。'
  } catch (err) {
    if (mounted) speechError.value = err instanceof Error ? err.message : '無法使用語音輸入，請貼上逐字稿。'
  } finally {
    listening.value = false
  }
}
const input = ref('昨天午餐 120 元付現金，今天搭車 80 元刷信用卡。')
const custom = ref(false)
const customText = ref(props.textModel)
const customVision = ref(props.visionModel)
const customId = computed({
  get: () => kind.value === 'vision' ? customVision.value : customText.value,
  set: value => { if (kind.value === 'vision') customVision.value = value; else customText.value = value },
})
const file = ref<File>()
const captured = ref('')
const capturing = ref(false)
const fileError = ref('')
function selectFile(event: Event) {
  const field = event.target as HTMLInputElement
  const selected = field.files?.[0]
  if (selected) { file.value = selected; captured.value = ''; fileError.value = '' }
  field.value = ''
}
async function takePhoto() {
  if (capturing.value || running.value) return
  capturing.value = true
  fileError.value = ''
  try {
    const photo = await receiptPlugin.select({ camera: true })
    if (mounted && photo?.preview) { captured.value = photo.preview; file.value = undefined }
  } catch (err) {
    if (mounted) fileError.value = err instanceof Error ? err.message : '無法拍攝收據。'
  } finally {
    capturing.value = false
  }
}
const rows = ref<Row[]>([])
const running = ref(false)
const error = ref('')
let mounted = true
onUnmounted(() => { mounted = false })
watch([sampleMode, input, transcript, custom, customId, file, captured, () => props.apiKey], () => {
  if (!running.value) rows.value = []
})

function sampleReceipt(): string {
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 220
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('無法建立測試收據')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  ctx.font = '32px sans-serif'
  ctx.fillText('測試收據', 24, 55)
  ctx.fillText('午餐   TWD 120', 24, 115)
  ctx.fillText('合計   TWD 120', 24, 175)
  return canvas.toDataURL('image/png')
}

function receiptData(): Promise<string> {
  if (captured.value) return Promise.resolve(captured.value)
  const selected = file.value
  if (!selected) return Promise.resolve(sampleReceipt())
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('無法讀取照片'))
    reader.readAsDataURL(selected)
  })
}

function cloud(model?: string) {
  const mode = model ? 'manual' : 'auto-free'
  return new OpenRouterProvider({
    apiKey: props.apiKey.trim(),
    textModelMode: mode, visionModelMode: mode,
    textModel: model || '', visionModel: model || '',
    paidFailureFallbackToFree: false,
  })
}

async function compare() {
  const textSample = (sampleMode.value === 'voice' ? transcript.value : input.value).trim()
  if (running.value || listening.value || capturing.value || (kind.value === 'text' && !textSample) || (custom.value && !customId.value)) return
  running.value = true
  error.value = ''
  const task = kind.value
  const candidates: { title: string; provider: AiProvider; choice: ComparisonChoice }[] = [
    { title: 'Gemma 4 E2B', provider: new LocalProvider('gemma-4-e2b'), choice: { kind: task, localId: 'gemma-4-e2b' } },
    { title: 'Gemini Nano', provider: new LocalProvider(undefined, 'nano'), choice: { kind: task, nano: true } },
    { title: 'OpenRouter 自動免費', provider: cloud(), choice: { kind: task } },
  ]
  if (custom.value && customId.value) {
    candidates.push({ title: customId.value, provider: cloud(customId.value), choice: { kind: task, customId: customId.value } })
  }
  rows.value = candidates.map(({title, choice}) => ({title, choice, status: '等待中'}))
  try {
    const sample = task === 'vision' ? await resizeImageDataUrl(await receiptData(), 1280, 0.85) : textSample
    for (const [index, candidate] of candidates.entries()) {
      if (!mounted) break
      const row = rows.value[index]
      try {
        if (!await candidate.provider.isAvailable()) {
          if (row.choice.nano) {
            row.status = '裝置上的 Gemini Nano 尚未就緒，請查看設定中的 Gemini Nano 狀態。'
            continue
          }
          row.status = row.choice.localId ? '未就緒，請在本機模型設定下載並確認裝置支援。' : '請填入 OpenRouter API 金鑰。'
          continue
        }
        if (!mounted) break
        row.status = '解析中…'
        const start = performance.now()
        try {
          row.result = task === 'vision' ? await candidate.provider.parseImage(sample) : await candidate.provider.parseText(sample)
          row.status = '完成'
        } finally {
          row.seconds = ((performance.now() - start) / 1000).toFixed(1)
        }
      } catch (err) {
        row.status = err instanceof Error ? err.message : String(err)
      }
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
    rows.value = []
  } finally {
    running.value = false
  }
}

const selection = ref('')
function choose(row: Row) {
  emit('choose', row.choice)
  selection.value = row.title
}
watch(rows, () => { selection.value = '' })
</script>

<template>
  <section class="stack">
    <h3>比較記帳模型</h3>
    <fieldset :disabled="running || listening || capturing" class="stack compare-input">
      <label>測試資料
        <select v-model="sampleMode">
          <option value="text">記帳文字</option>
          <option value="vision">收據照片</option>
          <option value="voice">一段語音</option>
        </select>
      </label>
      <label v-if="sampleMode === 'text'">比較用文字<textarea v-model="input" rows="2" /></label>
      <template v-else-if="sampleMode === 'voice'">
        <p class="muted small">由手機的語音辨識服務先轉成文字。各模型分析同一份逐字稿，不接收錄音，也不比較轉錄品質。語音辨識服務是否使用網路，依手機設定而定。</p>
        <button v-if="canUseBookkeepingSpeech" type="button" class="btn ghost" @click="dictate">
          {{ listening ? '辨識中…' : '使用語音輸入' }}
        </button>
        <p v-else class="muted small">這個裝置不支援 App 內的語音輸入，可以貼上逐字稿。</p>
        <label>比較用逐字稿<textarea v-model="transcript" rows="3" placeholder="說一段話，或貼上逐字稿" /></label>
        <p v-if="speechError" role="alert">{{ speechError }}</p>
      </template>
      <template v-else>
        <div class="row">
          <button v-if="nativeReceipts" type="button" class="btn ghost grow" @click="takePhoto">
            {{ capturing ? '正在讀取照片…' : '拍照' }}
          </button>
          <label v-else class="btn ghost grow">拍照<input class="sr-only" aria-label="拍照" type="file" accept="image/*" capture="environment" @change="selectFile" /></label>
          <label class="btn ghost grow">從相簿選<input class="sr-only" aria-label="從相簿選" type="file" accept="image/*" @change="selectFile" /></label>
        </div>
        <p class="muted small">{{ captured ? '已拍攝收據' : file?.name || '未選照片時，會使用範例收據（午餐 120 元）。' }}</p>
        <img v-if="captured" :src="captured" alt="拍攝的收據預覽" class="receipt-preview" />
        <button v-if="file || captured" type="button" class="btn ghost" @click="file = undefined; captured = ''; fileError = ''">改用範例收據</button>
        <p v-if="fileError" role="alert">{{ fileError }}</p>
      </template>
      <p v-if="sampleMode === 'vision'" class="muted small">使用同一張圖比較；不支援圖片或未就緒的來源會顯示原因，不改用文字。</p>
      <label class="check-row"><input type="checkbox" v-model="custom" /> 同時比較指定的 OpenRouter 模型</label>
      <p class="muted small"><a href="https://richardhan.github.io/ai-access-intelligence/" target="_blank" rel="noopener noreferrer">查看免費 AI 研究清單</a>（查額度和資格；不是拾帳辨識準確度排名）。</p>
      <ModelPicker v-if="custom" v-model="customId" :kind="kind" :models="catalog" />
      <p class="muted small">測試內容會送給已就緒的來源；填有 API 金鑰時也會送到 OpenRouter。勾選指定付費模型可能計費。比較結果不會寫入帳本。</p>
      <button class="btn ghost" :disabled="running || listening || (kind === 'text' && !(sampleMode === 'voice' ? transcript : input).trim()) || (custom && !customId)" @click="compare">
        {{ running ? '比較中…' : '開始比較' }}
      </button>
    </fieldset>
    <p v-if="error" role="alert">{{ error }}</p>
    <article :class="{ complete: row.result }" v-for="row in rows" :key="row.title + (row.choice.customId || '')" class="card stack">
      <header class="result-heading"><strong>{{ row.title }}</strong>
      <small role="status">{{ row.status }} {{ row.seconds ? '· ' + row.seconds + ' 秒' : '' }}</small></header>
      <template v-if="row.result">
        <small class="model-id">回應模型 {{ row.result.modelUsed }}</small>
        <div v-for="(tx, index) in row.result.transactions" :key="index">
          <strong>{{ tx.type }} {{ tx.amount }} 元</strong> · {{ tx.note || '無備註' }}<br />
          <small>{{ tx.date || '未辨識日期' }} · {{ tx.category }} · {{ tx.account || '未辨識付款方式' }}</small>
        </div>
        <button class="btn ghost" :disabled="running" @click="choose(row)">選用{{ row.title }}</button>
      </template>
    </article>
    <p v-if="selection" role="status">已選擇 {{ selection }}，按下方「儲存 AI 設定」套用。</p>
  </section>
</template>

<style scoped>
.compare-input { border: 0; padding: 0; margin: 0; min-width: 0; }
article { overflow-wrap: anywhere; box-shadow: none; background: #faf9f5; }
article.complete { background: #f1f7f2; border-color: #c3d7cb; }
.result-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 12px; }
.result-heading small { color: var(--muted); }
.complete .result-heading small { color: #235c48; }
.model-id { font-family: ui-monospace, monospace; color: var(--muted); }
.compare-input > label:not(.check-row) { display: grid; gap: 6px; font-weight: 600; }
.compare-input textarea, .compare-input select, .compare-input input[type=file] { width: 100%; min-width: 0; padding: 10px; background: white; border: 1px solid var(--line); border-radius: 10px; }
section { border-top: 1px solid var(--line); padding-block-start: 16px; }
h3 { margin: 0; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; clip-path: inset(50%); overflow: hidden; }
label:focus-within { outline: 2px solid currentColor; outline-offset: 2px; }
.receipt-preview { max-width: 100%; max-height: 200px; object-fit: contain; justify-self: start; }
</style>
