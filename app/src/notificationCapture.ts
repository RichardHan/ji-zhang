import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { ref, shallowRef, watch } from 'vue'
import { parseText } from './ai'
import { withTimeout } from './ai/timeout'
import type { AppStore } from './composables/useApp'
import {
  PRESET_NOTIFICATION_APPS,
  parseNotification,
  type CapturedNotification,
  type NotificationApp,
} from './notification'
import { notificationChargeKey } from './notificationDedupe'
import { storage } from './storage'

export interface NotificationCaptureStatus {
  /** Feature switch inside the app (off by default). */
  enabled: boolean
  /** Allowlisted package names; nothing else is read. */
  packages: string[]
  /** Android's 通知存取權 is granted to this app. */
  access: boolean
  /** The listener service is currently bound by the system. */
  connected: boolean
  /** One UI / Android battery optimisation is off for this app (不受限制). */
  batteryUnrestricted: boolean
  /** Android API level. 33+ sideloads need 允許受限制的設定 first. */
  sdk: number
  /** Installed preset packages (Android 11+ package visibility via <queries>). */
  installed: string[]
  /** Captured notifications waiting to enter the 待確認 list. */
  queued: number
}

interface NotificationCapturePlugin {
  getStatus(): Promise<NotificationCaptureStatus>
  setConfig(options: { enabled: boolean; packages: string[] }): Promise<NotificationCaptureStatus>
  openAccessSettings(): Promise<void>
  openAppDetails(): Promise<void>
  requestBatteryUnrestricted(): Promise<void>
  rebind(): Promise<void>
  pending(): Promise<{ items: CapturedNotification[] }>
  ack(options: { ids: string[] }): Promise<void>
  addListener(event: 'captured', listener: () => void): Promise<PluginListenerHandle>
}

const pluginName = 'NotificationCapture'
export const notificationCapture = registerPlugin<NotificationCapturePlugin>(pluginName)
export const canCaptureNotifications = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable(pluginName)

export const captureStatus = shallowRef<NotificationCaptureStatus>()
export const lastDrain = ref<{ added: number; at: number }>()

export function appFor(packageName: string): NotificationApp | undefined {
  return PRESET_NOTIFICATION_APPS.find(app => app.packageName === packageName)
}

export function appLabel(packageName: string): string {
  return appFor(packageName)?.label.replace(/（.*$/, '') ?? packageName
}

export async function refreshCaptureStatus(): Promise<NotificationCaptureStatus | undefined> {
  if (!canCaptureNotifications) return undefined
  captureStatus.value = await notificationCapture.getStatus()
  return captureStatus.value
}

let draining: Promise<number> | null = null

/**
 * Move natively queued notifications into the 待確認 list of the current book. The native
 * queue keeps an item until it is staged (or is not a transaction), so a killed app, a busy
 * review screen or a crash mid-way only delays it. Never writes to Google Sheets.
 */
export function drainCapturedNotifications(app: AppStore): Promise<number> {
  if (!canCaptureNotifications || !app.reviewBook.value) return Promise.resolve(0)
  draining ??= drain(app).finally(() => { draining = null })
  return draining
}

export interface NotificationQueue {
  pending(): Promise<{ items: CapturedNotification[] }>
  ack(options: { ids: string[] }): Promise<void>
}

async function drain(app: AppStore): Promise<number> {
  const added = await drainNotificationQueue(app, notificationCapture, () => storage.getNotificationAiFallback())
  void refreshCaptureStatus().catch(() => undefined)
  return added
}

/**
 * The AI retry for one notification gets this long in total (every source and model it tries).
 * Past it the notification goes to 待確認 as the rules read it, so one stuck model never holds
 * up the notifications behind it.
 */
export const NOTIFICATION_AI_BUDGET_MS = 30_000

/** Exported for tests: the queue is the native plugin in the app. */
export async function drainNotificationQueue(
  app: Pick<AppStore, 'aiSettings' | 'stageNotification'>,
  queue: NotificationQueue,
  useAi: () => Promise<boolean>,
  aiParse: typeof parseText = parseText,
  aiBudgetMs = NOTIFICATION_AI_BUDGET_MS,
): Promise<number> {
  const { items } = await queue.pending()
  const done: string[] = []
  let added = 0
  const aiFallback = items.length ? await useAi() : false
  try {
    for (const item of items) {
      const parsed = parseNotification(item, appFor(item.packageName))
      if (!parsed) {
        done.push(item.id)
        continue
      }
      let { draft, notice } = parsed
      let foreign = parsed.foreign
      let modelUsed: string | undefined
      // A known foreign amount stays for the person to convert; the AI must not turn it into TWD.
      if (!draft.amount && !foreign && aiFallback) {
        try {
          const result = await withTimeout(aiParse(app.aiSettings(), [item.title, item.text].join('\n')), aiBudgetMs)
          const first = result.transactions[0]
          if (first?.amount) {
            draft = { ...draft, ...first, date: first.date || draft.date, note: first.note || draft.note }
            notice = 'AI 解析的推播，請核對金額與商家。'
            modelUsed = result.modelUsed
            foreign = undefined
          }
        } catch {
          // Failed or timed out: keep the regex draft; the review card asks for the missing amount.
        }
      }
      try {
        const outcome = await app.stageNotification(draft, {
          id: item.id,
          packageName: item.packageName,
          app: appLabel(item.packageName),
          postedAt: item.postedAt,
          charge: notificationChargeKey(draft, foreign),
          merchant: draft.note,
          fingerprint: parsed.fingerprint,
        }, { notice, modelUsed })
        if (outcome === 'added') added++
        done.push(item.id)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // Already queued or already booked: the notification has been handled.
        if (message.startsWith('重複匯入')) done.push(item.id)
        else break
      }
    }
  } finally {
    if (done.length) await queue.ack({ ids: done })
  }
  if (items.length) lastDrain.value = { added, at: Date.now() }
  return added
}

/** Drain on start, whenever the service captures something, and on every resume. */
export function watchCapturedNotifications(app: AppStore): () => void {
  if (!canCaptureNotifications) return () => undefined
  const run = () => { void drainCapturedNotifications(app).catch(() => undefined) }
  const handles = [
    notificationCapture.addListener('captured', run),
    CapacitorApp.addListener('resume', run),
  ]
  // A drain that met a busy queue (startup Sheets refresh, a confirmation) retries when idle.
  const stop = watch(() => [app.reviewBook.value, app.state.loading, app.reviewBusy.value] as const, ([book, loading, busy]) => {
    if (book && !loading && !busy) run()
  })
  run()
  return () => {
    stop()
    for (const handle of handles) void handle.then(listener => listener.remove())
  }
}
