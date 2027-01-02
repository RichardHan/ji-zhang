import { addDaysISO } from './dates'
import type { DraftTransaction, TxType } from './types'

// One-sentence bookkeeping without AI: 「午餐 120」「計程車 250 昨天」「昨天午餐 120，搭車 180」.
// Runs on the phone in a few microseconds, so a voice or typed entry can be confirmed with
// one tap. Anything without an amount is returned as a leftover and never guessed; the
// AI path (解析並預覽) is still there for sentences these rules do not understand.

export interface QuickParseResult {
  drafts: DraftTransaction[]
  /** Parts of the sentence that had no amount. Shown to the user, never booked. */
  leftovers: string[]
}

/** Past records used to reuse the category and payment method of the same note. */
export interface QuickHistoryItem {
  note: string
  category: string
  account: string
  type: TxType
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
const CN_NUM_CHARS = '零〇一二兩两三四五六七八九十百千萬万'

/** 一百二十 → 120, 一百二 → 120, 三千五 → 3500, 兩萬五 → 25000, 十五 → 15, 一二零 → 120. */
export function chineseToNumber(text: string): number | undefined {
  const s = text.replace(/万/g, '萬')
  if (!s || [...s].some((ch) => !(ch in CN_DIGITS) && !(ch in CN_UNITS) && ch !== '萬')) return undefined
  if (![...s].some((ch) => ch in CN_UNITS || ch === '萬')) {
    // Digit by digit, as people read prices: 一二零 → 120.
    return Number([...s].map((ch) => CN_DIGITS[ch]).join(''))
  }
  const parts = s.split('萬')
  if (parts.length > 2) return undefined
  if (parts.length === 2) {
    const high = parts[0] ? section(parts[0]) : 1
    if (high === undefined) return undefined
    const lowText = parts[1]
    // 兩萬五 → 25000 (the trailing digit is in thousands).
    if (lowText.length === 1 && lowText in CN_DIGITS) return high * 10000 + CN_DIGITS[lowText] * 1000
    const low = lowText ? section(lowText) : 0
    return low === undefined ? undefined : high * 10000 + low
  }
  return section(s)
}

function section(s: string): number | undefined {
  let total = 0
  let digit: number | undefined
  let lastUnit = 0
  let afterZero = false
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      if (digit && CN_DIGITS[ch] !== 0) return undefined
      if (CN_DIGITS[ch] === 0) afterZero = true
      digit = CN_DIGITS[ch]
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch]
      if (lastUnit && unit >= lastUnit) return undefined
      total += (digit === undefined || (digit === 0 && !total) ? 1 : digit) * unit
      digit = undefined
      lastUnit = unit
      afterZero = false
    } else {
      return undefined
    }
  }
  if (digit) {
    // 一百二 → 120, 三千五 → 3500; 一百零五 → 105.
    total += !afterZero && lastUnit >= 100 ? digit * (lastUnit / 10) : digit
  }
  return total
}

const WEEKDAYS: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

function weekdayOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return day === 0 ? 7 : day
}

