<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { App as CapacitorApp } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { useApp } from '../composables/useApp'
import {
  mealDraft, mealReminder, mealReminderAvailable, pendingMealTarget, rememberMealReminder, syncMealEntries,
  type MealHabit, type MealStatus, type MealStay,
} from '../mealReminder'

const app = useApp()
const { stageDrafts, reviewBook, reviewBusy } = app
const route = useRoute()
const router = useRouter()
const available = mealReminderAvailable()
const status = ref<MealStatus>()
const habits = ref<MealHabit[]>([])
const stays = ref<MealStay[]>([])
const stay = ref<MealStay>()
const busy = ref(false)
const message = ref('')
const error = ref('')

const statusLabel: Record<MealStay['status'], string> = {
  reminded: '已提醒', recorded: '已記帳', dismissed: '你說不用記', habit: '符合習慣，沒提醒', other: '沒提醒',
}
const ready = computed(() => Boolean(status.value?.location && status.value.background && status.value.notifications))
const timeLabel = (value: number) => new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(value)

async function refresh() {
  if (!available) return
  const [s, h, list] = await Promise.all([mealReminder.getStatus(), mealReminder.listHabits(), mealReminder.listStays()])
  status.value = s
  await rememberMealReminder(s.enabled)
  habits.value = h.habits
  stays.value = list.stays
}

async function open(target: string | undefined) {
  if (!available || !target || target === 'habits') return
  try {
    stay.value = await mealReminder.getStay({ id: target })
    error.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : '找不到這次停留。'
  }
}

