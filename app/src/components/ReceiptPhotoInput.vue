<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { receiptPlugin, nativeReceipts } from '../receiptInput'
import { useApp } from '../composables/useApp'
import { receiptDraft } from '../receipt'
import { pendingQuick, takeQuick } from '../quickEntry'

const { reviewBook, reviewBusy, state, stageDrafts, receiptPreviews } = useApp()
const router = useRouter()
const reading = ref(false)
const error = ref('')
const notice = ref('')
const section = ref<HTMLElement | null>(null)
let mounted = true
onUnmounted(() => { mounted = false })

async function select(camera: boolean, quick = false) {
  const book = reviewBook.value
  if (!book || reading.value || reviewBusy.value || state.loading) return
  reading.value = true
  error.value = ''
  notice.value = ''
  try {
    const photo = await receiptPlugin.select({ camera })
    if (!mounted || book !== reviewBook.value) return
    if (!photo?.preview) {
      if (quick) notice.value = '沒有拍到照片。可以再按「拍攝收據」重拍，或改用「選取照片」。'
      return
    }
    const id = await stageDrafts([receiptDraft(photo.text ?? '')], { kind: 'photo', receipt: photo.original }, book)
    if (!id || book !== reviewBook.value) return
    receiptPreviews.set(id, photo.preview)
    if (mounted) await router.push({ name: 'review' })
  } catch (err) {
    error.value = err instanceof Error ? err.message : '無法讀取收據照片。'
  } finally {
    reading.value = false
  }
}

// 拍照記帳 from the home-screen widget, App Shortcut or jizhang://add/photo. The
// PendingIntent only opens the app; the camera starts here, in the foreground, with
// the same system camera flow as the 「拍攝收據」 button. The camera app owns the
// camera permission; a denial or a missing camera ends up in `error` or `notice`.
watch(
  () => [pendingQuick.value, reviewBook.value, reviewBusy.value, state.loading, reading.value] as const,
  () => {
    if (!nativeReceipts || !reviewBook.value || reviewBusy.value || state.loading || reading.value) return
    if (!takeQuick('photo')) return
    section.value?.scrollIntoView({ block: 'center' })
    void select(true, true)
  },
  { immediate: true },
)
</script>

<template>
  <section v-if="nativeReceipts" ref="section" class="card stack" style="margin-top: 16px">
    <h2 style="margin: 0; font-size: 1.05rem">拍照記帳</h2>
    <p class="muted small" style="margin: 0">在手機上辨識收據。確認後才會將交易寫入試算表；收據原圖只存在這支手機（不上傳），之後可在「明細」查看。</p>
    <div class="row">
      <button class="btn ghost grow" :disabled="reading || reviewBusy || state.loading" @click="select(true)">拍攝收據</button>
      <button class="btn ghost grow" :disabled="reading || reviewBusy || state.loading" @click="select(false)">選取照片</button>
    </div>
    <p v-if="reading" class="muted small" role="status">正在讀取收據…</p>
    <p v-if="notice" class="banner warn" role="status">{{ notice }}</p>
    <p v-if="error" class="banner error" role="alert">{{ error }}</p>
  </section>
</template>
