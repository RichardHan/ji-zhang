// Short, plain notes about what the AI chain did (a model timed out, a source failed and the
// next one was tried). Only recorded while someone listens, e.g. the notification log.

let listener: ((step: string) => void) | null = null

/** Collect the steps of `work` (calls are sequential, so one listener at a time is enough). */
export async function traceAi<T>(work: () => Promise<T>, onStep: (step: string) => void): Promise<T> {
  const previous = listener
  listener = onStep
  try {
    return await work()
  } finally {
    listener = previous
  }
}

export function aiStep(step: string): void {
  listener?.(step)
}

/** "google/gemma-3-27b-it:free" -> "gemma-3-27b-it": enough to tell models apart on a phone. */
export function shortModelName(model: string): string {
  return String(model ?? '').trim().replace(/^.*\//, '').replace(/:free$/, '')
}
