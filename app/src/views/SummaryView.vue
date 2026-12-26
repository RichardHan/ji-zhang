<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { hasAnyLocalReady, writeMonthlyInsight } from '../ai'
import { useApp } from '../composables/useApp'
import { currentMonth, formatDateLabel, formatMonthLabel, formatTWD, monthKey, todayISO } from '../dates'
import { change, compareCategories, findRecurring, monthTotals, shiftMonthKey, type CategoryRow, type Change, type RecurringCharge } from '../monthlyStats'

const { state, aiSettings } = useApp()
const insight = ref('')
const insightError = ref('')
const insightNotice = ref('')
const insightLoading = ref(false)
const localReady = ref(false)
onMounted(async () => {
  localReady.value = await hasAnyLocalReady({ aiProvider: state.aiProvider, localModelId: state.localModelId, enableNanoFallback: state.enableNanoFallback })
})

const canAnalyze = computed(() => state.aiProvider === 'nano' ? localReady.value : Boolean(state.openRouterKey || localReady.value))

const months = computed(() => {
  const set = new Set(state.transactions.map((t) => monthKey(t.date)).filter(Boolean))
  set.add(currentMonth())
  set.add(state.selectedMonth)
  return Array.from(set).sort().reverse()
})

// Amounts are TWD; records whose amount is not filled in (e.g. foreign, not converted) are
// left out of every total and listed instead. See monthlyStats.ts.
const totals = computed(() => monthTotals(state.transactions, state.selectedMonth))
const previousTotals = computed(() => monthTotals(state.transactions, shiftMonthKey(state.selectedMonth, -1)))
const income = computed(() => totals.value.income)
const expense = computed(() => totals.value.expense)
const net = computed(() => income.value - expense.value)
const expenseChange = computed(() => change(expense.value, previousTotals.value.expense))
const incomeChange = computed(() => change(income.value, previousTotals.value.income))

const categoryRows = computed(() => compareCategories(state.transactions, state.selectedMonth))
const byCategory = computed(() =>
  categoryRows.value.filter((c) => c.amount > 0).map(({ category, amount }) => ({ category, amount })),
)

const maxCat = computed(() => Math.max(1, ...categoryRows.value.map((c) => c.amount)))

const recurring = computed(() => findRecurring(state.transactions, state.selectedMonth))
const recurringPaid = computed(() => recurring.value.filter((r) => r.thisMonth))
const recurringPaidTotal = computed(() => recurringPaid.value.reduce((sum, r) => sum + (r.thisMonth?.amount ?? 0), 0))

function signedPercent(ratio: number): string {
  const pct = Math.round(Math.abs(ratio) * 100)
  return (ratio >= 0 ? '+' : '−') + pct + '%'
}

/** "比上月多 NT$1,200（+12%）" for a monthly total. */
function vsLastMonth(c: Change, previous: number): string {
  if (c.delta === 0) return previous ? '和上月一樣' : '上月也沒有'
  if (previous === 0) return '上月沒有記錄'
  return (c.delta > 0 ? '比上月多 ' : '比上月少 ') + formatTWD(Math.abs(c.delta)) + (c.ratio === null ? '' : `（${signedPercent(c.ratio)}）`)
}

/** Short change for a category row. */
function categoryVs(c: CategoryRow): string {
  if (c.delta === 0) return '和上月一樣'
  if (c.previous === 0) return '上月沒有'
  if (c.amount === 0) return '本月沒有'
  return (c.delta > 0 ? '多 ' : '少 ') + formatTWD(Math.abs(c.delta)) + (c.ratio === null ? '' : `（${signedPercent(c.ratio)}）`)
}

/** Spending more is shown in the expense colour, earning more in the income colour. */
function tone(delta: number, kind: '支出' | '收入'): string {
  if (delta === 0) return ''
  return (delta > 0) === (kind === '支出') ? 'worse' : 'better'
}

function recurringStatus(r: RecurringCharge): { text: string; tone: string } {
  if (r.thisMonth) return { text: '已扣 ' + formatDateLabel(r.thisMonth.date), tone: 'paid' }
  const today = todayISO()
  const thisMonth = monthKey(today)
  if (state.selectedMonth > thisMonth || (state.selectedMonth === thisMonth && Number(today.slice(8, 10)) <= r.day + 3)) {
    return { text: `預計 ${r.day} 號左右`, tone: 'expected' }
  }
  return { text: '本月沒看到', tone: 'missing' }
}

function shiftMonth(delta: number) {
  state.selectedMonth = shiftMonthKey(state.selectedMonth, delta)
  insightNotice.value = ''
  insight.value = ''
}

async function generateInsight() {
  insightError.value = insightNotice.value = ''
  insightLoading.value = true
  try {
    const result = await writeMonthlyInsight(aiSettings(), {
      month: formatMonthLabel(state.selectedMonth),
      income: income.value,
      expense: expense.value,
      byCategory: byCategory.value,
    })
    insight.value = result.text
    insightNotice.value = result.notice ?? ''
  } catch (err) {
    insightError.value = err instanceof Error ? err.message : String(err)
  } finally {
    insightLoading.value = false
  }
}

</script>

