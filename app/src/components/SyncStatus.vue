<script setup lang="ts">
import { computed, ref } from 'vue'
import { useApp } from '../composables/useApp'
import { formatSyncTime } from '../dates'

/** Where the phone's ledger stands against the Google Sheet, with a button to sync now. */
const props = defineProps<{ full?: boolean }>()
const { state, sync, syncNow, reloadFromSheet, reviewBusy } = useApp()
const busy = ref(false)
const message = ref('')
const error = ref('')

const status = computed(() => {
  if (sync.syncing) return '正在同步到 Google 試算表…'
  if (sync.pending) return `還有 ${sync.pending} 筆等著同步到 Google 試算表`
  const at = formatSyncTime(sync.syncedAt)
  return at ? `已全部同步到 Google 試算表（${at}）` : '手機上的記錄都已在 Google 試算表'
})

async function onSync() {
  if (busy.value) return
  busy.value = true
  message.value = ''
  error.value = ''
  try {
    await syncNow()
    if (!sync.error && !sync.pending) message.value = '同步好了。'
  } finally {
    busy.value = false
  }
}

async function onReload() {
  if (busy.value) return
  if (!confirm('用 Google 試算表的內容更新手機上的明細？還沒同步的記錄會保留。')) return
  busy.value = true
  message.value = ''
  error.value = ''
  try {
    await reloadFromSheet()
    message.value = '已從試算表重新載入。'
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="stack" aria-label="同步狀態">
    <p class="small" style="margin: 0">{{ status }}</p>
    <p v-if="sync.error && sync.pending" class="banner warn small" style="margin: 0">
      這次沒同步成功，記錄都還在手機上，稍後會自動再試。（{{ sync.error }}）
    </p>
    <p v-if="message" class="banner ok small" role="status" style="margin: 0">{{ message }}</p>
    <p v-if="error" class="banner error small" style="margin: 0">{{ error }}</p>
    <button class="btn secondary" :disabled="busy || sync.syncing || !state.signedIn" @click="onSync">立即同步</button>
    <button v-if="props.full" class="btn ghost" :disabled="busy || sync.syncing || reviewBusy || state.loading || !state.signedIn" @click="onReload">
      從試算表重新載入
    </button>
  </div>
</template>
