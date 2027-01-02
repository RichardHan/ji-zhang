import type { ResolveOptions } from './ai'
import { foreignCurrency, receiptDraft } from './receipt'
import { validReviewAmount } from './review'
import type { DraftTransaction } from './types'

/**
 * Which AI may read a receipt photo. An on-device model when one is ready; the cloud only when
 * the user picked OpenRouter as the AI source in Settings. In 「自動」 a photo never leaves the
 * phone, so undefined means: use the on-phone text reading alone.
 */
export function photoAiSettings(settings: ResolveOptions, localReady: boolean): ResolveOptions | undefined {
  if (settings.aiProvider === 'openrouter') return settings
  if (!localReady) return undefined
  return { ...settings, aiProvider: settings.aiProvider === 'nano' ? 'nano' : 'local' }
}

/**
 * Combines the on-phone text reading (receiptDraft) with what an AI read from the photo.
 * The text reading's amount and date win when it found them; a receipt that may not be in
 * TWD keeps its amount blank whatever the AI says.
 */
export function mergePhotoDrafts(text: string, ai: DraftTransaction[]): DraftTransaction[] {
  const ocr = receiptDraft(text)
  const foreign = foreignCurrency(text)
  if (!ai.length) return [ocr]
  if (ai.length > 1) return foreign ? ai.map((draft) => ({ ...draft, amount: 0 })) : ai
  const [tx] = ai
  return [{
    ...tx,
    note: tx.note || ocr.note,
    amount: foreign ? 0 : validReviewAmount(ocr.amount) ? ocr.amount : tx.amount,
    date: ocr.date || tx.date,
    type: tx.type || ocr.type,
  }]
}
