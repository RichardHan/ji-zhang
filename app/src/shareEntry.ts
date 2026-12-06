import { invoiceCandidate } from './invoice'
import { isMailShare } from './mail'

// Android share sheet (#13). ReceiptPhotoPlugin turns ACTION_SEND / ACTION_SEND_MULTIPLE into
// two events: `sharedInvoice` (text, .eml) and `sharedImages` (screenshots and photos, already
// copied, downscaled, rotated and OCR'd on the device). Nothing here saves a transaction: every
// path ends in the 待確認 list.
export type SharedTextTarget = 'mail' | 'invoice' | 'share'

const invoiceNumberLike = /(?<![A-Za-z\d])[A-Za-z]{2}[-\s]?\d{8}(?![A-Za-z\d])|^\*\*|^[A-Z]{2}\d{15}/m

// Mail-like text keeps going to 匯入 Gmail 郵件 and receipt/invoice text to 匯入電子發票／收據, as
// before. Anything else (「午餐 180」, a bank SMS, an order summary) goes to the new share screen,
// where the AI text parser can read it.
export function classifySharedText(share: { mail?: boolean; subject?: string; text?: string; error?: string }): SharedTextTarget {
  const text = share.text ?? ''
  if (share.mail || isMailShare(text, share.subject)) return 'mail'
  if (share.error) return 'invoice'
  try {
    const candidate = invoiceCandidate({ text })
    return candidate.number || candidate.draft.amount ? 'invoice' : 'share'
  } catch {
    return invoiceNumberLike.test(text.normalize('NFKC')) ? 'invoice' : 'share'
  }
}

export interface StageOutcome { staged: number; failed: { index: number; message: string }[] }

// Stage every shared image on its own. One unreadable or failing image must not drop the rest.
export async function stageEach<T>(
  items: readonly T[],
  stage: (item: T, index: number) => Promise<void>,
  isReadable: (item: T) => string | undefined = () => undefined,
): Promise<StageOutcome> {
  const outcome: StageOutcome = { staged: 0, failed: [] }
  for (const [index, item] of items.entries()) {
    const unreadable = isReadable(item)
    if (unreadable) {
      outcome.failed.push({ index, message: unreadable })
      continue
    }
    try {
      await stage(item, index)
      outcome.staged++
    } catch (err) {
      outcome.failed.push({ index, message: err instanceof Error ? err.message : String(err) })
    }
  }
  return outcome
}
