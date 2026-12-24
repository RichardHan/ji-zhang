import { Capacitor, registerPlugin } from '@capacitor/core'
import {
  budgetLines,
  hasBudgets,
  levelIds,
  newAlerts,
  pruneSent,
  type BudgetSettings,
  type BudgetTx,
} from './budget'
import { storage } from './storage'

export interface BudgetAlertStatus {
  /** Android lets this app post notifications. */
  enabled: boolean
  /** Android 13+ and not granted yet: the system prompt can still be shown. */
  canAsk: boolean
}

interface BudgetAlertPlugin {
  getStatus(): Promise<BudgetAlertStatus>
  requestPermission(): Promise<BudgetAlertStatus>
  openSettings(): Promise<void>
  show(options: { slot: number; title: string; body: string }): Promise<{ posted: boolean }>
}

const pluginName = 'BudgetAlert'
const plugin = registerPlugin<BudgetAlertPlugin>(pluginName)

export const canPostBudgetAlerts = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable(pluginName)

export async function budgetAlertStatus(): Promise<BudgetAlertStatus | null> {
  return canPostBudgetAlerts ? plugin.getStatus() : null
}

export async function requestBudgetAlertPermission(): Promise<BudgetAlertStatus | null> {
  return canPostBudgetAlerts ? plugin.requestPermission() : null
}

export async function openBudgetAlertSettings(): Promise<void> {
  if (canPostBudgetAlerts) await plugin.openSettings()
}

/** Stable notification slot per budget line, so 超支 replaces that line's 快到上限. */
function slotOf(key: string): number {
  let hash = 0
  for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)!) % 997
  return hash
}

/**
 * Remember what the user can already see, so saving a budget that is already near or over
 * the limit does not push a notification about it. Only later records trigger reminders.
 */
export async function markBudgetsSeen(transactions: readonly BudgetTx[], month: string, settings: BudgetSettings): Promise<void> {
  const ids = levelIds(month, budgetLines(transactions, month, settings))
  const sent = await storage.getBudgetAlertsSent()
  await storage.setBudgetAlertsSent(pruneSent(month, [...sent, ...ids]))
}

/**
 * Post a reminder for each budget that newly reached the threshold or the limit this month.
 * Runs after the ledger is re-read (a confirm, an edit, a refresh). Each crossing posts once.
 */
export async function checkBudgetAlerts(transactions: readonly BudgetTx[], month: string): Promise<void> {
  const settings = await storage.getBudgetSettings()
  if (!hasBudgets(settings)) return
  const sent = new Set(await storage.getBudgetAlertsSent())
  const alerts = newAlerts(month, budgetLines(transactions, month, settings), sent)
  if (!alerts.length) return
  const done: string[] = []
  for (const alert of alerts) {
    if (canPostBudgetAlerts) {
      const { posted } = await plugin.show({ slot: slotOf(alert.key), title: alert.title, body: alert.body })
      // Notifications off: keep it unsent, so turning them on later still reminds once.
      if (!posted) continue
    }
    done.push(alert.id)
  }
  if (done.length) await storage.setBudgetAlertsSent(pruneSent(month, [...sent, ...done]))
}
