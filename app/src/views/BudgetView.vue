<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { EXPENSE_CATEGORIES } from '../constants'
import { useApp } from '../composables/useApp'
import { currentMonth, formatMonthLabel, formatTWD } from '../dates'
import {
  DEFAULT_WARN_PERCENT,
  TOTAL_BUDGET,
  budgetLines,
  hasBudgets,
  normalizeBudgetSettings,
  type BudgetSettings,
} from '../budget'
import {
  budgetAlertStatus,
  canPostBudgetAlerts,
  markBudgetsSeen,
  openBudgetAlertSettings,
  requestBudgetAlertPermission,
  type BudgetAlertStatus,
} from '../budgetAlert'
import { storage } from '../storage'

const { state } = useApp()
const month = currentMonth()
const saved = ref<BudgetSettings>(normalizeBudgetSettings(null))
const inputs = reactive<Record<string, string | number>>({})
const warnPercent = ref(DEFAULT_WARN_PERCENT)
const status = ref<BudgetAlertStatus | null>(null)
const error = ref('')
const message = ref('')
const busy = ref(false)

/** Preset expense categories plus any other category already used for expenses. */
const categories = computed(() => {
  const list: string[] = [...EXPENSE_CATEGORIES]
  for (const tx of state.transactions) {
    const category = tx.category.trim()
    if (tx.type === '支出' && category && !list.includes(category)) list.push(category)
  }
  return list
})

const lines = computed(() => budgetLines(state.transactions, month, saved.value))

function fill(settings: BudgetSettings) {
  for (const key of Object.keys(inputs)) delete inputs[key]
  for (const [key, limit] of Object.entries(settings.limits)) inputs[key] = String(limit)
  warnPercent.value = settings.warnPercent
}

onMounted(async () => {
  try {
    saved.value = await storage.getBudgetSettings()
    fill(saved.value)
    status.value = await budgetAlertStatus()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
})

function draftSettings(): BudgetSettings {
  const limits: Record<string, number> = {}
  for (const [key, text] of Object.entries(inputs)) {
    const n = Number(String(text).replace(/[,\s]/g, ''))
    if (Number.isFinite(n) && n > 0) limits[key] = n
  }
  return normalizeBudgetSettings({ limits, warnPercent: warnPercent.value })
}

async function save() {
  error.value = message.value = ''
  busy.value = true
  try {
    const next = draftSettings()
    await storage.setBudgetSettings(next)
    saved.value = next
    fill(next)
    // What this page already shows is not news: only later records send a reminder.
    await markBudgetsSeen(state.transactions, month, next)
    if (hasBudgets(next) && status.value?.canAsk) status.value = await requestBudgetAlertPermission()
    message.value = hasBudgets(next) ? '已儲存。之後記帳讓某個預算達到門檻或超支時，會跳通知提醒你。' : '已清除所有預算。'
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function enableNotifications() {
  error.value = ''
  try {
    if (status.value?.canAsk) status.value = await requestBudgetAlertPermission()
    else await openBudgetAlertSettings()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function percentText(ratio: number): string {
  return Math.floor(ratio * 100) + '%'
}
</script>

<template>
  <div class="page stack">
    <header>
      <h1 class="page-title">每月預算</h1>
      <p class="page-sub">替分類設每月上限。記帳後某個分類花到門檻或超支，會跳一則通知提醒你。預算只存在這支手機。</p>
    </header>
    <p v-if="error" class="banner error" role="alert">{{ error }}</p>
    <p v-if="message" class="banner ok" role="status">{{ message }}</p>
    <p v-if="!canPostBudgetAlerts" class="banner warn">只有 Android App 會跳通知，這裡仍可設定與查看預算。</p>
    <div v-else-if="status && !status.enabled && hasBudgets(saved)" class="banner warn stack">
      <span>「拾帳」的通知目前是關閉的，到門檻時不會提醒你。</span>
      <button type="button" class="btn secondary" @click="enableNotifications">開啟通知</button>
    </div>

    <div class="card stack" aria-label="本月預算進度">
      <strong>{{ formatMonthLabel(month) }}進度</strong>
      <p v-if="!lines.length" class="muted small">還沒有設定預算。</p>
      <div v-for="line in lines" :key="line.key" class="budget-line">
        <div class="row space small">
          <span>{{ line.label }}</span>
          <span class="amount" :class="{ expense: line.level === 'over' }">{{ formatTWD(line.spent) }} / {{ formatTWD(line.limit) }}</span>
        </div>
        <div class="track"><div class="fill" :class="line.level" :style="{ width: Math.min(100, line.ratio * 100) + '%' }" /></div>
        <div class="muted small">
          <template v-if="line.level === 'over'">已超支 {{ formatTWD(-line.remaining) }}（{{ percentText(line.ratio) }}）</template>
          <template v-else>{{ percentText(line.ratio) }}，還剩 {{ formatTWD(line.remaining) }}</template>
        </div>
      </div>
      <p class="muted small">只算已填台幣金額的支出；金額還空著的記錄（例如外幣尚未換算）不算進去。</p>
    </div>

    <div class="card stack" aria-label="設定每月預算">
      <strong>每月上限（TWD）</strong>
      <p class="muted small">留白就是不設預算。</p>
      <div class="budget-grid">
        <label class="field">
          <span>總支出</span>
          <input v-model="inputs[TOTAL_BUDGET]" type="number" inputmode="numeric" min="0" step="100" placeholder="不設" aria-label="總支出每月上限" />
        </label>
        <label v-for="category in categories" :key="category" class="field">
          <span>{{ category }}</span>
          <input v-model="inputs[category]" type="number" inputmode="numeric" min="0" step="100" placeholder="不設" :aria-label="category + '每月上限'" />
        </label>
      </div>
      <label class="field">
        <span>提醒門檻</span>
        <select v-model.number="warnPercent" aria-label="提醒門檻">
          <option :value="70">花到 70% 時提醒</option>
          <option :value="80">花到 80% 時提醒</option>
          <option :value="90">花到 90% 時提醒</option>
        </select>
      </label>
      <p class="muted small">每個預算每月最多提醒兩次：到門檻一次、超過上限一次。</p>
      <button type="button" class="btn accent" :disabled="busy" @click="save">{{ busy ? '儲存中…' : '儲存預算' }}</button>
    </div>
    <router-link to="/settings">返回設定</router-link>
  </div>
</template>

<style scoped>
.page { gap: 16px; }
.page-sub, .banner { margin: 0; }
.space { justify-content: space-between; }
.budget-line { display: flex; flex-direction: column; gap: 4px; }
.track { height: 8px; background: var(--bg-deep); border-radius: 99px; overflow: hidden; }
.fill { height: 100%; background: var(--accent); border-radius: 99px; }
.fill.near { background: #d97706; }
.fill.over { background: var(--expense); }
.budget-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.field span { font-size: 0.82rem; color: var(--muted); }
</style>
