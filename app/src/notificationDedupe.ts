import { TIME_ZONE } from './constants'
import { shortModelName } from './ai/trace'
import type { DraftTransaction, NotificationSeen, PendingBatch, Transaction } from './types'

// One purchase often produces several push notifications: the wallet (LINE Pay, 街口…),
// the card issuer and the bank can each announce the same charge within a minute or two.
// This module decides, for a newly captured notification, whether it is the same charge as
// a record already waiting in the 待確認 list. It is a pure function so the rules are tested
// without the app; useApp.stageNotification applies the result to the queue.
//
// Rules (all need the same amount, currency and direction):
//  1. The same notification again (same capture id, or the same app posting the same words
//     within the window) -> folded into the existing record as a repeat. Nothing new.
//  2. Exactly one pending record from a DIFFERENT app within the window, merchant names
//     compatible -> merged into that record: keeps the fuller merchant name and the more
//     specific payment method, and remembers every app that announced it.
//  3. Anything ambiguous -> a separate 待確認 record with a notice saying which record it
//     may duplicate. Never dropped silently:
//     - the same app announced the same amount with different words (could be a 2nd purchase),
//     - two or more pending records fit (two same-amount purchases close together),
//     - the merchant names conflict,
//     - an already booked notification record fits (the sheet row cannot be merged).

/** Notifications for one charge arrive within seconds; 10 minutes covers slow bank pushes. */
export const SAME_CHARGE_WINDOW_MS = 10 * 60 * 1000

export interface IncomingNotification {
  draft: DraftTransaction
  seen: NotificationSeen
}

export type NotificationPlan =
  | { action: 'new'; notice?: string }
  | { action: 'merge'; batchId: string; draft: DraftTransaction; notifications: NotificationSeen[]; repeat: boolean }

/** Amount + currency + direction. '' when there is no amount to compare. */
export function notificationChargeKey(draft: Pick<DraftTransaction, 'amount' | 'type'>, foreign?: string): string {
  if (draft.amount > 0) return ['TWD', draft.amount, draft.type].join(' ')
  const money = foreign?.toUpperCase().match(/^(\S+?)\s*([\d,]+(?:\.\d+)?)/)
  if (money) return [money[1], Number(money[2].replaceAll(',', '')), draft.type].join(' ')
  return ''
}

export function taipeiClock(epochMs: number): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(epochMs))
}

