import {
  PREFERRED_FREE_TEXT_MODELS,
  PREFERRED_FREE_VISION_MODELS,
} from '../constants'
import { storage } from '../storage'
import { applyBenchOrder, getBenchRanking, type BenchRanking } from './bench-ranking'

const MODELS_URL = 'https://openrouter.ai/api/v1/models'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

export type ModelKind = 'text' | 'vision'
export type PriceFilter = 'all' | 'free' | 'paid'

export interface CatalogModel {
  id: string
  name: string
  promptPrice: number
  completionPrice: number
  mayHaveOtherFees: boolean
  isFree: boolean
  isVision: boolean
  contextLength: number
}

interface RawModel {
  id?: string
  name?: string
  pricing?: Record<string, unknown>
  architecture?: { input_modalities?: string[] }
  context_length?: number
}

export function parseCatalogModel(raw: RawModel): CatalogModel | null {
  const id = String(raw.id ?? '').trim()
  if (!id) return null
  function price(value: unknown): number {
    if (typeof value === 'number') return value
    return typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  }
  const pricing = raw.pricing ?? {}
  const prompt = price(pricing.prompt)
  const completion = price(pricing.completion)
  const mayHaveOtherFees = Object.entries(pricing).some(([field, value]) => {
    if (field === 'prompt' || field === 'completion' || field === 'discount' || value == null) return false
    // Conditional overrides can add a charge even if the default price is zero.
    return field === 'overrides' && Array.isArray(value) ? value.length > 0 : price(value) !== 0
  })
  const freeVariant = id.endsWith(':free')
    && (pricing.prompt == null || prompt === 0) && (pricing.completion == null || completion === 0)
  const modalities = (raw.architecture?.input_modalities ?? []).map((m) => String(m).toLowerCase())
  return {
    id,
    name: String(raw.name ?? id).trim() || id,
    promptPrice: prompt,
    completionPrice: completion,
    mayHaveOtherFees,
    isFree: !mayHaveOtherFees && (freeVariant || (prompt === 0 && completion === 0)),
    isVision: modalities.includes('image'),
    contextLength: Number(raw.context_length) || 0,
  }
}

export function formatUsdPerMillion(perToken: number): string {
  if (!Number.isFinite(perToken) || perToken < 0) return '價格未提供'
  if (perToken === 0) return '免費'
  const perMillion = perToken * 1_000_000
  if (perMillion < 0.01) return `$${perMillion.toPrecision(2)}`
  if (perMillion < 1) return `$${perMillion.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}`
  return `$${perMillion.toFixed(2).replace(/\.00$/, '')}`
}

export function formatModelPrice(model: CatalogModel): string {
  if (model.isFree) return '免費'
  return `輸入 ${formatUsdPerMillion(model.promptPrice)} / 輸出 ${formatUsdPerMillion(model.completionPrice)}（每百萬 token）${model.mayHaveOtherFees ? '；可能另有費用' : ''}`
}

export function filterCatalog(
  models: CatalogModel[],
  options: { kind?: ModelKind; price?: PriceFilter; query?: string },
): CatalogModel[] {
  const query = (options.query ?? '').trim().toLowerCase()
  return models.filter((m) => {
    if (options.kind === 'vision' && !m.isVision) return false
    if (options.price === 'free' && !m.isFree) return false
    if (options.price === 'paid' && m.isFree) return false
    if (!query) return true
    return m.id.toLowerCase().includes(query) || m.name.toLowerCase().includes(query)
  })
}