function isoOf(y: number, m: number, d: number): string | undefined {
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function numberWord(text: string): number | undefined {
  return /^\d+$/.test(text) ? Number(text) : chineseToNumber(text)
}

const DAY_WORDS: Array<[RegExp, number]> = [
  [/大前天/, -3],
  [/前天/, -2],
  [/昨天|昨日|昨晚|昨早|昨天晚上|昨天中午/, -1],
  [/今天|今日|今早|今晚/, 0],
]
const MD_DATE = new RegExp(`(?<!\\d)([0-9]{1,2}|[${CN_NUM_CHARS}]{1,3})\\s*(?:/|月)\\s*([0-9]{1,2}|[${CN_NUM_CHARS}]{1,3})(?!\\d)\\s*(?:日|號|号)?`)
// 20號 / 20日 / 二十號; spoken 一日 is left alone (一日遊).
const D_DATE = new RegExp(`(?<!\\d)(?:([0-9]{1,2})\\s*(?:日|號|号)|([${CN_NUM_CHARS}]{1,3})\\s*(?:號|号))`)
const WEEK_DATE = /(上上|上)?\s*(?:週|周|禮拜|星期)\s*([一二三四五六日天])/

/** Removes one date expression from the text; returns the ISO date it meant, if any. */
function takeDate(text: string, today: string): { text: string; date?: string } {
  for (const [re, days] of DAY_WORDS) {
    const m = re.exec(text)
    if (m) return { text: cut(text, m), date: addDaysISO(today, days) }
  }
  const [ty, tm] = today.split('-').map(Number)
  const md = MD_DATE.exec(text)
  if (md) {
    const month = numberWord(md[1])
    const day = numberWord(md[2])
    if (month && day && month <= 12 && day <= 31) {
      let date = isoOf(ty, month, day)
      if (date && date > today) date = isoOf(ty - 1, month, day)
      if (date) return { text: cut(text, md), date }
    }
  }
  const wk = WEEK_DATE.exec(text)
  if (wk) {
    const target = WEEKDAYS[wk[2]]
    const current = weekdayOf(today)
    const weeksBack = wk[1] === '上上' ? 2 : wk[1] ? 1 : 0
    // Weeks start on Monday. 週三 = this week's Wednesday, or last week's if it is still ahead.
    let back = current - target + weeksBack * 7
    if (!weeksBack && back < 0) back += 7
    return { text: cut(text, wk), date: addDaysISO(today, -back) }
  }
  const d = D_DATE.exec(text)
  if (d) {
    const day = numberWord(d[1] ?? d[2])
    if (day && day <= 31) {
      let date = isoOf(ty, tm, day)
      if (date && date > today) date = tm === 1 ? isoOf(ty - 1, 12, day) : isoOf(ty, tm - 1, day)
      if (date) return { text: cut(text, d), date }
    }
  }
  return { text }
}

function cut(text: string, m: RegExpExecArray): string {
  return `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`
}

const ACCOUNT_WORDS: Array<[RegExp, string]> = [
  [/信用卡|刷卡|用卡/, '信用卡'],
  [/金融卡|簽帳卡|debit/i, '金融卡'],
  [/line\s*pay|街口|悠遊付|全支付|全盈|apple\s*pay|google\s*pay|samsung\s*pay|一卡通|icash\s*pay|行動支付|手機支付|悠遊卡/i, '行動支付'],
  [/轉帳|匯款/, '轉帳'],
  [/現金|付現/, '現金'],
]

const INCOME_WORDS: Array<[RegExp, string]> = [
  [/薪水|薪資|月薪|發薪/, '薪水'],
  [/獎金|年終|分紅/, '獎金'],
  [/股利|股息|利息|配息/, '投資'],
  [/退款|退費|退錢|退貨/, '退款'],
  [/收入|進帳|收到|賺了|賺/, '其他'],
]

// First match wins, so specific places come before generic food or shopping words.
const CATEGORY_WORDS: Array<[RegExp, string]> = [
  [/房租|租金|水費|電費|瓦斯|管理費|網路費|第四台/, '居住'],
  [/計程車|小黃|uber|搭車|坐車|車資|車費|捷運|公車|客運|高鐵|台鐵|火車|加油|油錢|停車|過路費|etag|機票|u-?bike|youbike|洗車/i, '交通'],
  [/看醫生|掛號|看診|診所|醫院|牙醫|藥局|買藥|藥|健保|復健/, '醫療'],
  [/學費|補習|課程|上課|書|講義|報名費/, '教育'],
  [/電影|遊戲|唱歌|ktv|netflix|spotify|門票|演唱會|展覽|旅遊|住宿|飯店|訂房|健身|運動/i, '娛樂'],
  [/早餐|午餐|中餐|晚餐|宵夜|消夜|早午餐|點心|下午茶|飲料|咖啡|奶茶|手搖|茶|便當|吃|餐|麵|飯|火鍋|壽司|燒烤|麥當勞|肯德基|摩斯|星巴克|路易莎|水果|零食|甜點|蛋糕|麵包|聚餐|請客/, '餐飲'],
  [/超商|便利商店|7-?11|7-eleven|小七|全家|萊爾富|全聯|家樂福|好市多|costco|日用品|衛生紙|洗衣|剪頭髮|理髮|電話費|手機費|話費|快遞|郵資|郵局/i, '日常'],
  [/衣服|褲子|鞋|包包|網購|蝦皮|momo|pchome|淘寶|耳機|手機殼|買/i, '購物'],
]

const FILLER = /早上|中午|晚上|花了|花費|總共|一共|共|大概|左右|付了|新台幣|台幣|塊錢|塊|元|圓|nt\$?|\$/gi
// A comma inside 1,280 is a thousands separator, not a new item.
const SEGMENT_SPLIT = /[，、；;。！!？?\n]|,(?!\d{3}(?!\d))|(?<!\d),|還有|然後|另外|以及/
// Arabic amounts not glued to letters or dashes (7-11, 3c, 85度c are names, not prices).
const ARABIC_AMOUNT = /(?<![\w\-.])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\w\-度])/g
const CHINESE_AMOUNT = new RegExp(`[${CN_NUM_CHARS}]+`, 'g')

