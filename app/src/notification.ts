import { TIME_ZONE } from './constants'
import { validReviewAmount, validReviewDate } from './review'
import type { DraftTransaction } from './types'

// Payment / bank push notifications (#11). Android's NotificationListenerService only
// forwards notifications from apps the user ticked (android-shell NotificationCapture*),
// and this module turns one notification into a draft for the 待確認 list. Everything
// here runs on the device; nothing is sent anywhere unless the user opted into the AI
// fallback (see notificationCapture.ts).

export type NotificationAppKind = 'payment' | 'bank'

export interface NotificationApp {
  packageName: string
  label: string
  kind: NotificationAppKind
  /** Only notifications whose title matches are read (LINE mixes chats with LINE Pay). */
  senderHint?: string
}

// Package names checked against Google Play (2026-12). Users can add any other package.
export const PRESET_NOTIFICATION_APPS: readonly NotificationApp[] = [
  { packageName: 'jp.naver.line.android', label: 'LINE Pay（只讀 LINE Pay 官方帳號）', kind: 'payment', senderHint: 'LINE Pay' },
  { packageName: 'com.jkos.app', label: '街口支付', kind: 'payment' },
  { packageName: 'com.pxpayplus.app', label: '全支付', kind: 'payment' },
  { packageName: 'com.easycard.wallet', label: '悠遊付', kind: 'payment' },
  { packageName: 'tw.com.icash.a.icashpay', label: 'icash Pay', kind: 'payment' },
  { packageName: 'com.google.android.apps.walletnfcrel', label: 'Google 錢包', kind: 'payment' },
  { packageName: 'com.samsung.android.spay', label: 'Samsung Wallet', kind: 'payment' },
  { packageName: 'com.esunbank.ESUNWALLET', label: '玉山 Wallet', kind: 'bank' },
  { packageName: 'com.esunbank', label: '玉山行動銀行', kind: 'bank' },
  { packageName: 'com.cathaybk.mymobibank.android', label: '國泰世華 CUBE', kind: 'bank' },
  { packageName: 'com.chinatrust.mobilebank', label: '中國信託行動銀行', kind: 'bank' },
  { packageName: 'tw.com.taishinbank.richart', label: '台新 Richart', kind: 'bank' },
  { packageName: 'tw.com.taishinbank.ccapp', label: '台新 Richart Life', kind: 'bank' },
  { packageName: 'tw.com.taishinbank.mobile', label: '台新行動銀行', kind: 'bank' },
  { packageName: 'com.fubon.aibank', label: 'Fubon+ 台北富邦', kind: 'bank' },
  { packageName: 'com.sinopac.dawho', label: '永豐 DAWHO', kind: 'bank' },
  { packageName: 'com.linebank.tw', label: 'LINE Bank', kind: 'bank' },
]

// Chat, SMS, mail and social apps are never read, even if added by mistake. The native
// service enforces the same list (NotificationCapture.BLOCKED_PACKAGES).
export const BLOCKED_NOTIFICATION_PACKAGES: readonly string[] = [
  'com.google.android.apps.messaging', 'com.samsung.android.messaging', 'com.android.mms',
  'com.whatsapp', 'org.telegram.messenger', 'com.facebook.orca', 'com.facebook.katana',
  'com.instagram.android', 'com.discord', 'com.tencent.mm', 'com.microsoft.teams',
  'com.Slack', 'com.google.android.gm', 'com.samsung.android.email.provider',
  'com.microsoft.office.outlook', 'com.android.dialer', 'com.google.android.dialer',
  'com.samsung.android.dialer',
]

export const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/

export function packageAllowed(packageName: string): boolean {
  return PACKAGE_NAME.test(packageName) && !BLOCKED_NOTIFICATION_PACKAGES.includes(packageName)
    && packageName !== 'com.richardhan.jizhang'
}

export interface CapturedNotification {
  /** Stable per notification (native SHA-256 of package, text and posting minute). */
  id: string
  packageName: string
  title: string
  text: string
  /** Epoch milliseconds when Android posted it. */
  postedAt: number
}

