<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import TransactionForm from '../components/TransactionForm.vue'
import SyncStatus from '../components/SyncStatus.vue'
import { useApp } from '../composables/useApp'
import { formatTWD, todayISO } from '../dates'
import { batchIdOf, csvFileName, transactionsCsv } from '../csvExport'
import { nativeReceipts, receiptPlugin } from '../receiptInput'
import type { DraftTransaction, Transaction } from '../types'

const { state, saveTransaction, removeTransaction, receiptFiles, loadReceipts } = useApp()
const viewing = ref<{ url: string; title: string } | null>(null)
const exporting = ref(false)
const notice = ref('')

onMounted(() => { void loadReceipts().catch(() => undefined) })

function receiptOf(t: Transaction): string | undefined {
  return receiptFiles.get(batchIdOf(t.id))
}

async function exportCsv(mode: 'share' | 'save') {
  const list = filtered.value
  if (!list.length || exporting.value) return
  error.value = ''
  notice.value = ''
  exporting.value = true
  try {
    const csv = transactionsCsv(list, (id) => receiptFiles.has(id))
    const fileName = csvFileName(todayISO(), Boolean(query.value.trim()))
    if (nativeReceipts) {
      const result = await receiptPlugin.exportCsv({ csv, fileName, mode })
      if (result.saved) notice.value = `已存成 ${fileName}（${list.length} 筆）。`
    } else {
      // Browser preview: plain download.
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    exporting.value = false
  }
}
const editing = ref<Transaction | null>(null)
const editForm = ref<DraftTransaction>({
  date: '',
  amount: 0,
  category: '其他',
  account: '',
  note: '',
  type: '支出',
})
const error = ref('')
const query = ref('')

const filtered = computed(() => {
  const q = query.value.trim()
  const list = state.transactions
  if (!q) return list
  return list.filter((t) =>
    [t.note, t.category, t.account, t.date, String(t.amount)].some((v) => v.includes(q)),
  )
})

function startEdit(t: Transaction) {
  editing.value = t
  editForm.value = {
    date: t.date,
    amount: t.amount,
    category: t.category,
    account: t.account,
    note: t.note,
    type: t.type,
  }
}

async function applyEdit() {
  if (!editing.value) return
  error.value = ''
  try {
    await saveTransaction({ ...editing.value, ...editForm.value })
    editing.value = null
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

async function onDelete(t: Transaction) {
  if (!confirm(`確定刪除「${t.note || t.category} ${t.amount}」？`)) return
  error.value = ''
  try {
    await removeTransaction(t)
    if (editing.value?.id === t.id) editing.value = null
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}
</script>

<template>
  <div class="page">
    <div class="row space">
      <div>
        <h1 class="page-title">明細</h1>
        <p class="page-sub">手機上的記錄，可修改或刪除，會自動同步到試算表。</p>
      </div>
    </div>
    <div v-if="error" class="banner error">{{ error }}</div>
    <div v-if="notice" class="banner ok" role="status">{{ notice }}</div>
    <div class="stack">
      <div class="field">
        <label>搜尋</label>
        <input v-model="query" placeholder="備註、類別、金額…" />
      </div>
      <SyncStatus />
      <div class="row">
        <button class="btn ghost grow" :disabled="exporting || !filtered.length" @click="exportCsv('share')">
          分享 CSV（{{ filtered.length }} 筆）
        </button>
        <button v-if="nativeReceipts" class="btn ghost grow" :disabled="exporting || !filtered.length" @click="exportCsv('save')">
          存到手機
        </button>
      </div>
      <p class="muted small" style="margin: 0">匯出目前列出的記錄{{ query.trim() ? '（搜尋結果）' : '' }}，Excel 與 Google 試算表都能直接開啟。</p>
    </div>

    <div v-if="editing" class="card" style="margin-top: 16px">
      <h3>修改記錄</h3>
      <TransactionForm v-model="editForm" submit-label="儲存" @submit="applyEdit" @cancel="editing = null" />
    </div>

    <div class="card" style="padding: 4px 16px; margin-top: 16px">
      <div v-if="!filtered.length" class="muted small" style="padding: 16px 0">沒有符合的記錄。</div>
      <div v-for="t in filtered" :key="t.id" class="tx-item">
        <div>
          <div>{{ t.note || t.category }}</div>
          <div class="meta">{{ t.date }} · {{ t.category }}{{ t.account ? ' · ' + t.account : '' }}</div>
          <div v-if="t.notifiedBy" class="meta">通知：{{ t.notifiedBy }}</div>
          <div class="meta">
            <button type="button" class="link" @click="startEdit(t)">修改</button>
            ·
            <button type="button" class="link" @click="onDelete(t)">刪除</button>
            <template v-if="receiptOf(t)">
              ·
              <button type="button" class="link" @click="viewing = { url: receiptOf(t)!, title: t.note || t.category }">收據原圖</button>
            </template>
          </div>
        </div>
        <div class="amount" :class="t.type === '收入' ? 'income' : 'expense'">
          {{ t.type === '收入' ? '+' : '-' }}{{ formatTWD(t.amount) }}
        </div>
      </div>
    </div>

    <div v-if="viewing" class="modal-backdrop" role="dialog" aria-label="收據原圖" @click.self="viewing = null">
      <div class="sheet stack">
        <div class="row space">
          <h3 style="margin: 0">{{ viewing.title }}</h3>
          <button class="btn ghost" @click="viewing = null">關閉</button>
        </div>
        <img :src="viewing.url" alt="收據原圖" style="width: 100%; max-height: 72dvh; object-fit: contain" />
        <p class="muted small" style="margin: 0">原圖只存在這支手機，解除安裝 App 會一併刪除。</p>
      </div>
    </div>
  </div>
</template>
