<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useApp } from './composables/useApp'

import { receiptPlugin, nativeReceipts, sharedImages, sharedInvoice, sharedMail, sharedText } from './receiptInput'
import { classifySharedText } from './shareEntry'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { parseQuickEntryUrl, peekQuick, quickRoute, requestQuick, routeAfterSetup } from './quickEntry'
import { watchCapturedNotifications } from './notificationCapture'
import { parseMealUrl, pendingMealTarget, watchMealEntries } from './mealReminder'

const app = useApp()
const { state, hasSheet, hydrate } = app
let stopNotifications: (() => void) | undefined
let stopMealSync: (() => void) | undefined
let stopAutoSync: (() => void) | undefined
const route = useRoute()
const router = useRouter()
const bare = computed(() => Boolean(route.meta.bare))
const tab = computed(() => String(route.meta.tab || ''))

const shareRoute = computed(() => sharedMail.value ? 'mail' : sharedInvoice.value ? 'invoice'
  : sharedText.value || sharedImages.value ? 'share' : undefined)

function maybeRedirect() {
  if (!state.ready) return
  const needsSetup = !state.signedIn || !hasSheet.value
  if (needsSetup && route.name !== 'setup') {
    router.replace({ name: 'setup' })
  } else if (!needsSetup && route.name === 'setup') {
    router.replace(routeAfterSetup(shareRoute.value))
  }
}

// Widget buttons and App Shortcuts open jizhang://add/{photo,voice,manual}. The App
// plugin retains the event, so a cold-start URL arrives once this listener attaches.
const urlListener = Capacitor.isNativePlatform() ? CapacitorApp.addListener('appUrlOpen', ({ url }) => {
  // 漏記餐費提醒 notifications open jizhang://meal/<stay id> (補記) or jizhang://meal/habits.
  const meal = parseMealUrl(url)
  if (meal) {
    pendingMealTarget.value = meal
    if (state.ready && state.signedIn && hasSheet.value && route.name !== 'meal') void router.push({ name: 'meal' })
    return
  }
  const action = parseQuickEntryUrl(url)
  if (!action) return
  requestQuick(action)
  // Not ready or not set up yet: maybeRedirect() sends the user through setup and
  // routeAfterSetup() continues with this action afterwards.
  if (state.ready && state.signedIn && hasSheet.value) void router.push(quickRoute(action))
}) : undefined

const shareListener = nativeReceipts ? receiptPlugin.addListener('sharedInvoice', (share) => {
  const name = classifySharedText(share)
  if (name === 'mail') sharedMail.value = share
  else if (name === 'invoice') sharedInvoice.value = share
  else sharedText.value = share
  if (state.ready && state.signedIn && hasSheet.value && route.name !== name) {
    void router.push({ name })
  }
}) : undefined
// Screenshots and photos shared from the system share sheet (already copied, downscaled and
// OCR'd natively). Kept until the share screen consumes them, e.g. after sign-in.
const imageListener = nativeReceipts ? receiptPlugin.addListener('sharedImages', (share) => {
  sharedImages.value = share
  if (state.ready && state.signedIn && hasSheet.value && route.name !== 'share') {
    void router.push({ name: 'share' })
  }
}) : undefined
onUnmounted(() => {
  void imageListener?.then((listener: PluginListenerHandle) => listener.remove())
  void shareListener?.then((listener: PluginListenerHandle) => listener.remove())
  void urlListener?.then((listener: PluginListenerHandle) => listener.remove())
})

onMounted(async () => {
  await hydrate()
  maybeRedirect()
  // Entries saved on the phone go to the Google Sheet when the app comes back and every few minutes.
  stopAutoSync = app.startAutoSync()
  // Payment notifications captured while the app was closed enter the 待確認 list now.
  stopNotifications = watchCapturedNotifications(app)
  // Lets the missed-meal reminder skip meals that are already recorded.
  stopMealSync = watchMealEntries(app)
  if (pendingMealTarget.value && state.signedIn && hasSheet.value) {
    await router.replace({ name: 'meal' })
    return
  }
  if ((shareRoute.value || peekQuick()) && state.signedIn && hasSheet.value) await router.replace(routeAfterSetup(shareRoute.value))
})

onUnmounted(() => { stopNotifications?.(); stopMealSync?.(); stopAutoSync?.() })

watch(
  () => [state.ready, state.signedIn, hasSheet.value, route.name],
  () => maybeRedirect(),
)
</script>

<template>
  <div class="app-shell">
    <div v-if="!state.ready" class="page center">
      <p class="muted">載入中<span class="loading-dots"></span></p>
    </div>
    <router-view v-else />
    <nav v-if="state.ready && !bare" class="tab-bar">
      <router-link :class="{ active: tab === 'home' }" to="/">
        <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 20l4.5-1 12-12-3.5-3.5-12 12L4 20z M14.5 6.5l3.5 3.5" /></svg>記一筆
      </router-link>
      <router-link :class="{ active: tab === 'list' }" to="/list">
        <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3z M8 8h8 M8 12h6" /></svg>明細
      </router-link>
      <router-link :class="{ active: tab === 'summary' }" to="/summary">
        <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 4v16h17 M8 16v-4 M13 16V8 M18 16V5" /></svg>月報
      </router-link>
      <router-link :class="{ active: tab === 'settings' }" to="/settings">
        <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h5m4 0h7 M4 17h9m4 0h3 M13 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0" /></svg>設定
      </router-link>
    </nav>
  </div>
</template>
