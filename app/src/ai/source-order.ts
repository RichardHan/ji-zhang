import type { AiProviderId } from '../types'

export type AutoAiSource = Exclude<AiProviderId, 'auto'>

export const DEFAULT_AUTO_SOURCE_ORDER = ['local', 'nano', 'openrouter'] as const
export const AUTO_SOURCE_LABELS: Record<AutoAiSource, string> = {
  local: '本機 LiteRT-LM',
  nano: 'Gemini Nano',
  openrouter: 'OpenRouter 免費模型',
}

export function normalizeAutoSourceOrder(value: unknown): AutoAiSource[] {
  const order: AutoAiSource[] = []
  if (Array.isArray(value)) {
    for (const source of value) {
      if ((source === 'local' || source === 'nano' || source === 'openrouter') && !order.includes(source)) {
        order.push(source)
      }
    }
  }
  for (const source of DEFAULT_AUTO_SOURCE_ORDER) if (!order.includes(source)) order.push(source)
  return order
}

export function decodeAutoSourceOrder(value: string): AutoAiSource[] {
  try {
    return normalizeAutoSourceOrder(JSON.parse(value))
  } catch {
    return normalizeAutoSourceOrder(null)
  }
}

/** The order is a fallback chain, not a set of parallel requests. */
export async function runAutoSources<T>(
  order: unknown,
  enableNanoFallback: boolean,
  providers: Record<AutoAiSource, { isAvailable(): Promise<boolean>; run(): Promise<T> }>,
  onStep: (step: string) => void = () => undefined,
): Promise<T> {
  let lastError: unknown
  for (const source of normalizeAutoSourceOrder(order)) {
    if (source === 'nano' && !enableNanoFallback) continue
    const provider = providers[source]
    try {
      if (await provider.isAvailable()) return await provider.run()
    } catch (error) {
      lastError = error
      onStep(AUTO_SOURCE_LABELS[source] + ' 失敗，換下一個來源')
    }
  }
  if (lastError !== undefined) throw lastError instanceof Error ? lastError : new Error(String(lastError))
  throw new Error('沒有就緒的 AI 來源。請到設定下載本機模型、啟用 Gemini Nano，或設定 OpenRouter 金鑰。')
}