function uniqueIds(ids: string[]): string[] {
  const out: string[] = []
  for (const id of ids) {
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

/**
 * Free candidates in the order auto-pick tries them: the bench's recommended models first (when a
 * recent ranking is available), then the built-in preferred list, then the rest alphabetically,
 * and models the bench found (almost) never answering last.
 */
export function rankFreeCandidates(models: CatalogModel[], kind: ModelKind, bench: BenchRanking | null = null): string[] {
  const preferred: string[] =
    kind === 'vision' ? [...PREFERRED_FREE_VISION_MODELS] : [...PREFERRED_FREE_TEXT_MODELS]
  const eligible = models.filter((m) => m.isFree && (kind === 'text' || m.isVision))
  const byId = new Map(eligible.map((m) => [m.id, m]))
  const head = preferred.filter((id) => byId.has(id))
  const rest = eligible
    .map((m) => m.id)
    .filter((id) => !head.includes(id))
    .sort((a, b) => a.localeCompare(b))
  return applyBenchOrder(uniqueIds([...head, ...rest]), bench, kind)
}

export function fallbackCandidateIds(kind: ModelKind): string[] {
  const preferred: string[] =
    kind === 'vision' ? [...PREFERRED_FREE_VISION_MODELS] : [...PREFERRED_FREE_TEXT_MODELS]
  return uniqueIds(preferred)
}

function parseCached(json: string): CatalogModel[] | null {
  try {
    const data = JSON.parse(json) as unknown
    if (!Array.isArray(data)) return null
    const models: CatalogModel[] = []
    for (const item of data) {
      if (!item || typeof item !== 'object') continue
      if ('promptPrice' in item) return null // Older caches lost raw pricing and modalities.
      const parsed = parseCatalogModel(item as RawModel)
      if (parsed) models.push(parsed)
    }
    return models.length ? models : null
  } catch {
    return null
  }
}

async function readCache(): Promise<{ models: CatalogModel[]; cachedAt: number } | null> {
  const json = await storage.getModelsCache()
  const at = Number(await storage.getModelsCacheAt())
  const models = json ? parseCached(json) : null
  if (!models || !Number.isFinite(at)) return null
  return { models, cachedAt: at }
}

async function fetchCatalog(): Promise<CatalogModel[]> {
  const res = await fetch(MODELS_URL, {
    headers: {
      'HTTP-Referer': 'https://github.com/RichardHan/ji-zhang',
      'X-Title': 'ji-zhang',
    },
  })
  if (!res.ok) {
    throw new Error(`無法取得 OpenRouter 模型清單（${res.status}）`)
  }
  const body = (await res.json()) as { data?: RawModel[] }
  const raw = Array.isArray(body.data) ? body.data : []
  const models: CatalogModel[] = []
  for (const item of raw) {
    const parsed = parseCatalogModel(item)
    if (parsed) models.push(parsed)
  }
  if (!models.length) throw new Error('OpenRouter 模型清單是空的。')
  await storage.setModelsCache(JSON.stringify(raw.map(({id, name, pricing, architecture, context_length}) => ({id, name, pricing, architecture, context_length}))), Date.now())
  return models
}

export async function listOpenRouterModels(options?: { force?: boolean }): Promise<CatalogModel[]> {
  const cached = await readCache()
  const fresh = cached && Date.now() - cached.cachedAt < CACHE_TTL_MS
  if (!options?.force && fresh && cached) return cached.models
  try {
    return await fetchCatalog()
  } catch (err) {
    if (cached?.models.length) return cached.models
    throw err instanceof Error ? err : new Error(String(err))
  }
}

export async function resolveModelCandidates(
  kind: ModelKind,
  mode: 'auto-free' | 'manual',
  manualId: string,
): Promise<{ ids: string[]; source: 'catalog' | 'fallback' | 'manual' }> {
  if (mode === 'manual') {
    const id = manualId.trim()
    if (!id) throw new Error(kind === 'vision' ? '請先在設定裡選擇視覺模型。' : '請先在設定裡選擇文字模型。')
    return { ids: [id], source: 'manual' }
  }
  let models: CatalogModel[]
  try {
    models = await listOpenRouterModels()
  } catch {
    return { ids: fallbackCandidateIds(kind), source: 'fallback' }
  }
  const ids = rankFreeCandidates(models, kind, await getBenchRanking())
  if (!ids.length) throw new Error(kind === 'vision' ? '目前清單沒有免費的圖片模型。' : '目前清單沒有免費的文字模型。')
  return { ids, source: 'catalog' }
}

export function findCatalogModel(models: CatalogModel[], id: string): CatalogModel | undefined {
  return models.find((m) => m.id === id)
}