async function run(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  message.value = ''
  try {
    await task()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

// Each permission is its own step: Android only shows 「一律允許」 after 「使用期間允許」.
function turnOn() {
  return run(async () => {
    let s = await mealReminder.requestLocation()
    if (s.location && !s.background) s = await mealReminder.requestBackground()
    if (!s.notifications) s = await mealReminder.requestNotifications()
    status.value = s
    if (!s.location || !s.background) {
      error.value = '需要把拾帳的位置權限設成「一律允許」才能在背景提醒。'
      return
    }
    status.value = await mealReminder.setEnabled({ enabled: true })
    await rememberMealReminder(true)
    await syncMealEntries(app).catch(() => {})
    message.value = s.notifications ? '已開啟。午餐和晚餐時段結束後半小時會檢查一次。' : '已開啟，但通知被關掉了，提醒會看不到。'
  })
}

function turnOff() {
  return run(async () => {
    status.value = await mealReminder.setEnabled({ enabled: false })
    await rememberMealReminder(false)
    message.value = '已關閉，並刪除手機上的位置紀錄。學到的習慣會保留，可在下面刪除。'
  })
}

function pick(place?: string) {
  const current = stay.value
  if (!current) return
  return run(async () => {
    await stageDrafts([mealDraft(current, place)], { kind: 'location', notice: current.text }, reviewBook.value)
    await mealReminder.resolveStay({ id: current.id, status: 'recorded' })
    stay.value = undefined
    await router.push('/review')
  })
}

function noExpense() {
  const current = stay.value
  if (!current) return
  return run(async () => {
    await mealReminder.resolveStay({ id: current.id, status: 'dismissed' })
    stay.value = undefined
    message.value = '好，這次不記。同一個時段和地點連續兩週都這樣，就會當成習慣不再提醒。'
    await refresh()
  })
}

function removeHabit(habit: MealHabit) {
  return run(async () => {
    await mealReminder.deleteHabit({ id: habit.id })
    await refresh()
  })
}

function test() {
  return run(async () => {
    const demo = await mealReminder.testReminder()
    message.value = '已送出一則測試提醒（地點和店名是假的，不會拿來學習慣）。'
    await refresh()
    stay.value = demo
  })
}

let resume: Promise<PluginListenerHandle> | undefined
onMounted(async () => {
  await refresh().catch(() => {})
  const target = (route.query.stay as string | undefined) || pendingMealTarget.value
  pendingMealTarget.value = undefined
  await open(target)
  // Coming back from Android settings after picking 「一律允許」.
  if (Capacitor.isNativePlatform()) resume = CapacitorApp.addListener('resume', () => { void refresh().catch(() => {}) })
})
watch(() => route.query.stay, (target) => { void open(target as string | undefined) })
watch(pendingMealTarget, (target) => {
  if (!target) return
  pendingMealTarget.value = undefined
  void open(target)
})
onUnmounted(() => { void resume?.then(h => h.remove()) })
</script>

<template>
  <div class="page stack">
    <h1 class="page-title">漏記餐費提醒</h1>
    <p class="page-sub">午餐或晚餐時段在某個地方待了一陣子、卻沒有記帳時，提醒你補記，並猜是哪間店。</p>

    <p v-if="!available" class="card muted">這個功能只在 Android App 裡可用。</p>

    <div v-if="stay" class="card stack">
      <h2 style="margin: 0">{{ stay.meal }}要補記嗎？</h2>
      <p style="margin: 0">{{ stay.text }}</p>
      <span class="muted small">{{ stay.date }} {{ timeLabel(stay.start) }}–{{ timeLabel(stay.end) }}（台北時間）</span>
      <p class="muted small" style="margin: 0">選一間店，會帶入日期、{{ stay.meal }}和店名，到待確認清單只要填金額。</p>
      <button v-for="place in stay.places" :key="place" class="btn accent block" :disabled="busy || reviewBusy" @click="pick(place)">
        在「{{ place }}」吃
      </button>
      <button class="btn ghost block" :disabled="busy || reviewBusy" @click="pick()">
        {{ stay.places.length ? '都不是，店名我自己填' : '補記' + stay.meal }}
      </button>
      <button class="btn ghost block" :disabled="busy" @click="noExpense">不用記（沒花錢）</button>
      <small v-if="stay.places.length">店名資料 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap 貢獻者</a></small>
    </div>

    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" class="banner error" role="alert">{{ error }}</p>

    <div v-if="available && status" class="card stack">
      <div class="row space">
        <h2 style="margin: 0">提醒</h2>
        <strong>{{ status.enabled ? '開啟中' : '關閉' }}</strong>
      </div>
      <ul class="small" style="margin: 0; padding-left: 20px">
        <li>位置權限：{{ status.location ? (status.background ? '一律允許 ✓' : '只在使用期間，需要改成一律允許') : '尚未允許' }}</li>
        <li v-if="status.location && !status.precise">位置是「大概位置」，猜不出店名；請在 Android 設定開啟「使用精確位置」。</li>
        <li>通知：{{ status.notifications ? '允許 ✓' : '尚未允許' }}</li>
        <li v-if="!status.battery">電池：建議到推播通知記帳設定把電池用量改成「不受限制」，提醒才不會延遲。</li>
      </ul>
      <button v-if="!status.enabled || !ready" class="btn accent block" :disabled="busy" @click="turnOn">開啟提醒</button>
      <button v-if="status.location && (!status.background || !status.precise)" class="btn ghost block" :disabled="busy" @click="mealReminder.openSettings()">開啟 Android 設定改權限</button>
      <button v-if="status.enabled" class="btn ghost block" :disabled="busy" @click="turnOff">關閉提醒</button>
      <p class="muted small" style="margin: 0">
        只在 11:00–14:00 和 17:00–20:30 每 15 分鐘取一次位置，存在這支手機上，兩天後刪除。
        要猜店名時，會把停留點的約略座標送到 OpenStreetMap 查附近餐廳，地區名稱由 Android 的地圖服務提供。
        已經記帳、或付款推播在那個時段出現過，就不會提醒。
      </p>
      <button v-if="status.enabled" class="btn ghost block" :disabled="busy" @click="test">送一則測試提醒</button>
    </div>

    <div v-if="available && status" class="card stack">
      <h2 style="margin: 0">學到的習慣</h2>
      <p class="muted small" style="margin: 0">
        同一個時段在同一個地方、連續兩週都沒花錢（例如每週二晚上在家吃），或一週內有三天這樣，就當成習慣，之後那時段在那裡不提醒；不在那裡才會問你。猜錯就刪掉。
      </p>
      <p v-if="!habits.length" class="muted small" style="margin: 0">還沒有。</p>
      <div v-for="habit in habits" :key="habit.id" class="row space">
        <span>{{ habit.label }}</span>
        <button class="btn ghost" :disabled="busy" @click="removeHabit(habit)">刪除</button>
      </div>
    </div>

    <div v-if="available && stays.length" class="card stack">
      <h2 style="margin: 0">最近偵測到的停留</h2>
      <div v-for="item in stays" :key="item.id" class="stack" style="gap: 2px">
        <span>{{ item.date }} {{ item.meal }} {{ timeLabel(item.start) }} · {{ item.area || '未知地區' }} · {{ item.minutes }} 分鐘</span>
        <span class="muted small">
          {{ statusLabel[item.status] }}{{ item.places.length ? ' · 附近：' + item.places.slice(0, 3).join('、') : '' }}
          <a v-if="item.status === 'reminded'" href="#" @click.prevent="open(item.id)">補記</a>
        </span>
      </div>
    </div>
  </div>
</template>