export interface NotificationDraft {
  draft: DraftTransaction
  /** Shown on the review card when something needs a human look. */
  notice?: string
  /** Foreign amount text (e.g. "JPY 1,200") when no TWD amount was found. */
  foreign?: string
  /** Normalized title + text; the same app re-posting the same words is a repeat. */
  fingerprint: string
}

const OTP = /驗證碼|認證碼|動態密碼|一次性密碼|交易密碼|安全碼|\bOTP\b|verification code|passcode|one[- ]time (?:password|code)/i
const FAILED = /失敗|未成功|未完成|拒絕|婉拒|未核准|不成立|未成立|已取消|取消交易|交易取消|撤銷|沖正|declined|unsuccessful|failed|cancel(?:l)?ed|reversed/i
const REFUND = /退款|退刷|退貨|退費|refund/i
const INCOME = /轉入|入帳通知.*(?:存入|轉入)|存入|收款成功|已收款|收到.{0,12}(?:轉帳|款項)|received/i
const ACTION = /消費|刷卡|付款|支付|扣款|交易|退款|退刷|退貨|退費|轉入|轉出|轉帳|存入|收款|spent|paid|payment|purchase|charged|refund/i
// Balances, limits and rewards are amounts too, but never the transaction amount.
const NOT_AMOUNT = /(?:帳戶)?(?:可用)?餘額|可用額度|剩餘額度|信用額度|累積(?:消費)?|回饋|點數|紅利|街口幣|全點|OPENPOINT|e ?point|balance|available credit/gi
const TWD = '(?:NT\\$|NTD|TWD|新[臺台]幣|[臺台]幣|NT)'
const FOREIGN = /(USD|US\$|JPY|日[幣圓元]|EUR|歐元|HKD|港幣|KRW|韓[元圜]|CNY|人民幣|GBP|英鎊|SGD|THB|美元|美金)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)/i
const NUMBER = '((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?)'

function clean(text: string): string {
  // Android 15 can redact sensitive notifications; tolerate missing or masked text.
  return String(text ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[\u200b-\u200f\u2028\u2029\ufeff]/g, '').trim()
}

function taipeiParts(epochMs: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(epochMs)).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

export function notificationTime(epochMs: number): string {
  const { date, time } = taipeiParts(epochMs)
  return date + ' ' + time
}

function toNumber(value: string): number {
  return Math.round(Number(value.replaceAll(',', '')))
}

/** TWD amount, or the foreign-currency text when only a foreign amount is present. */
export function notificationAmount(text: string): { amount: number; foreign?: string; mentionsMoney: boolean } {
  const body = text.replace(NOT_AMOUNT, match => '\u0000'.repeat(match.length))
    // Drop whatever follows a balance/reward label up to the end of its clause.
    .replace(/\u0000+[^，,。；;\n]*/g, ' ')
  const mentionsMoney = new RegExp(TWD + '|\\$|元', 'i').test(body)
  const patterns = [
    new RegExp(TWD + '\\s*\\$?\\s*' + NUMBER, 'i'),
    new RegExp(NUMBER + '\\s*(?:元|' + TWD + ')', 'i'),
    new RegExp('(?:金額|消費|刷卡|付款|支付|扣款|退款|實付)[^\\d\\n]{0,6}?\\$\\s*' + NUMBER),
    new RegExp('(?<![A-Za-z])\\$\\s*' + NUMBER),
  ]
  for (const pattern of patterns) {
    const match = body.match(pattern)
    if (match) {
      const amount = toNumber(match[1])
      if (validReviewAmount(amount)) return { amount, mentionsMoney }
    }
  }
  const foreign = body.match(FOREIGN)
  if (foreign) return { amount: 0, foreign: foreign[1].toUpperCase() + ' ' + foreign[2], mentionsMoney: true }
  return { amount: 0, mentionsMoney }
}