// Wallet prefixes banks put in front of the shop name (e.g. "LINE Pay-範例茶舖").
const WALLET_PREFIX = /^(?:linepay|line|街口支付|街口|jkopay|全支付|pxpay|悠遊付|icashpay|icash|applepay|googlepay|samsungpay|一卡通|ipassmoney|ipass|全盈pay|全盈|pluspay|pi拍錢包|拍錢包)/
const PUNCTUATION = /[\s\-_*·•()（）「」『』【】\[\]'"“”‘’/\\|.,，。:：;；!！?？#&+@]/g

export function normalizeMerchant(name: string): string {
  return String(name ?? '').normalize('NFKC').toLowerCase().replace(PUNCTUATION, '').replace(WALLET_PREFIX, '')
}

function longestCommonRun(a: string, b: string): string {
  let best = ''
  for (let i = 0; i < a.length; i++) {
    for (let j = i + best.length + 1; j <= a.length; j++) {
      const run = a.slice(i, j)
      if (b.includes(run)) best = run
      else break
    }
  }
  return best
}

/**
 * Same shop written two ways ("全家便利商店" / "全家 信義店", "LINE Pay-範例茶舖" / "範例茶舖")?
 * An empty name is compatible with anything (many bank pushes carry no merchant).
 */
export function merchantsCompatible(a: string, b: string): boolean {
  const x = normalizeMerchant(a)
  const y = normalizeMerchant(b)
  if (!x || !y || x.includes(y) || y.includes(x)) return true
  const run = longestCommonRun(x, y)
  // Chinese brand names lead the shop name (全家便利商店 / 全家信義店); a shared 2-character
  // word elsewhere (店名 containing 台北) is too weak on its own.
  if (/[\u3400-\u9fff]/.test(run)) return run.length >= 3 || (run.length >= 2 && (x.startsWith(run) || y.startsWith(run)))
  return run.length >= Math.max(4, Math.ceil(0.6 * Math.min(x.length, y.length)))
}

function fullerMerchant(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  return normalizeMerchant(b).length > normalizeMerchant(a).length ? b : a
}

// The card or account the money came from is more useful in the ledger than the wallet app.
const ACCOUNT_RANK = ['信用卡', '轉帳', '行動支付']

function betterAccount(a: string, b: string): string {
  const rank = (value: string) => {
    const index = ACCOUNT_RANK.indexOf(value)
    return index < 0 ? (value ? ACCOUNT_RANK.length : ACCOUNT_RANK.length + 1) : index
  }
  return rank(b) < rank(a) ? b : a
}

/** One charge seen twice: keep the fuller shop name, the more specific account and a real category. */
export function mergedDraft(current: DraftTransaction, incoming: DraftTransaction): DraftTransaction {
  return {
    ...current,
    note: fullerMerchant(current.note, incoming.note),
    account: betterAccount(current.account, incoming.account),
    category: current.category === '其他' && incoming.category ? incoming.category : current.category,
  }
}

function earliest(batch: PendingBatch): number {
  return Math.min(...(batch.notifications ?? []).map(item => item.postedAt))
}

function label(batch: PendingBatch): string {
  const first = batch.notifications?.[0]
  const merchant = batch.drafts[0]?.note
  return (merchant ? '「' + merchant + '」' : '同金額的那筆') + (first ? '（' + first.app + ' ' + taipeiClock(first.postedAt) + '）' : '')
}

/** Booked rows written by notifications carry date + HH:MM; turn that back into epoch ms. */
function bookedAt(tx: Transaction): number | undefined {
  if (tx.source !== 'notification' || !tx.time || !/^\d{1,2}:\d{2}$/.test(tx.time)) return undefined
  const at = Date.parse(tx.date + 'T' + tx.time.padStart(5, '0') + ':00+08:00')
  return Number.isFinite(at) ? at : undefined
}

export function planNotification(
  incoming: IncomingNotification,
  pending: readonly PendingBatch[],
  booked: readonly Transaction[] = [],
): NotificationPlan {
  const { seen, draft } = incoming
  const candidates = pending.filter(batch => batch.source === 'notification' && !batch.submitted
    && batch.drafts.length === 1 && batch.notifications?.length)

  // 1a. The very same capture delivered twice (ack lost after a merge).
  const same = candidates.find(batch => batch.notifications!.some(item => item.id === seen.id))
  if (same) return { action: 'merge', batchId: same.id, draft: same.drafts[0], notifications: same.notifications!, repeat: true }

  if (!seen.charge) return { action: 'new' }
  const near = candidates.filter(batch => batch.notifications!.some(item => item.charge === seen.charge)
    && Math.abs(seen.postedAt - earliest(batch)) <= SAME_CHARGE_WINDOW_MS)

  // 1b. Same app, same words: a re-post (Android re-delivers updated notifications).
  const repost = near.find(batch => batch.notifications!.some(item =>
    item.packageName === seen.packageName && item.fingerprint === seen.fingerprint))
  if (repost) {
    return { action: 'merge', batchId: repost.id, draft: repost.drafts[0], notifications: [...repost.notifications!, seen], repeat: true }
  }

  if (near.length > 1) {
    return { action: 'new', notice: '10 分鐘內已有 ' + near.length + ' 筆同金額的推播在待確認清單，這則可能是其中一筆的另一個通知，也可能是另一筆消費。請對照後略過或保留。' }
  }
  if (near.length === 1) {
    const [target] = near
    const sameApp = target.notifications!.find(item => item.packageName === seen.packageName)
    if (sameApp) {
      return { action: 'new', notice: seen.app + ' 在 ' + taipeiClock(sameApp.postedAt) + ' 也通知過同金額但內容不同：可能是第二筆消費，也可能是重複通知。不是的話請略過。' }
    }
    if (!merchantsCompatible(target.drafts[0].note, draft.note)) {
      return { action: 'new', notice: '可能和 ' + label(target) + ' 是同一筆，但商家名稱不同。若是同一筆，請略過其中一筆。' }
    }
    return {
      action: 'merge',
      batchId: target.id,
      draft: mergedDraft(target.drafts[0], draft),
      notifications: [...target.notifications!, seen].sort((a, b) => a.postedAt - b.postedAt),
      repeat: false,
    }
  }

  const amountKey = (tx: Pick<DraftTransaction, 'amount' | 'type'>) => notificationChargeKey(tx)
  const bookedMatch = booked.find(tx => {
    const at = bookedAt(tx)
    return at !== undefined && amountKey(tx) === seen.charge && Math.abs(seen.postedAt - at) <= SAME_CHARGE_WINDOW_MS
  })
  if (bookedMatch) {
    return { action: 'new', notice: '明細已有 ' + bookedMatch.time + ' 同金額的推播記錄（' + (bookedMatch.note || '未填商家') + '），這則可能是同一筆的另一個通知。若是，請按「保留原交易並略過」。' }
  }
  return { action: 'new' }
}

function taipeiDate(epochMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(epochMs))
}

/** 「通知來源：街口支付 · 2026-12-06 12:30、玉山行動銀行 · 2026-12-06 12:31」 for the review card. */
export function notificationSourcesDetail(items: readonly NotificationSeen[]): string {
  return '通知來源：' + items.map(item => item.app + ' · ' + taipeiDate(item.postedAt) + ' ' + taipeiClock(item.postedAt)).join('、')
}

function parserLabel(item: NotificationSeen): string {
  if (item.parsedBy === 'ai') return 'AI' + (item.model ? '（' + shortModelName(item.model) + '）' : '')
  return item.parsedBy === 'rule' ? '規則' : ''
}

/** First notification of each app, in the order they announced the charge. */
function firstPerApp(items: readonly NotificationSeen[]): NotificationSeen[] {
  const seen = new Set<string>()
  return items.filter(item => !seen.has(item.app) && Boolean(seen.add(item.app)))
}

/** For the sheet's 通知來源 column: "LINE Pay（規則）、玉山行動銀行（AI）"; older records keep plain names. */
export function notifiedByWithParser(items: readonly NotificationSeen[]): string {
  return firstPerApp(items).map((item) => {
    const label = item.parsedBy === 'ai' ? 'AI' + (item.model ? '：' + shortModelName(item.model) : '') : parserLabel(item)
    return item.app + (label ? '（' + label + '）' : '')
  }).join('、')
}

/** One short line for the review card: how it was read, and which apps were merged. */
export function notificationParseLine(items: readonly NotificationSeen[]): string {
  const apps = firstPerApp(items)
  if (!apps.length) return ''
  if (apps.length === 1) return parserLabel(apps[0]) ? '解析：' + parserLabel(apps[0]) : ''
  const labels = apps.map(item => parserLabel(item) ? item.app + ' ' + parserLabel(item) : '').filter(Boolean)
  return '已合併 ' + apps.map(item => item.app).join('＋') + (labels.length ? ' · 解析：' + labels.join('、') : '')
}

/** Distinct app names, in the order they announced the charge. */
export function notifiedBy(items: readonly NotificationSeen[]): string {
  return [...new Set(items.map(item => item.app))].join('、')
}
