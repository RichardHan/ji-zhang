import { ref } from 'vue'
import { storage } from './storage'

// A short on-phone log of what happened to each payment notification: read by the rules or
// by AI (and which model), AI timeouts and failures, merges. Only amounts, shop names and app
// names; never the notification text. Newest first, the last 60 entries.

export interface NotificationLogEntry {
  /** Epoch milliseconds. */
  at: number
  /** App name(s), e.g. "街口支付" or "玉山行動銀行＋LINE Pay". */
  app: string
  text: string
}

export const NOTIFICATION_LOG_LIMIT = 60

export const notificationLog = ref<NotificationLogEntry[]>([])
let loaded = false
let writing: Promise<void> = Promise.resolve()

export async function loadNotificationLog(): Promise<NotificationLogEntry[]> {
  if (!loaded) {
    notificationLog.value = await storage.getNotificationLog()
    loaded = true
  }
  return notificationLog.value
}

export function addNotificationLog(app: string, text: string, at = Date.now()): Promise<void> {
  writing = writing.then(async () => {
    const current = await loadNotificationLog()
    notificationLog.value = [{ at, app, text }, ...current].slice(0, NOTIFICATION_LOG_LIMIT)
    await storage.setNotificationLog(notificationLog.value)
  }).catch(() => undefined)
  return writing
}

export function clearNotificationLog(): Promise<void> {
  writing = writing.then(async () => {
    notificationLog.value = []
    loaded = true
    await storage.setNotificationLog([])
  }).catch(() => undefined)
  return writing
}