/** Transaction date from the text (YYYY/MM/DD, ROC year or MM/DD), else the posting date. */
export function notificationDate(text: string, postedAt: number): string {
  const posted = taipeiParts(postedAt).date
  const full = text.match(/(?<!\d)(\d{4}|1\d{2})[./年-](\d{1,2})[./月-](\d{1,2})(?!\d)/)
  if (full) {
    const year = Number(full[1]) + (full[1].length === 3 ? 1911 : 0)
    const date = [year, full[2].padStart(2, '0'), full[3].padStart(2, '0')].join('-')
    if (validReviewDate(date)) return date
  }
  const short = text.match(/(?<![\d/])(\d{1,2})[/月](\d{1,2})日?(?![\d/])/)
  if (short) {
    let year = Number(posted.slice(0, 4))
    const tail = '-' + short[1].padStart(2, '0') + '-' + short[2].padStart(2, '0')
    // A December purchase notified in January belongs to last year.
    if (year + tail > posted) year -= 1
    if (validReviewDate(year + tail)) return year + tail
  }
  return posted
}

const DATE_TIME = /^(?:\d{2,4}[./年-])?\d{1,2}[./月-]\d{1,2}日?\s*(?:\d{1,2}:\d{2}(?::\d{2})?)?\s*/
const MERCHANT_STOP = /[\n，,。；;！!]/

