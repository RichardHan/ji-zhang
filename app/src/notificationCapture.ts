import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { ref, shallowRef, watch } from 'vue'
import { parseText } from './ai'
import { AiTimeoutError, withTimeout } from './ai/timeout'
import { shortModelName, traceAi } from './ai/trace'
import { addNotificationLog } from './notificationLog'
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

function shortReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/\s+/g, ' ').slice(0, 40) || '未知原因'
}

/** Exported for tests: the queue is the native plugin in the app. */
export async function drainNotificationQueue(
  app: Pick<AppStore, 'aiSettings' | 'stageNotification'>,
  queue: NotificationQueue,
  useAi: () => Promise<boolean>,
  aiParse: typeof parseText = parseText,
  aiBudgetMs = NOTIFICATION_AI_BUDGET_MS,
  log: (app: string, text: string) => Promise<void> = addNotificationLog,
): Promise<number> {
  const { items } = await queue.pending()
  const done: string[] = []
  let added = 0
  const aiFallback = items.length ? await useAi() : false
  try {
    for (const item of items) {
      const label = appLabel(item.packageName)
      const parsed = parseNotification(item, appFor(item.packageName))
      if (!parsed) {
        void log(label, '略過：不是完成的消費')
        done.push(item.id)
        continue
      }
      let { draft, notice } = parsed
      let foreign = parsed.foreign
      let modelUsed: string | undefined
      let parsedBy: 'rule' | 'ai' = 'rule'
      let result = draft.amount ? '規則讀到' : foreign ? '規則讀到外幣 ' + foreign + '，請自己換算' : '規則讀不到金額'
      // A known foreign amount stays for the person to convert; the AI must not turn it into TWD.
      if (!draft.amount && !foreign && aiFallback) {
        const steps: string[] = []
        try {
          const ai = await traceAi(
            () => withTimeout(aiParse(app.aiSettings(), [item.title, item.text].join('\n')), aiBudgetMs),
            step => steps.push(step),
          )
          const first = ai.transactions[0]
          if (first?.amount) {
            draft = { ...draft, ...first, date: first.date || draft.date, note: first.note || draft.note }
            notice = 'AI 解析的推播，請核對金額與商家。'
            modelUsed = ai.modelUsed
            foreign = undefined
            parsedBy = 'ai'
            result = 'AI 讀到' + (modelUsed ? '（' + shortModelName(modelUsed) + '）' : '')
          } else {
            result = 'AI 也讀不到金額'
          }
        } catch (error) {
          // Failed or timed out: keep the regex draft; the review card asks for the missing amount.
          result = error instanceof AiTimeoutError
            ? 'AI ' + Math.round(aiBudgetMs / 1000) + ' 秒沒回應，改用規則結果'
            : 'AI 失敗（' + shortReason(error) + '），改用規則結果'
        }
        if (steps.length) result = steps.join('；') + '；' + result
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
          parsedBy,
          ...(modelUsed ? { model: modelUsed } : {}),
        }, { notice, modelUsed })
        if (outcome === 'added') added++
        const what = [draft.amount ? '$' + draft.amount.toLocaleString('en-US') : '', draft.note].filter(Boolean).join(' ')
        void log(label, [result + (what ? ' ' + what : ''), draft.amount ? '' : '請你補金額',
          outcome === 'repeat' ? '同一則通知，只記一次' : outcome === 'merged' ? '和同一筆合併' : ''].filter(Boolean).join('，'))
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
