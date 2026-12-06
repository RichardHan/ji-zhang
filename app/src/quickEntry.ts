import { shallowRef } from 'vue'
import type { RouteLocationRaw } from 'vue-router'

// Home-screen widget buttons, launcher App Shortcuts and adb/automation all open the
// same deep links: jizhang://add/photo | voice | manual. Android hands the URL to the
// Capacitor App plugin (`appUrlOpen`, retained for cold starts), App.vue parses it
// here, and the target screen consumes the pending action once the app is ready.
export type QuickAction = 'photo' | 'voice' | 'manual'

export const QUICK_ACTIONS: readonly QuickAction[] = ['photo', 'voice', 'manual']
export const QUICK_ACTION_LABELS: Record<QuickAction, string> = {
  photo: '拍照記帳',
  voice: '錄音記帳',
  manual: '手動輸入',
}

// Long enough to finish Google sign-in and pick a sheet, short enough that an
// abandoned shortcut tap does not open the camera or microphone much later.
export const QUICK_ACTION_TTL_MS = 10 * 60 * 1000

export interface PendingQuick {
  action: QuickAction
  at: number
}

export function parseQuickEntryUrl(url: string | undefined | null): QuickAction | undefined {
  if (!url) return undefined
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'jizhang:' || parsed.hostname.toLowerCase() !== 'add') return undefined
  const action = parsed.pathname.replace(/^\/+|\/+$/g, '')
  return (QUICK_ACTIONS as readonly string[]).includes(action) ? action as QuickAction : undefined
}

export function quickRoute(action: QuickAction): RouteLocationRaw {
  return action === 'manual' ? { name: 'add' } : { name: 'home' }
}

export const pendingQuick = shallowRef<PendingQuick>()

export function requestQuick(action: QuickAction, now = Date.now()): void {
  pendingQuick.value = { action, at: now }
}

export function peekQuick(now = Date.now()): QuickAction | undefined {
  const pending = pendingQuick.value
  if (!pending) return undefined
  if (now - pending.at > QUICK_ACTION_TTL_MS || now < pending.at) {
    pendingQuick.value = undefined
    return undefined
  }
  return pending.action
}

// Returns true exactly once per request, and only for the screen that owns `action`.
export function takeQuick(action: QuickAction, now = Date.now()): boolean {
  if (peekQuick(now) !== action) return false
  pendingQuick.value = undefined
  return true
}

// Where to go once sign-in and sheet setup are complete: a shared invoice/mail first
// (it carries data that would otherwise be lost), then a pending widget/shortcut action.
export function routeAfterSetup(shareRoute?: 'mail' | 'invoice' | 'share'): RouteLocationRaw {
  if (shareRoute) return { name: shareRoute }
  const action = peekQuick()
  return action ? quickRoute(action) : { name: 'home' }
}