interface AmountHit { index: number; end: number; amount: number }

function findAmounts(text: string): AmountHit[] {
  const hits: AmountHit[] = []
  for (const m of text.matchAll(ARABIC_AMOUNT)) {
    const whole = Number(m[1].replace(/,/g, ''))
    const amount = m[2] ? Math.round(Number(`${whole}.${m[2]}`)) : whole
    hits.push({ index: m.index!, end: m.index! + m[0].length, amount })
  }
  if (hits.length) return hits
  // Spoken numbers only when there is no digit at all, and only where they read as a price:
  // followed by 元/塊, at the end, or before a space. 五十嵐 and 一蘭 stay names.
  for (const m of text.matchAll(CHINESE_AMOUNT)) {
    const after = text.slice(m.index! + m[0].length)
    const priced = /^\s*(?:塊|元|圓|块)/.test(after)
    const free = after === '' || /^[\s]/.test(after)
    const hasUnit = /[十百千萬万]/.test(m[0])
    if (!priced && !(free && (hasUnit || m[0].length > 1))) continue
    const amount = chineseToNumber(m[0])
    if (amount) hits.push({ index: m.index!, end: m.index! + m[0].length, amount })
  }
  return hits
}

function clean(text: string): string {
  return text.replace(FILLER, ' ').replace(/[:：·・\-_~～()（）「」"'`]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function normalizedNote(note: string): string {
  return note.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function firstMatch(text: string, list: Array<[RegExp, string]>): { value: string; text: string } | undefined {
  for (const [re, value] of list) {
    const m = re.exec(text)
    if (m) return { value, text: cut(text, m as RegExpExecArray) }
  }
  return undefined
}

interface Piece { body: string; amount: number; date?: string; account?: string }

/**
 * Parses 「午餐 120」, 「計程車 250 昨天」, 「昨天午餐 120，搭車 180 信用卡」 into drafts.
 * `today` is the Taipei date (YYYY-MM-DD). `history` (newest first) lets a known note
 * reuse the category and payment method it had last time.
 */
export function parseQuickEntry(input: string, today: string, history: readonly QuickHistoryItem[] = []): QuickParseResult {
  const drafts: DraftTransaction[] = []
  const leftovers: string[] = []
  const text = input.normalize('NFKC')
  if (!text.trim()) return { drafts, leftovers }

  const pieces: Piece[] = []
  // A date applies to its own segment and the segments after it; items said before the
  // first date in the sentence ("午餐 120，搭車 180 昨天" → both yesterday) share that one.
  let currentDate: string | undefined
  let firstDate: string | undefined
  for (const rawSegment of text.split(SEGMENT_SPLIT)) {
    let segment = rawSegment.replace(/\d{1,2}\s*[:：]\s*\d{2}/g, ' ')
      .replace(new RegExp(`(?:[0-9]{1,2}|[${CN_NUM_CHARS}]{1,3})\\s*[點点](?:\\s*(?:[0-9]{1,2}|[${CN_NUM_CHARS}]{1,3})\\s*分|半)?`, 'g'), ' ')
    if (!segment.trim()) continue
    const dated = takeDate(segment, today)
    segment = dated.text
    if (dated.date) {
      currentDate = dated.date
      firstDate ??= dated.date
    }
    // "711 85": a bare 711 next to another number is the convenience store.
    if ((segment.match(/\d+/g) ?? []).length > 1) segment = segment.replace(/(?<!\d)711(?!\d)/g, '小七')

    const hits = findAmounts(segment)
    if (!hits.length) {
      // 「…，刷卡」 or 「…，昨天」 on its own: a payment method for the item before it.
      const account = firstMatch(segment, ACCOUNT_WORDS)
      const rest = clean(account ? account.text : segment)
      if (!rest && account && pieces.length) pieces[pieces.length - 1].account = account.value
      else if (rest) leftovers.push(rawSegment.trim())
      continue
    }
    let start = 0
    hits.forEach((hit, i) => {
      const before = segment.slice(start, hit.index)
      const tail = i === hits.length - 1 ? segment.slice(hit.end) : ''
      const amountText = segment.slice(hit.index, hit.end)
      start = hit.end
      if (i > 0 && !clean(before) && !clean(tail)) {
        // 「午餐 120 150」: a second bare number is shown, not booked.
        leftovers.push(amountText.trim())
        return
      }
      pieces.push({ body: `${before} ${tail}`, amount: hit.amount, date: currentDate })
    })
  }

  for (const piece of pieces) {
    let body = piece.body
    const accountHit = firstMatch(body, ACCOUNT_WORDS)
    if (accountHit) body = accountHit.text
    const income = firstMatch(body, INCOME_WORDS)
    const type: TxType = income ? '收入' : '支出'
    const note = clean(body)
    const known = note ? history.find((h) => h.type === type && normalizedNote(h.note) === normalizedNote(note)) : undefined
    const category = known?.category
      || (income ? income.value : firstMatch(note, CATEGORY_WORDS)?.value)
      || '其他'
    drafts.push({
      date: piece.date ?? firstDate ?? today,
      amount: piece.amount,
      category,
      account: piece.account ?? accountHit?.value ?? known?.account ?? '',
      note,
      type,
    })
  }
  return { drafts, leftovers }
}

/** Removes the amounts findAmounts sees (digits first; spoken numbers once no digit is left). */
function dropAmounts(text: string): string {
  let out = text
  for (const hit of findAmounts(text).reverse()) out = `${out.slice(0, hit.index)} ${out.slice(hit.end)}`
  return out
}

// Spoken padding around what was bought: 「這個是蝦皮的洋芋片」 → 「蝦皮 洋芋片」,
// 「我在全聯買的衛生紙」 → 「全聯 衛生紙」. 買 on its own stays (「全聯 買菜」).
const SPOKEN_LEAD = /^(?:這一筆|這個|這筆|這|那個|那筆|那|就是|就|剛剛|剛才|其實|我|是|在|啊|嗯|呃|喔|\s)+/
const SPOKEN_TAIL = /(?:買的|買了|的|啦|喔|哦|囉|了|啊|吧|\s)+$/

function tidySpoken(text: string): string {
  return text
    .split(/\s+/)
    .map((word) => word.replace(SPOKEN_LEAD, '').replace(SPOKEN_TAIL, ''))
    .join(' ')
    .replace(/買(?:的|了)(?=\S)/g, ' ')
    .replace(/(\p{Script=Han}{2,})的(?=\p{Script=Han})/gu, '$1 ')
}

export interface SpokenDetail {
  /** What was said, without amounts, dates and filler words. Empty when nothing useful was said. */
  note: string
  category?: string
  account?: string
}

/**
 * 「全聯 買菜跟衛生紙」 said about a record whose amount and date are already known (a push
 * notification, a receipt): returns the words to add to its note, plus a category and payment
 * method when the words name one. Amounts and dates in the sentence are dropped, never used,
 * because the bank's numbers are more reliable than speech recognition.
 */
export function spokenDetail(input: string, type: TxType, history: readonly QuickHistoryItem[] = []): SpokenDetail {
  let text = input.normalize('NFKC').replace(/[，、；;。！!？?\n]+/g, ' ')
  text = text.replace(/\d{1,2}\s*[:：]\s*\d{2}/g, ' ')
  text = takeDate(text, '2000-01-01').text
  text = dropAmounts(dropAmounts(text.replace(/(?<!\d)711(?!\d)/g, '小七')))
  const accountHit = firstMatch(text, ACCOUNT_WORDS)
  if (accountHit) text = accountHit.text
  const said = clean(text)
  const note = clean(tidySpoken(said))
  if (!note) return { note: '', account: accountHit?.value }
  const known = history.find((h) => h.type === type && normalizedNote(h.note) === normalizedNote(note))
  const words = type === '收入' ? INCOME_WORDS : CATEGORY_WORDS
  const category = known?.category || firstMatch(note, words)?.value || firstMatch(said, words)?.value
  return { note, category: category && category !== '其他' ? category : undefined, account: accountHit?.value ?? known?.account }
}
