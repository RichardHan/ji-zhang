import { storage } from '../storage'

/**
 * Results of the hourly OpenRouter free-model bench (tools/openrouter-tester), published on the
 * public bench-results branch. The app reads it to try the free models that actually answer well
 * first. Anything wrong with the file (unreachable, wrong format, too old) means "no ranking", and
 * the caller keeps its built-in order.
 */
export const BENCH_URL =
  'https://raw.githubusercontent.com/RichardHan/ji-zhang/bench-results/openrouter/latest.json'

/** Re-download at most once an hour (the bench runs hourly; raw.githubusercontent caches ~5 min). */
export const BENCH_REFRESH_MS = 60 * 60 * 1000
/** A ranking older than this is ignored: the bench probably stopped running. */
export const BENCH_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
/** Models the bench tried this often and scored below this are moved to the end of the list. */
export const BENCH_AVOID_SCORE = 0.2
const FETCH_TIMEOUT_MS = 4000

export type BenchKind = 'text' | 'vision'

export interface BenchRanking {
  /** When the bench produced the file (ms since epoch). */
  generatedAt: number
  /** Taipei time as written by the bench, for display only. */
  generatedAtTaipei: string
  /** Recommended model first, then fallbacks; only models that met the bench's quality bar. */
  preferred: Record<BenchKind, string[]>
  /** Models with enough samples that (almost) never answered correctly. */
  avoid: Record<BenchKind, string[]>
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    const id = typeof item === 'string' ? item.trim() : ''
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

/** Reads latest.json (schema_version 1). Returns null for anything it does not understand. */
export function parseBenchRanking(raw: unknown): BenchRanking | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as Record<string, unknown>
  if (b.schema_version !== 1) return null
  const generatedAt = Date.parse(String(b.generated_at ?? ''))
  if (!Number.isFinite(generatedAt)) return null
  const recommended = (b.recommended ?? {}) as Record<string, unknown>
  const fallbacks = (b.fallbacks ?? {}) as Record<string, unknown>
  const minSamples = Math.max(1, Number(b.min_samples) || 3)

  const preferred = {
    text: strings([recommended.text, ...strings(fallbacks.text)]),
    vision: strings([recommended.vision, ...strings(fallbacks.vision)]),
  }
  const avoid: Record<BenchKind, string[]> = { text: [], vision: [] }
  for (const model of Array.isArray(b.models) ? b.models : []) {
    if (!model || typeof model !== 'object') continue
    const m = model as Record<string, unknown>
    const id = typeof m.id === 'string' ? m.id.trim() : ''
    if (!id) continue
    for (const [kind, field] of [['text', 'text'], ['vision', 'image']] as const) {
      const stats = m[field] as Record<string, unknown> | undefined
      const samples = Number(stats?.samples) || 0
      const score = Number(stats?.score)
      if (samples >= minSamples && Number.isFinite(score) && score < BENCH_AVOID_SCORE
        && !preferred[kind].includes(id)) {
        avoid[kind].push(id)
      }
    }
  }
  return {
    generatedAt,
    generatedAtTaipei: String(b.generated_at_taipei ?? ''),
    preferred,
    avoid,
  }
}

export function isBenchFresh(ranking: BenchRanking, now = Date.now()): boolean {
  return now - ranking.generatedAt <= BENCH_MAX_AGE_MS
}

/**
 * Orders candidate ids: the bench's recommended models first (in bench order), then the given
 * order, and models the bench found broken last. Ids not in `candidates` are never added.
 */
export function applyBenchOrder(candidates: string[], ranking: BenchRanking | null, kind: BenchKind): string[] {
  if (!ranking) return [...candidates]
  const head = ranking.preferred[kind].filter((id) => candidates.includes(id))
  const tail = candidates.filter((id) => ranking.avoid[kind].includes(id) && !head.includes(id))
  const middle = candidates.filter((id) => !head.includes(id) && !tail.includes(id))
  return [...head, ...middle, ...tail]
}

interface CachedBench {
  fetchedAt: number
  ranking: BenchRanking
}

function validRanking(value: unknown): value is BenchRanking {
  if (!value || typeof value !== 'object') return false
  const r = value as BenchRanking
  const lists = [r.preferred?.text, r.preferred?.vision, r.avoid?.text, r.avoid?.vision]
  return Number.isFinite(r.generatedAt) && lists.every((l) => Array.isArray(l) && l.every((id) => typeof id === 'string'))
}

async function readCache(): Promise<CachedBench | null> {
  try {
    const data = JSON.parse(await storage.getBenchCache()) as Partial<CachedBench>
    if (!Number.isFinite(data?.fetchedAt) || !validRanking(data?.ranking)) return null
    return { fetchedAt: data.fetchedAt as number, ranking: data.ranking }
  } catch {
    return null
  }
}

async function download(): Promise<BenchRanking | null> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null
  try {
    const res = await fetch(BENCH_URL, { cache: 'no-store', credentials: 'omit', signal: controller?.signal })
    if (!res.ok) return null
    return parseBenchRanking(await res.json())
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * The bench ranking to use now, or null (caller keeps its own order). Downloads at most once an
 * hour, falls back to the last good copy when offline, and ignores rankings older than 3 days.
 */
export async function getBenchRanking(options?: { force?: boolean; now?: number }): Promise<BenchRanking | null> {
  const now = options?.now ?? Date.now()
  const cached = await readCache()
  let ranking = cached?.ranking ?? null
  if (options?.force || !cached || now - cached.fetchedAt >= BENCH_REFRESH_MS) {
    const fresh = await download()
    if (fresh) {
      ranking = fresh
      try {
        await storage.setBenchCache(JSON.stringify({ fetchedAt: now, ranking: fresh }))
      } catch {
        // A cache write failure only means downloading again next time.
      }
    }
  }
  return ranking && isBenchFresh(ranking, now) ? ranking : null
}
