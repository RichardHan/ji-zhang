// Time limits for AI calls. A cloud model that never answers must not hold up the
// notification queue or the rest of the app.

/** One OpenRouter request; past this the next candidate model is tried. */
export const OPENROUTER_REQUEST_TIMEOUT_MS = 20_000

export class AiTimeoutError extends Error {
  constructor(ms: number) {
    super(`AI ${Math.round(ms / 1000)} 秒沒有回應`)
    this.name = 'AiTimeoutError'
  }
}

/** fetch that is aborted after `ms`; the abort surfaces as AiTimeoutError. */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  ms: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (controller.signal.aborted) throw new AiTimeoutError(ms)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** Resolve with `work`, or reject with AiTimeoutError after `ms` (the work itself is not cancelled). */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiTimeoutError(ms)), ms)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}
