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
  { packageName: 'com.ipass.ipassmoney', label: '一卡通 iPASS MONEY', kind: 'payment' },
  { packageName: 'tw.com.pluspay.oneapp', label: '全盈+PAY', kind: 'payment' },
  { packageName: 'tw.com.pchome.android.pi', label: 'Pi 拍錢包', kind: 'payment' },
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

/**
 * Select-all / clear-all for one group of preset apps on the settings page.
 * Select-all adds the group's installed apps (all of the group when none is
 * known to be installed); clear-all removes every app of the group.
 * Apps outside the group, including custom package names, are left alone.
 */
export function bulkSelectPackages(current: readonly string[], group: readonly string[], installed: readonly string[], on: boolean): string[] {
  const next = new Set(current)
  if (!on) {
    for (const id of group) next.delete(id)
    return [...next]
  }
  const have = new Set(installed)
  const present = group.filter((id) => have.has(id))
  for (const id of present.length ? present : group) next.add(id)
  return [...next]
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
// Someone paid or transferred money to the user ("王小明 轉帳 NT$500 給您", "您已收到王小明的轉帳").
// Checked before the purchase words, because these sentences also say 付款 / 轉帳.
const TO_YOU = /(?:轉帳|付款|匯款|轉了).{0,24}給(?:您|你)(?![的之]?(?:好友|朋友))|向(?:您|你)付款|(?:您|你)(?:已)?收到.{0,16}(?:轉帳|款項|付款|紅包)/
const ACTION = /消費|刷卡|付款|支付|扣款|交易|退款|退刷|退貨|退費|轉入|轉出|轉帳|存入|收款|spent|paid|payment|purchase|charged|refund/i
// Balances, limits and rewards are amounts too, but never the transaction amount.
const NOT_AMOUNT = /(?:帳戶)?(?:可用)?餘額|可用額度|剩餘額度|信用額度|累積(?:消費)?|回饋|點數|紅利|街口幣|全點|LINE ?POINTS?|OPENPOINT|e ?point|balance|available credit/gi
const TWD = '(?:NT\\$|NTD|TWD|新[臺台]幣|[臺台]幣|NT)'
const NUMBER = '((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?)'

// Foreign currencies, written as an ISO code, a $ variant (HK$, US$), a symbol (¥ € £ ₩)
// or a Chinese name, before or after the number. Google Wallet abroad shows only the local
// symbol ("¥1,200"), so symbols matter as much as codes. A bare ¥ is read as yen: Google
// Wallet shows it in Japan, while Chinese charges arrive from banks as CNY / 人民幣. Reading it
// as JPY also lets the wallet push merge with the card issuer's "JPY 1,200" push.
const CURRENCY_CODES = 'USD|JPY|EUR|HKD|KRW|CNY|GBP|SGD|THB|AUD|CAD|NZD|MYR|VND|PHP|MOP|CHF'
const CURRENCY_WORDS = '円|日[幣圓元]|美[元金]|歐元|港[幣元]|韓[元圜]|人民幣|英鎊|新加坡幣|泰銖'
const CURRENCY_ALIASES: Record<string, string> = {
  'JP¥': 'JPY', 'CN¥': 'CNY', RMB: 'CNY', 'HK$': 'HKD', 'US$': 'USD', 'S$': 'SGD', 'SG$': 'SGD',
  'A$': 'AUD', 'AU$': 'AUD', 'C$': 'CAD', 'CA$': 'CAD', 'NZ$': 'NZD', 'MOP$': 'MOP',
  '¥': 'JPY', '€': 'EUR', '£': 'GBP', '₩': 'KRW', '฿': 'THB', '₫': 'VND',
  円: 'JPY', 日幣: 'JPY', 日圓: 'JPY', 日元: 'JPY', 美元: 'USD', 美金: 'USD', 歐元: 'EUR', 港幣: 'HKD', 港元: 'HKD',
  韓元: 'KRW', 韓圜: 'KRW', 人民幣: 'CNY', 英鎊: 'GBP', 新加坡幣: 'SGD', 泰銖: 'THB',
}
const FOREIGN_NUMBER = '((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)'
const FOREIGN_BEFORE = new RegExp('(?<![A-Za-z])(JP¥|CN¥|RMB|MOP\\$|HK\\$|US\\$|SG?\\$|AU?\\$|CA?\\$|NZ\\$|¥|€|£|₩|฿|₫|'
  + CURRENCY_CODES + '|' + CURRENCY_WORDS + ')\\s*' + FOREIGN_NUMBER, 'i')
const FOREIGN_AFTER = new RegExp(FOREIGN_NUMBER + '\\s*(' + CURRENCY_WORDS + '|' + CURRENCY_CODES + ')(?![A-Za-z])', 'i')
// A number is a whole amount only when no digit, points, percent or currency follows it.
const AMOUNT_END = '(?![\\d,]|\\.\\d|\\s*(?:點|%|' + CURRENCY_WORDS + '|' + CURRENCY_CODES + '))'
// The amount actually paid wins over the order total when both are shown.
const PAID = new RegExp('(?:實付|實際支付|實際付款|實際扣款|實扣)(?:金額)?\\s*[:：]?\\s*(?:' + TWD + ')?\\s*\\$?\\s*' + NUMBER + AMOUNT_END, 'i')
// "付款金額：120" with no currency at all: wallets that only ever charge TWD.
const LABELLED = new RegExp('(?:實付|付款|消費|交易|扣款|支付|刷卡|退款|轉帳|入帳)金額\\s*[:：]?\\s*' + NUMBER + AMOUNT_END)

function currencyCode(token: string): string {
  const upper = token.toUpperCase()
  return CURRENCY_ALIASES[upper] ?? CURRENCY_ALIASES[token] ?? upper
}

/** "JPY 1,200" (ISO code where the notification makes it clear), or undefined. */
export function foreignAmount(text: string): string | undefined {
  const before = text.match(FOREIGN_BEFORE)
  if (before) return currencyCode(before[1]) + ' ' + before[2]
  const after = text.match(FOREIGN_AFTER)
  if (after) return currencyCode(after[2]) + ' ' + after[1]
  return undefined
}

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
  const paid = text.match(PAID)
  if (paid && validReviewAmount(toNumber(paid[1]))) return { amount: toNumber(paid[1]), mentionsMoney: true }
  const body = text.replace(NOT_AMOUNT, match => '\u0000'.repeat(match.length))
    // Drop whatever follows a balance/reward label up to the end of its clause.
    .replace(/\u0000+[^，,。；;\n]*/g, ' ')
  const foreign = foreignAmount(body)
  const mentionsMoney = Boolean(foreign) || new RegExp(TWD + '|\\$|元', 'i').test(body)
  const patterns = [
    new RegExp(TWD + '\\s*\\$?\\s*' + NUMBER, 'i'),
    new RegExp(NUMBER + '\\s*(?:元|' + TWD + ')', 'i'),
    new RegExp('(?:金額|消費|刷卡|付款|支付|扣款|退款|實付)[^\\d\\n]{0,6}?(?<![A-Za-z])\\$\\s*' + NUMBER),
    new RegExp('(?<![A-Za-z])\\$\\s*' + NUMBER),
  ]
  for (const pattern of patterns) {
    const match = body.match(pattern)
    if (match) {
      const amount = toNumber(match[1])
      if (validReviewAmount(amount)) return { amount, mentionsMoney }
    }
  }
  if (foreign) return { amount: 0, foreign, mentionsMoney: true }
  const labelled = body.match(LABELLED)
  if (labelled && validReviewAmount(toNumber(labelled[1]))) return { amount: toNumber(labelled[1]), mentionsMoney: true }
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
    // One-line notifications: "商店名稱：範例書店 交易金額：$199" stops at the next label.
    .replace(/\s+[^\s:：]{1,6}[:：].*$/, '')
  merchant = merchant.replace(new RegExp('\\s*(?:' + TWD + '|\\$)\\s*[\\d,.]+.*$', 'i'), '')
    .replace(/\s*[\d,.]+\s*元.*$/, '')
    // "7-ELEVEN 範例門市 使用 icash Pay": the wallet or card used is not part of the shop name.
    .replace(/\s*(?:使用|透過)\s*\S.*$/, '')
    .replace(/\s*(?:刷卡|消費|付款|支付|扣款|交易)(?:成功|完成)?$/, '')
    .replace(/的$/, '')
    .replace(/^[「『"'“(（\s]+|[」』"'”)）\s:：]+$/g, '')
    .trim()
  if (!merchant || merchant.length > 40 || /^[\d\s:./-]+$/.test(merchant)) return ''
  if (/^(?:您|你)|卡號|末[四4]碼|信用卡|金融卡|帳戶|台灣時間/.test(merchant)) return ''
  return merchant
}

const GENERIC_TITLE = /付款|交易|消費|通知|成功|完成|提醒|錢包|Wallet|Pay\b|銀行|Bank|CUBE|Richart|Fubon|DAWHO|街口|全支付|悠遊付|icash|iPASS|一卡通|全盈|拍錢包/i

export function notificationMerchant(title: string, text: string, packageName = ''): string {
  const labeled = text.match(/(?:特約商店|特約機構|交易對象|收款商店|消費店家|收款人|特店名稱|商店名稱|商家名稱|消費商店|交易商店|消費地點|交易地點|收款方|付款對象|商店|特店|商家|店家|merchant)\s*[:：]\s*([^\n，,。；;]+)/i)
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
  // Money from someone else: the payer is the note.
  const payer = text.match(/(?:^|\n)\s*([^\n，,。；;]{1,20}?)\s*(?:已)?(?:轉帳|付款|匯款|轉了)[^\n，,。；;]{0,24}給(?:您|你)/)
    ?? text.match(/(?:您|你)(?:已)?收到\s*([^\n，,。；;]{1,20}?)\s*(?:的|之)?(?:轉帳|款項|付款|紅包)/)
  if (payer) {
    const merchant = tidyMerchant(payer[1])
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

/** Category from the shop name (same hints as push notifications); 「其他」 when unknown. */
export function guessCategory(merchant: string, type: DraftTransaction['type'] = '支出'): string {
  return category(merchant, type)
}

/** 信用卡 / 行動支付 / 轉帳 from the words, or '' (same rules as push notifications). */
export function guessAccount(text: string, wallet = false): string {
  return account(text, wallet ? 'payment' : undefined)
}

const TRANSIT = /捷運|公車|客運|台鐵|臺鐵|高鐵|輕軌|乘車|搭乘|進站|出站|車資|YouBike/i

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
  const income = !refund && (TO_YOU.test(whole) || (INCOME.test(whole) && !/消費|刷卡|付款|扣款|轉出/.test(whole)))
  const type: DraftTransaction['type'] = refund || income ? '收入' : '支出'
  const merchant = notificationMerchant(title, text, item.packageName)
  // Transit taps (悠遊卡 / 一卡通 in a wallet) name the ride, not a shop.
  const transit = !refund && type === '支出' && (!merchant || /^(?:悠遊卡|一卡通|iPASS|icash)/i.test(merchant)) && TRANSIT.test(whole)
  const draft: DraftTransaction = {
    date: notificationDate(text, item.postedAt),
    amount,
    category: refund ? '退款' : transit ? '交通' : category(merchant, type),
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
