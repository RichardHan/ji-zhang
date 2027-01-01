<script setup lang="ts">
import type { PluginListenerHandle } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useApp } from '../composables/useApp'
import { PRESET_NOTIFICATION_APPS, packageAllowed, BLOCKED_NOTIFICATION_PACKAGES, bulkSelectPackages } from '../notification'
import {
  canCaptureNotifications,
  captureStatus,
  drainCapturedNotifications,
  lastDrain,
  notificationCapture,
  refreshCaptureStatus,
} from '../notificationCapture'
import { storage } from '../storage'
import { clearNotificationLog, loadNotificationLog, notificationLog } from '../notificationLog'

const app = useApp()
const error = ref('')
const message = ref('')
const busy = ref(false)
const customInput = ref('')
const aiFallback = ref(false)
const status = captureStatus

const presetIds = new Set(PRESET_NOTIFICATION_APPS.map((item) => item.packageName))
const groups = [
  { title: '支付 App', apps: PRESET_NOTIFICATION_APPS.filter((item) => item.kind === 'payment') },
  { title: '銀行與信用卡 App', apps: PRESET_NOTIFICATION_APPS.filter((item) => item.kind === 'bank') },
]
const selected = computed(() => new Set(status.value?.packages ?? []))
const custom = computed(() => (status.value?.packages ?? []).filter((id) => !presetIds.has(id)))
const installed = computed(() => new Set(status.value?.installed ?? []))
const restrictedSettings = computed(() => (status.value?.sdk ?? 0) >= 33)
const ready = computed(() => Boolean(status.value?.enabled && status.value.access && status.value.connected && status.value.packages.length))
const summary = computed(() => {
  const current = status.value
  if (!current) return '檢查中…'
  if (!current.enabled) return '已關閉'
  if (!current.access) return '尚未取得通知存取權'
  if (!current.connected) return '服務未連線（可能被系統關閉）'
  if (!current.packages.length) return '還沒勾選任何 App'
  return '運作中，監聽 ' + current.packages.length + ' 個 App'
})

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    await action()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

// Every change is saved immediately; the native service reads the same config.
function save(enabled: boolean, packages: string[]) {
  return run(async () => {
    status.value = await notificationCapture.setConfig({ enabled, packages })
  })
}

function toggleEnabled(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked
  return save(enabled, status.value?.packages ?? [])
}

function togglePackage(id: string, on: boolean) {
  const packages = new Set(status.value?.packages ?? [])
  if (on) packages.add(id)
  else packages.delete(id)
  return save(status.value?.enabled ?? false, [...packages])
}

type Group = (typeof groups)[number]

const groupIds = (group: Group) => group.apps.map((item) => item.packageName)
// "全選" targets the installed apps of the group; with none installed it covers the whole group.
function selectTargets(group: Group) {
  const ids = groupIds(group)
  const present = ids.filter((id) => installed.value.has(id))
  return present.length ? present : ids
}
const selectLabel = (group: Group) => (groupIds(group).some((id) => installed.value.has(id)) ? '全選已安裝' : '全選')
const allSelected = (group: Group) => selectTargets(group).every((id) => selected.value.has(id))
const noneSelected = (group: Group) => !groupIds(group).some((id) => selected.value.has(id))

function bulkToggle(group: Group, on: boolean) {
  const packages = bulkSelectPackages(status.value?.packages ?? [], groupIds(group), status.value?.installed ?? [], on)
  return save(status.value?.enabled ?? false, packages)
}

function addCustom() {
  const id = customInput.value.trim()
  if (BLOCKED_NOTIFICATION_PACKAGES.includes(id)) {
    error.value = '聊天、簡訊與郵件 App 一律不讀取，無法加入。'
    return
  }
  if (!packageAllowed(id)) {
    error.value = '請輸入 Android 套件名稱，例如 com.example.bank。'
    return
  }
  customInput.value = ''
  return togglePackage(id, true)
}

function openSystem(action: () => Promise<void>) {
  return run(action)
}

const showLog = ref(false)

async function toggleLog() {
  if (!showLog.value) await loadNotificationLog()
  showLog.value = !showLog.value
}

function logTime(at: number): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(at))
}

async function toggleAi(event: Event) {
  aiFallback.value = (event.target as HTMLInputElement).checked
  await storage.setNotificationAiFallback(aiFallback.value)
}

function drainNow() {
  return run(async () => {
    const added = await drainCapturedNotifications(app)
    message.value = added ? `已加入 ${added} 筆待確認記錄。` : '沒有新的推播記錄。'
  })
}