<template>
  <div class="page">
    <h1 class="page-title">月報</h1>
    <p class="page-sub">這個月的收支與分類，資料來自你的 Google 試算表。</p>

    <div class="row space" style="margin-bottom: 16px">
      <button class="btn ghost" @click="shiftMonth(-1)">上月</button>
      <select v-model="state.selectedMonth" style="min-height: 48px; border-radius: 12px; border: 1px solid var(--line); padding: 0 12px; background: #fff">
        <option v-for="m in months" :key="m" :value="m">{{ formatMonthLabel(m) }}</option>
      </select>
      <button class="btn ghost" @click="shiftMonth(1)">下月</button>
    </div>

    <div class="stat-grid">
      <div class="stat">
        <div class="label">支出</div>
        <div class="value amount expense">{{ formatTWD(expense) }}</div>
        <div class="vs" :class="tone(expenseChange.delta, '支出')">{{ vsLastMonth(expenseChange, previousTotals.expense) }}</div>
      </div>
      <div class="stat">
        <div class="label">收入</div>
        <div class="value amount income">{{ formatTWD(income) }}</div>
        <div class="vs" :class="tone(incomeChange.delta, '收入')">{{ vsLastMonth(incomeChange, previousTotals.income) }}</div>
      </div>
    </div>
    <div class="stat" style="margin-top: 10px">
      <div class="label">結餘</div>
      <div class="value amount" :class="net >= 0 ? 'income' : 'expense'">{{ formatTWD(net) }}</div>
    </div>

    <p v-if="totals.uncounted.length" class="banner warn" role="status" style="margin-top: 12px">
      有 {{ totals.uncounted.length }} 筆金額還沒填（例如外幣還沒換算成台幣），沒有算進總計。可以到<router-link to="/list">明細</router-link>補上台幣金額。
    </p>
    <details v-if="totals.foreignNoted.length" class="foreign small muted">
      <summary>{{ totals.foreignNoted.length }} 筆備註提到外幣，已照記錄的台幣金額計入</summary>
      <div v-for="t in totals.foreignNoted" :key="t.id" class="foreign-row">
        <span>{{ formatDateLabel(t.date) }} {{ t.note }}</span>
        <span class="amount">{{ formatTWD(t.amount) }}</span>
      </div>
      <p style="margin: 6px 0 0">如果其中有金額其實是外幣原價，請到明細改成台幣。</p>
    </details>

    <div class="card" style="margin-top: 16px">
      <h3 style="margin: 0 0 8px">支出分類</h3>
      <div v-if="!byCategory.length" class="muted small">這個月還沒有支出。</div>
      <div v-for="c in categoryRows" :key="c.category" class="cat">
        <div class="bar">
          <div>{{ c.category }}</div>
          <div class="track"><div class="fill" :style="{ width: (c.amount / maxCat) * 100 + '%' }" /></div>
          <div class="amount" style="text-align: right">{{ formatTWD(c.amount) }}</div>
        </div>
        <div class="cat-vs small">
          <span class="muted">上月 {{ formatTWD(c.previous) }}</span>
          <span :class="tone(c.delta, '支出')">{{ categoryVs(c) }}</span>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top: 16px">
      <h3 style="margin: 0 0 4px">每月固定扣款</h3>
      <p v-if="recurring.length" class="muted small" style="margin: 0 0 8px">
        本月已扣 {{ formatTWD(recurringPaidTotal) }}（{{ recurringPaid.length }}／{{ recurring.length }} 筆）
      </p>
      <div v-else class="muted small">還沒找到固定扣款。同一個商家連續兩個月以上、金額相近，就會列在這裡。</div>
      <div v-for="r in recurring" :key="r.key" class="fixed-row">
        <div class="fixed-main">
          <div class="fixed-name">{{ r.label }}</div>
          <div class="muted small">{{ r.category }} · 每月 {{ r.day }} 號左右 · 連續 {{ r.streak }} 個月</div>
        </div>
        <div class="fixed-side">
          <div class="amount expense">{{ formatTWD(r.thisMonth?.amount ?? r.amount) }}</div>
          <span class="tag" :class="recurringStatus(r).tone">{{ recurringStatus(r).text }}</span>
        </div>
      </div>
    </div>

    <div class="card stack" style="margin-top: 16px">
      <strong>AI 觀察</strong>
      <p v-if="insightNotice" class="banner warn" role="status">{{ insightNotice }}</p>
      <div v-if="insightError" class="banner error">{{ insightError }}</div>
      <p v-if="insight" style="margin: 0; line-height: 1.6">{{ insight }}</p>
      <button class="btn secondary" :disabled="insightLoading || !canAnalyze" @click="generateInsight">
        {{ insightLoading ? '撰寫中…' : insight ? '再寫一次' : '請 AI 寫一段觀察' }}
      </button>
      <p v-if="canAnalyze && state.aiProvider === 'auto' && state.openRouterKey" class="muted small">依設定順序嘗試。若輪到 OpenRouter，會把本月摘要資料送到雲端免費模型。</p>
      <p v-if="!canAnalyze && state.aiProvider === 'nano'" class="muted small">裝置上的 Gemini Nano 尚未就緒。</p>
      <p v-else-if="!canAnalyze" class="muted small">請先在設定裡下載本機模型或填入 OpenRouter 金鑰（預設會自動選免費模型）。</p>
    </div>
  </div>
</template>

<style scoped>
.vs { margin-top: 4px; font-size: 0.78rem; color: var(--muted); }
.worse { color: var(--expense); }
.better { color: var(--income); }
.cat { padding: 2px 0 6px; border-bottom: 1px solid var(--line); }
.cat:last-child { border-bottom: 0; }
.cat .bar { margin: 6px 0 2px; }
.cat-vs { display: flex; justify-content: space-between; gap: 8px; padding-left: 72px; }
.foreign { margin-top: 10px; }
.foreign summary { cursor: pointer; }
.foreign-row { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; }
.fixed-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--line);
}
.fixed-main { min-width: 0; }
.fixed-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fixed-side { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex-shrink: 0; }
.tag { font-size: 0.75rem; border-radius: 99px; padding: 2px 8px; white-space: nowrap; }
.tag.paid { background: var(--accent-soft); color: #0b4f45; }
.tag.expected { background: var(--bg-deep); color: var(--muted); }
.tag.missing { background: #fff4d6; color: #6b4e00; }
</style>
