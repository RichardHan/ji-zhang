import { TIME_ZONE } from './constants'
import { foreignAmount, guessAccount, guessCategory, notificationAmount, notificationDate, notificationMerchant } from './notification'
import { merchantsCompatible, mergedDraft } from './notificationDedupe'
import { foreignCurrency, receiptDraft } from './receipt'
import { validReviewAmount, validReviewDate } from './review'
import type { DraftTransaction, PendingBatch, Transaction } from './types'

// 分享截圖自動記帳. A screenshot shared to 拾帳 (payment done screen, order confirmation, a bank
// or 發票存摺 push, a wallet history row) is read straight away and lands in 待確認, prefilled,
// so one tap books it. Screenshots are not paper receipts: the phone's status bar shows a clock
// and battery level, the screen shows balances, points and coupons, and the date is often
// missing because the payment just happened. The helpers here are pure so they can be tested.

/** Extra instruction for the vision model, sent with the image (the system prompt stays the same). */
export const SCREENSHOT_HINT = [
  '這是手機截圖，不是紙本收據：可能是付款完成畫面、訂單確認、電子發票（發票存摺、載具）、銀行或信用卡的推播通知，或錢包的交易紀錄。',
  '請只記實際付款的金額（實付、付款金額、扣款金額、消費金額、總計），不要用餘額、可用額度、點數、回饋、優惠券、折扣、運費明細、訂單編號或手機狀態列的時間與電量。',
  '商家或品項摘要寫在 note。看得出付款方式（信用卡、LINE Pay、街口、Apple Pay 等）就填 account。',
  '截圖上有交易日期就用那天，沒有就留空。若截圖是好幾筆交易的列表，每筆各列一筆；失敗、取消或未完成的交易不要列。',
  '外幣保留原幣別，不要換算成新臺幣。',
].join('\n')

const WALLET = /LINE ?Pay|街口|JKOPAY|全支付|PX ?Pay|悠遊付|icash ?Pay|Apple ?Pay|Google ?Pay|Google 錢包|Samsung ?(?:Pay|Wallet)|全盈|Pi ?拍錢包|台灣Pay|台灣 Pay/i
const REFUND = /退款|退刷|退貨|退費|refund/i
const STATUS_BAR = /^\d{1,2}:\d{2}(?:\s|$)/
const HAS_DATE = /(?<!\d)(?:\d{4}|1\d{2})[./年-]\d{1,2}[./月-]\d{1,2}|(?<![\d/:])\d{1,2}[/月]\d{1,2}日?(?![\d/])/

export function taipeiDate(epochMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(epochMs))
}

/** OCR text without the status bar (a clock such as 「12:30 ⊙ 85%」 in the first lines). */
export function screenshotText(text: string): string {
  const lines = String(text ?? '').normalize('NFKC').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  return lines.filter((line, index) => !(index < 3 && STATUS_BAR.test(line) && line.length <= 40)).join('\n')
}

export interface ScreenshotDraft { draft: DraftTransaction; notice?: string }

/**
 * Reads a screenshot with on-device OCR only (no AI ready, or AI failed). Uses the push
 * notification rules, which already know payment wording, balances and points, then the
 * receipt rules for totals. A foreign or unclear amount stays blank.
 */
export function screenshotDraft(ocrText: string, sharedAt: number): ScreenshotDraft {
  const whole = screenshotText(ocrText)
  const receipt = receiptDraft(whole)
  const notices: string[] = []
  const foreign = foreignCurrency(whole) ? foreignAmount(whole) ?? '外幣' : undefined
  let amount = 0
  if (!foreign) {
    amount = notificationAmount(whole).amount || receipt.amount
    if (!validReviewAmount(amount)) amount = 0
  }
  const merchant = notificationMerchant('', whole) || receipt.note
  const refund = REFUND.test(whole)
  const type: DraftTransaction['type'] = refund ? '收入' : '支出'
  const date = HAS_DATE.test(whole) ? (receipt.date || notificationDate(whole, sharedAt)) : taipeiDate(sharedAt)
  if (!HAS_DATE.test(whole)) notices.push('截圖上沒有日期，先填分享當天，請確認。')
  if (foreign) notices.push('外幣消費 ' + foreign + '，請換算成新臺幣後再確認。')
  else if (!amount) notices.push('沒有讀到金額，請對照截圖補上。')
  if (!merchant) notices.push('沒有讀到商家，請補上備註。')
  return {
    draft: {
      date,
      amount,
      category: refund ? '退款' : guessCategory(merchant, type),
      account: guessAccount(whole, WALLET.test(whole)),
      note: merchant,
      type,
    },
    notice: notices.length ? notices.join(' ') : undefined,
  }
}

