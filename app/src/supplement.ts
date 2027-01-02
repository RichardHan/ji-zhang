import { formatTWD } from './dates'
import { validReviewAmount, validReviewDate } from './review'
import type { DraftTransaction } from './types'

// 語音補充 / 拍照補充 on a pending record (待確認入帳): the user says a sentence or takes a
// photo, and what it names is added to the record they are looking at. The amount, date and
// direction already on the record (usually from the bank's push notification) are kept;
// what is found only fills fields that are empty or still the default.

export interface FoundDetail {
  note?: string
  category?: string
  account?: string
  /** Only from a photo: used when the record has no amount yet, otherwise compared. */
  amount?: number
  date?: string
}

export interface SupplementResult {
  draft: DraftTransaction
  /** Plain names of the fields that changed, e.g. ['備註', '分類']. */
  filled: string[]
  notice?: string
}

const key = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

/** Adds new words to a note without repeating what is already there. */
export function mergeNote(current: string, found: string): string {
  const now = current.trim()
  const add = found.trim()
  if (!add) return now
  if (!now || key(add).includes(key(now))) return add
  if (key(now).includes(key(add))) return now
  return `${now} ${add}`
}

export function applySupplement(draft: DraftTransaction, found: FoundDetail): SupplementResult {
  const next = { ...draft }
  const filled: string[] = []
  const notices: string[] = []
  const note = mergeNote(draft.note, found.note ?? '')
  if (note !== draft.note.trim()) {
    next.note = note
    filled.push('備註')
  }
  if (found.category && found.category !== draft.category && (!draft.category || draft.category === '其他')) {
    next.category = found.category
    filled.push('分類')
  }
  if (found.account && !draft.account.trim()) {
    next.account = found.account
    filled.push('付款方式')
  }
  if (found.amount && validReviewAmount(found.amount)) {
    if (!validReviewAmount(draft.amount)) {
      next.amount = found.amount
      filled.push('金額')
    } else if (found.amount !== draft.amount) {
      notices.push(`照片上的金額是 ${formatTWD(found.amount)}，和這筆的 ${formatTWD(draft.amount)} 不同，請核對。`)
    }
  }
  if (found.date && validReviewDate(found.date) && !validReviewDate(draft.date)) {
    next.date = found.date
    filled.push('日期')
  }
  return { draft: next, filled, notice: notices.join(' ') || undefined }
}
