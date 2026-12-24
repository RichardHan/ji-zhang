import { Capacitor, registerPlugin } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { shallowRef, watch } from 'vue'
import { addDaysISO, todayISO } from './dates'
import type { DraftTransaction, PendingBatch, Transaction } from './types'

// Missed-meal reminder (Android only). The phone samples its location every 15 minutes in the
// 午餐 (11:00-14:00) and 晚餐 (17:00-20:30) windows, and half an hour after each window asks
// 「是在某某餐廳吃午餐嗎？」 when that meal is not in the book. All of that runs natively
// (MealReminderPlugin.java); this module only syncs which meals are recorded and turns a
// picked restaurant into a 待確認 draft whose amount is the one thing left to fill in.

export interface MealStatus {
  enabled: boolean
  location: boolean
  /** Approximate location (Android 12+ 「大概位置」) is too coarse to tell one restaurant from the next. */
  precise: boolean
  background: boolean
  notifications: boolean
  battery: boolean
  habits: number
}

export interface MealStay {
  id: string
  date: string
  meal: '午餐' | '晚餐'
  start: number
  end: number
  minutes: number
  area: string
  places: string[]
  status: 'reminded' | 'recorded' | 'dismissed' | 'habit' | 'other'
  text: string
}

export interface MealHabit {
  id: string
  when: string
  label: string
  area: string
  learnedAt: number
}

export interface SyncEntry {
  date: string
  createdAt: string
  time: string
  category: string
  note: string
}

export interface MealReminderPlugin {
  getStatus(): Promise<MealStatus>
  requestLocation(): Promise<MealStatus>
  requestBackground(): Promise<MealStatus>
  requestNotifications(): Promise<MealStatus>
  openSettings(): Promise<void>
  setEnabled(options: { enabled: boolean }): Promise<MealStatus>
  syncEntries(options: { entries: SyncEntry[] }): Promise<void>
  listHabits(): Promise<{ habits: MealHabit[] }>
  deleteHabit(options: { id: string }): Promise<void>
  listStays(): Promise<{ stays: MealStay[] }>
  getStay(options: { id: string }): Promise<MealStay>
  resolveStay(options: { id: string; status: 'recorded' | 'dismissed' }): Promise<void>
  testReminder(): Promise<MealStay>
}

export const mealReminder = registerPlugin<MealReminderPlugin>('MealReminder')
export const mealReminderAvailable = () => Capacitor.isPluginAvailable('MealReminder')

/** Expense records from the last 8 days, sheet and 待確認 list together; amounts are never sent. */
export function syncEntries(transactions: Transaction[], pending: PendingBatch[], today: string): SyncEntry[] {
  const oldest = addDaysISO(today, -8)
  const out: SyncEntry[] = []
  for (const t of transactions) {
    if (t.type !== '支出' || t.date < oldest) continue
    out.push({ date: t.date, createdAt: t.createdAt || '', time: t.time || '', category: t.category || '', note: t.note || '' })
  }
  for (const batch of pending) {
    for (const d of batch.drafts) {
      if (d.type !== '支出' || d.date < oldest) continue
      out.push({ date: d.date, createdAt: '', time: batch.time || '', category: d.category || '', note: d.note || '' })
    }
  }
  return out
}

/** jizhang://meal/<stay id> or jizhang://meal/habits, from the reminder notifications. */
export function parseMealUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'jizhang:' || parsed.hostname.toLowerCase() !== 'meal') return undefined
  const target = parsed.pathname.replace(/^\/+|\/+$/g, '')
  return /^(habits|(demo-)?[0-9a-f-]{36})$/i.test(target) ? target : undefined
}

/** Stay opened from a notification, kept until the 補記 screen shows it (also across sign-in). */
export const pendingMealTarget = shallowRef<string>()

/** The 待確認 draft for a picked restaurant: date, meal and store filled in, amount left blank. */
export function mealDraft(stay: Pick<MealStay, 'date' | 'meal'>, place?: string): DraftTransaction {
  const name = place?.trim()
  return {
    date: stay.date,
    amount: 0,
    note: name ? `${stay.meal} · ${name}` : stay.meal,
    category: '餐飲',
    account: '',
    type: '支出',
  }
}

interface EntrySource {
  state: { transactions: Transaction[] }
  pendingBatches: { value: PendingBatch[] }
}

// Remembered on the web side too, so records are only handed to the native reminder while it
// is on (and the native plugin is not called at all otherwise).
const ON_KEY = 'meal_reminder_on'

export async function rememberMealReminder(on: boolean): Promise<void> {
  if (on) await Preferences.set({ key: ON_KEY, value: '1' })
  else await Preferences.remove({ key: ON_KEY })
}

/** Sends the recent records to the phone now, only while the reminder is on. */
export async function syncMealEntries(app: EntrySource): Promise<void> {
  if (!mealReminderAvailable()) return
  if ((await Preferences.get({ key: ON_KEY })).value !== '1') return
  await mealReminder.syncEntries({ entries: syncEntries(app.state.transactions, app.pendingBatches.value, todayISO()) })
}

/** Keeps the phone's copy current whenever records or 待確認 items change. */
export function watchMealEntries(app: EntrySource): () => void {
  if (!mealReminderAvailable()) return () => {}
  let timer: number | undefined
  const stop = watch(() => [app.state.transactions, app.pendingBatches.value], () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => { void syncMealEntries(app).catch(() => {}) }, 1500)
  }, { immediate: true })
  return () => { clearTimeout(timer); stop() }
}