/**
 * AI results for a screenshot: an empty date becomes the share date (the payment usually just
 * happened), and a missing category is guessed from the shop name like push notifications.
 */
export function completeScreenshotDrafts(drafts: readonly DraftTransaction[], sharedAt: number): ScreenshotDraft[] {
  return drafts.map(draft => {
    const notices: string[] = []
    const next = { ...draft }
    if (!validReviewDate(next.date)) {
      next.date = taipeiDate(sharedAt)
      notices.push('截圖上沒有日期，先填分享當天，請確認。')
    }
    if ((!next.category || next.category === '其他') && next.note) next.category = guessCategory(next.note, next.type)
    if (!validReviewAmount(next.amount)) notices.push('沒有讀到新臺幣金額（外幣或看不清楚），請對照截圖補上。')
    return { draft: next, notice: notices.length ? notices.join(' ') : undefined }
  })
}

export type ScreenshotPlan =
  | { action: 'new'; notice?: string }
  | { action: 'merge'; batchId: string; draft: DraftTransaction }

const sameCharge = (a: Pick<DraftTransaction, 'date' | 'amount' | 'type'>, b: Pick<DraftTransaction, 'date' | 'amount' | 'type'>) =>
  a.amount === b.amount && a.type === b.type && a.date === b.date

/**
 * Was this charge already captured from a push notification? A screenshot is often taken of
 * the very payment the bank or wallet just announced. Same day, same TWD amount and direction:
 *  - exactly one pending notification record with a compatible shop name -> merge into it
 *    (the screenshot adds the shop name, category and the image; nothing new is added);
 *  - more than one, a conflicting shop name, another pending record or a booked row -> a
 *    separate record with a notice. Never dropped silently.
 */
export function planScreenshot(
  draft: DraftTransaction,
  pending: readonly PendingBatch[],
  booked: readonly Transaction[] = [],
): ScreenshotPlan {
  if (!validReviewAmount(draft.amount) || !validReviewDate(draft.date)) return { action: 'new' }
  const pushes = pending.filter(batch => batch.source === 'notification' && !batch.submitted
    && batch.drafts.length === 1 && sameCharge(batch.drafts[0], draft))
  if (pushes.length === 1 && merchantsCompatible(pushes[0].drafts[0].note, draft.note)) {
    return { action: 'merge', batchId: pushes[0].id, draft: mergedDraft(pushes[0].drafts[0], draft) }
  }
  if (pushes.length > 1) {
    return { action: 'new', notice: '待確認清單已有 ' + pushes.length + ' 筆同一天同金額的推播，這張截圖可能是其中一筆。若重複，請略過。' }
  }
  if (pushes.length === 1) {
    const note = pushes[0].drafts[0].note
    return { action: 'new', notice: '可能和推播記錄「' + note + '」是同一筆，但商家名稱不同。若重複，請略過其中一筆。' }
  }
  const other = pending.find(batch => !batch.submitted && batch.drafts.some(item => sameCharge(item, draft)))
  if (other) {
    const note = other.drafts.find(item => sameCharge(item, draft))?.note
    return { action: 'new', notice: '待確認清單已有同一天同金額的記錄' + (note ? '（' + note + '）' : '') + '，若是同一筆，請略過其中一筆。' }
  }
  const row = booked.find(tx => sameCharge(tx, draft))
  if (row) {
    return { action: 'new', notice: '明細已有 ' + row.date + ' 同金額的記錄（' + (row.note || '未填備註') + '），這張截圖可能已記過。若是，請略過。' }
  }
  return { action: 'new' }
}