let resume: Promise<PluginListenerHandle> | undefined
let captured: Promise<PluginListenerHandle> | undefined
let poll: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  aiFallback.value = await storage.getNotificationAiFallback()
  if (!canCaptureNotifications) return
  // Coming back from Android settings: show the new permission / battery state.
  const refresh = () => { void refreshCaptureStatus().catch(() => undefined) }
  resume = CapacitorApp.addListener('resume', refresh)
  captured = notificationCapture.addListener('captured', refresh)
  // Android binds the listener a moment after access is granted; keep the status current.
  poll = setInterval(() => { if (status.value?.enabled && !busy.value) refresh() }, 2000)
  await run(async () => { await refreshCaptureStatus() })
})
onUnmounted(() => {
  if (poll) clearInterval(poll)
  void resume?.then((listener) => listener.remove())
  void captured?.then((listener) => listener.remove())
})
</script>

<template>
  <div class="page stack">
    <header>
      <h1 class="page-title">推播通知記帳</h1>
      <p class="page-sub">讀取你勾選的支付、銀行 App 消費推播，整理成待確認記錄。確認之前不會寫入 Google 試算表。</p>
    </header>
    <p v-if="!canCaptureNotifications" class="banner warn">只有 Android App 支援推播通知記帳。</p>
    <p v-if="error" class="banner error" role="alert">{{ error }}</p>
    <p v-if="message" class="banner ok" role="status">{{ message }}</p>

    <template v-if="canCaptureNotifications && status">
      <div class="card stack" aria-label="推播通知記帳狀態">
        <label class="check-row">
          <input type="checkbox" :checked="status.enabled" :disabled="busy" @change="toggleEnabled" />
          開啟推播通知記帳
        </label>
        <p class="small" role="status"><strong>狀態：{{ summary }}</strong></p>
        <ul class="small status-list">
          <li>通知存取權：{{ status.access ? '已授權' : '未授權' }}</li>
          <li>監聽服務：{{ status.connected ? '已連線' : '未連線' }}</li>
          <li>電池用量：{{ status.batteryUnrestricted ? '不受限制' : '受省電限制，可能漏接推播' }}</li>
          <li>等待整理：{{ status.queued }} 則</li>
        </ul>
        <p v-if="lastDrain" class="muted small">上次整理：加入 {{ lastDrain.added }} 筆待確認記錄。</p>

        <template v-if="status.enabled && !status.access">
          <p class="banner warn">要先允許「拾帳」讀取通知，才能記錄消費推播。</p>
          <ol v-if="restrictedSettings" class="small steps">
            <li>按下方「開啟應用程式資訊」。</li>
            <li>點右上角「⋮」選單，選「允許受限制的設定」（側載 App 在 Android 13 以上才需要；沒有這個選項就跳過）。</li>
            <li>回來按「開啟通知存取權」，找到「拾帳」並開啟。</li>
          </ol>
          <button v-if="restrictedSettings" type="button" class="btn ghost" :disabled="busy" @click="openSystem(notificationCapture.openAppDetails)">開啟應用程式資訊</button>
          <button type="button" class="btn secondary" :disabled="busy" @click="openSystem(notificationCapture.openAccessSettings)">開啟通知存取權</button>
        </template>
        <template v-else-if="status.enabled && !status.connected">
          <p class="banner warn">已授權，但系統目前沒有啟動監聽服務。可以重新連線；若仍未連線，請到通知存取權把「拾帳」關掉再打開。</p>
          <button type="button" class="btn secondary" :disabled="busy" @click="openSystem(notificationCapture.rebind)">重新連線服務</button>
          <button type="button" class="btn ghost" :disabled="busy" @click="openSystem(notificationCapture.openAccessSettings)">開啟通知存取權</button>
        </template>
        <template v-if="status.enabled && !status.batteryUnrestricted">
          <p class="banner warn">三星 One UI 會讓背景 App 休眠。建議把「拾帳」的電池用量設為「不受限制」，避免漏接推播。</p>
          <button type="button" class="btn ghost" :disabled="busy" @click="openSystem(notificationCapture.requestBatteryUnrestricted)">設為不受限制</button>
        </template>
        <button v-if="ready && status.queued" type="button" class="btn ghost" :disabled="busy || !app.reviewBook.value" @click="drainNow">立即整理到待確認清單</button>
      </div>

      <div v-for="group in groups" :key="group.title" class="card stack" :aria-label="group.title">
        <div class="row space group-head">
          <strong>{{ group.title }}</strong>
          <div class="row group-actions">
            <button type="button" class="btn ghost mini" :disabled="busy || allSelected(group)" @click="bulkToggle(group, true)">{{ selectLabel(group) }}</button>
            <button type="button" class="btn ghost mini" :disabled="busy || noneSelected(group)" @click="bulkToggle(group, false)">全不選</button>
          </div>
        </div>
        <label v-for="item in group.apps" :key="item.packageName" class="check-row">
          <input type="checkbox" :checked="selected.has(item.packageName)" :disabled="busy" @change="togglePackage(item.packageName, ($event.target as HTMLInputElement).checked)" />
          <span>{{ item.label }} <small v-if="installed.has(item.packageName)" class="muted">已安裝</small></span>
        </label>
      </div>

      <div class="card stack" aria-label="自訂 App">
        <strong>其他 App（自行輸入套件名稱）</strong>
        <p class="muted small">清單裡沒有你的銀行時，可輸入套件名稱（在 Google Play 網址的 id= 後面）。聊天、簡訊、郵件 App 一律不讀取。</p>
        <label v-for="id in custom" :key="id" class="check-row">
          <input type="checkbox" checked :disabled="busy" @change="togglePackage(id, false)" />
          <code>{{ id }}</code>
        </label>
        <div class="row">
          <input v-model="customInput" class="grow" placeholder="com.example.bank" aria-label="套件名稱" autocapitalize="off" spellcheck="false" />
          <button type="button" class="btn secondary" :disabled="busy || !customInput.trim()" @click="addCustom">加入</button>
        </div>
      </div>

      <div class="card stack">
        <strong>解析方式</strong>
        <p class="muted small">先在手機上用規則讀出金額、商家和日期。讀不到金額時，會照樣放進待確認清單，請你補上。</p>
        <label class="check-row">
          <input type="checkbox" :checked="aiFallback" @change="toggleAi" />
          讀不到金額時改用 AI 再試（依設定的 AI 來源；自動或 OpenRouter 會把這則通知文字送到雲端）
        </label>
        <p class="muted small">每筆推播會記下是用規則還是 AI 讀的，AI 沒回應或失敗也會記下來，只存在手機上。</p>
        <div class="row">
          <button type="button" class="btn secondary" @click="toggleLog">{{ showLog ? '收起推播紀錄' : '查看推播紀錄' }}</button>
          <button v-if="showLog && notificationLog.length" type="button" class="btn ghost" @click="clearNotificationLog">清除紀錄</button>
        </div>
        <template v-if="showLog">
          <p v-if="!notificationLog.length" class="muted small">還沒有紀錄。</p>
          <ul v-else class="small status-list">
            <li v-for="(entry, index) in notificationLog" :key="entry.at + '-' + index">
              <span class="muted">{{ logTime(entry.at) }} {{ entry.app }}</span><br />{{ entry.text }}
            </li>
          </ul>
        </template>
      </div>
    </template>

    <div class="card stack">
      <strong>隱私</strong>
      <ul class="small status-list">
        <li>預設不讀任何 App，只看你勾選的 App。</li>
        <li>含驗證碼、OTP 的通知直接丟棄；系統遮蔽的通知也會略過。</li>
        <li>只保留含金額的消費通知，整理成待確認記錄後就從暫存刪除。除非你開啟 AI 備援，通知文字不會離開手機。</li>
        <li>同一則通知重複跳出只會記一次。不同 App 在 10 分鐘內通知同金額（例如 LINE Pay 和發卡銀行），會合併成一筆待確認記錄，保留較完整的商家名稱和付款方式。</li>
        <li>分不清的情況（同一個 App 兩則內容不同、10 分鐘內有兩筆同金額、商家名稱對不上）不會自動合併，會各自列在待確認清單並註明可能重複。</li>
        <li>與 Gmail、電子發票同一天同金額的記錄會提示可能重複。</li>
      </ul>
    </div>
    <router-link to="/settings">返回設定</router-link>
  </div>
</template>

<style scoped>
.page { gap: 16px; }
.page-sub, .banner { margin: 0; }
.status-list, .steps { margin: 0; padding-inline-start: 20px; }
.group-head { flex-wrap: wrap; }
.group-actions { gap: 8px; }
.btn.mini { min-height: 36px; padding: 0 12px; border-radius: 10px; font-size: 0.85rem; }
</style>