function tidyMerchant(value: string): string {
  let merchant = value.replace(DATE_TIME, '').replace(/^(?:於|在|向|給)\s*/, '')
  merchant = merchant.split(MERCHANT_STOP)[0]
  merchant = merchant.replace(new RegExp('\\s*(?:' + TWD + '|\\$)\\s*[\\d,.]+.*$', 'i'), '')
    .replace(/\s*[\d,.]+\s*元.*$/, '')
    .replace(/\s*(?:刷卡|消費|付款|支付|扣款|交易)(?:成功|完成)?$/, '')
    .replace(/的$/, '')
    .replace(/^[「『"'“(（\s]+|[」』"'”)）\s:：]+$/g, '')
    .trim()
  if (!merchant || merchant.length > 40 || /^[\d\s:./-]+$/.test(merchant)) return ''
  if (/^(?:您|你)|卡號|末[四4]碼|信用卡|金融卡|帳戶|台灣時間/.test(merchant)) return ''
  return merchant
}

const GENERIC_TITLE = /付款|交易|消費|通知|成功|完成|提醒|錢包|Wallet|Pay\b|銀行|Bank|CUBE|Richart|Fubon|DAWHO|街口|全支付|悠遊付|icash/i

export function notificationMerchant(title: string, text: string, packageName = ''): string {
  const labeled = text.match(/(?:特約商店|特店名稱|商店名稱|商家名稱|消費商店|交易商店|消費地點|交易地點|收款方|付款對象|商店|特店|商家|店家|merchant)\s*[:：]\s*([^\n，,。；;]+)/i)
  if (labeled) {
    const merchant = tidyMerchant(labeled[1])
    if (merchant) return merchant
  }
  const quoted = text.match(/[「『]([^」』\n]{1,40})[」』]/)
  if (quoted) {
    const merchant = tidyMerchant(quoted[1])
    if (merchant) return merchant
  }
  const prose = [...text.matchAll(/(?:於|在)\s*([^於在\n，,。；;]{1,48}?)\s*(?:刷卡|消費|付款|支付|扣款|交易)/g)]
  for (const match of prose.reverse()) {
    const merchant = tidyMerchant(match[1])
    if (merchant) return merchant
  }
  const payee = text.match(/(?:付款|支付|轉帳)[^\n，,。；;給]{0,16}給\s*([^\n，,。；;]{1,48})/)
  if (payee) {
    const merchant = tidyMerchant(payee[1])
    if (merchant) return merchant
  }
  const english = text.match(/\b(?:at|to)\s+([A-Za-z0-9][^\n,.;]{1,40}?)(?:\s+(?:on|with|using)\b|[,.;\n]|$)/)
  if (english) {
    const merchant = tidyMerchant(english[1])
    if (merchant) return merchant
  }
  // Google Wallet / Samsung Wallet put the merchant in the title and the amount in the text.
  const wallet = packageName === 'com.google.android.apps.walletnfcrel' || packageName === 'com.samsung.android.spay'
  if (wallet && title && !GENERIC_TITLE.test(title)) return tidyMerchant(title)
  return ''
}

const CATEGORY_HINTS: Array<[RegExp, string]> = [
  [/uber ?eats|foodpanda|麥當勞|肯德基|摩斯|星巴克|路易莎|cama|咖啡|茶|餐|飲|食|麵|飯|早午|便當|7-?ELEVEN|統一超商|全家|萊爾富|OK ?超商|便利商店/i, '餐飲'],
  [/捷運|高鐵|台鐵|臺鐵|客運|公車|計程車|uber|line ?taxi|youbike|加油|中油|台塑石油|停車|etag|遠通/i, '交通'],
  [/全聯|家樂福|好市多|costco|momo|蝦皮|shopee|pchome|酷澎|coupang|博客來|ikea|大創|寶雅|屈臣氏|康是美|uniqlo|百貨/i, '購物'],
  [/netflix|spotify|youtube|disney|kkbox|影城|威秀|steam|playstation|nintendo/i, '娛樂'],
  [/電費|水費|瓦斯|電信|中華電信|台灣大哥大|遠傳|房租|管理費/i, '居住'],
  [/醫院|診所|藥局|牙醫/i, '醫療'],
]

function category(merchant: string, type: DraftTransaction['type']): string {
  if (type === '收入') return '其他'
  for (const [pattern, name] of CATEGORY_HINTS) if (pattern.test(merchant)) return name
  return '其他'
}

function account(text: string, kind: NotificationAppKind | undefined): string {
  if (/信用卡|刷卡|卡號|末[四4]碼|簽帳|visa|master|jcb|美國運通|•{2,}\s*\d{4}/i.test(text)) return '信用卡'
  if (kind === 'payment') return '行動支付'
  if (/轉帳|轉入|轉出|帳戶/.test(text)) return '轉帳'
  return ''
}

/**
 * One notification -> one draft, or null when it is not a completed transaction
 * (OTP, declined/cancelled, promotion, empty or system-redacted text).
 */
export function parseNotification(item: CapturedNotification, app?: NotificationApp): NotificationDraft | null {
  const title = clean(item.title)
  const text = clean(item.text)
  const whole = title + '\n' + text
  if (!text || OTP.test(whole) || FAILED.test(whole) || !ACTION.test(whole)) return null
  const { amount, foreign, mentionsMoney } = notificationAmount(whole)
  // No money at all (promotions, login alerts, 「消費提醒」 without an amount): not a transaction.
  if (!amount && !mentionsMoney) return null
  const refund = REFUND.test(whole)
  const income = !refund && INCOME.test(whole) && !/消費|刷卡|付款|扣款|轉出/.test(whole)
  const type: DraftTransaction['type'] = refund || income ? '收入' : '支出'
  const merchant = notificationMerchant(title, text, item.packageName)
  const draft: DraftTransaction = {
    date: notificationDate(text, item.postedAt),
    amount,
    category: refund ? '退款' : category(merchant, type),
    account: account(whole, app?.kind),
    note: merchant,
    type,
  }
  const notices: string[] = []
  if (foreign) notices.push('外幣消費 ' + foreign + '，請換算成新臺幣後再確認。')
  else if (!amount) notices.push('沒有讀到金額，請對照通知補上。')
  if (!merchant) notices.push('沒有讀到商家，請補上備註。')
  return {
    draft,
    notice: notices.length ? notices.join(' ') + '\n通知內容：' + [title, text].filter(Boolean).join('｜') : undefined,
    ...(foreign ? { foreign } : {}),
    fingerprint: (title + '\n' + text).replace(/\s+/g, ' ').trim(),
  }
}

/** Same calendar day, amount and direction: the same charge seen through another channel. */
export function sameChargeKey(draft: Pick<DraftTransaction, 'date' | 'amount' | 'type'>): string {
  if (!validReviewDate(draft.date) || !validReviewAmount(draft.amount)) return ''
  return JSON.stringify([draft.date, draft.amount, draft.type])
}
