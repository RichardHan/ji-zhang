import { Preferences } from '@capacitor/preferences'
import type { AiProviderId, LocalModelId, ModelSelectionMode } from './types'
import type { SpeechDraft } from './speech'
import { decodeAutoSourceOrder, normalizeAutoSourceOrder, type AutoAiSource } from './ai/source-order'
import type { PendingBatch } from './types'
import { normalizeBudgetSettings, type BudgetSettings } from './budget'
import { normalizeLedger, type Ledger } from './ledger'
import type { NotificationLogEntry } from './notificationLog'

const KEYS = {
  openRouterKey: 'openrouter_api_key',
  model: 'openrouter_model',
  visionModel: 'openrouter_vision_model',
  aiProvider: 'ai_provider',
  autoSourceOrder: 'auto_ai_source_order',
  textModelMode: 'text_model_mode',
  visionModelMode: 'vision_model_mode',
  localModelId: 'local_model_id',
  wifiOnlyDownload: 'local_wifi_only',
  enableNanoFallback: 'enable_nano_fallback',
  paidFailureFallbackToFree: 'paid_failure_fallback_free',
  modelsCache: 'openrouter_models_cache',
  modelsCacheAt: 'openrouter_models_cache_at',
  benchCache: 'openrouter_bench_cache',
  spreadsheetId: 'spreadsheet_id',
  spreadsheetUrl: 'spreadsheet_url',
  email: 'google_email',
  name: 'google_name',
  imageUrl: 'google_image',
  pendingBatches: 'pending_transaction_batches',
  speechDraft: 'pending_speech_draft',
  notificationAiFallback: 'notification_ai_fallback',
  budgetSettings: 'monthly_budget_settings',
  budgetAlertsSent: 'monthly_budget_alerts_sent',
  notificationLog: 'notification_parse_log',
} as const

async function get(key: string): Promise<string> {
  const { value } = await Preferences.get({ key })
  return value ?? ''
}

async function set(key: string, value: string): Promise<void> {
  if (value) {
    await Preferences.set({ key, value })
  } else {
    await Preferences.remove({ key })
  }
}

function parseProvider(value: string): AiProviderId {
  if (value === 'nano' || value === 'local' || value === 'openrouter' || value === 'auto') return value
  return 'auto'
}

function parseMode(value: string): ModelSelectionMode {
  return value === 'manual' ? 'manual' : 'auto-free'
}

/** Only Gemma 4 E2B remains; a saved retired id (e.g. the removed Qwen 3.5 0.8B) falls back to it. */
function parseLocalModel(_value: string): LocalModelId {
  return 'gemma-4-e2b'
}

async function getSpeechDraft(): Promise<SpeechDraft | null> {
  const json = await get(KEYS.speechDraft)
  if (!json) return null
  const draft = JSON.parse(json) as Partial<SpeechDraft> | null
  if (typeof draft?.id !== 'string' || typeof draft.book !== 'string'
    || typeof draft.prompt !== 'string' || typeof draft.usedVoice !== 'boolean') {
    throw new Error('Invalid speech draft')
  }
  return { id: draft.id, book: draft.book, prompt: draft.prompt, usedVoice: draft.usedVoice }
}

export const storage = {
  getOpenRouterKey: () => get(KEYS.openRouterKey),
  setOpenRouterKey: (value: string) => set(KEYS.openRouterKey, value.trim()),
  getModel: () => get(KEYS.model),
  setModel: (value: string) => set(KEYS.model, value.trim()),
  getVisionModel: () => get(KEYS.visionModel),
  setVisionModel: (value: string) => set(KEYS.visionModel, value.trim()),
  getAiProvider: async (): Promise<AiProviderId> => parseProvider(await get(KEYS.aiProvider)),
  setAiProvider: (value: AiProviderId) => set(KEYS.aiProvider, value),
  getAutoSourceOrder: async () => decodeAutoSourceOrder(await get(KEYS.autoSourceOrder)),
  setAutoSourceOrder: (value: readonly AutoAiSource[]) =>
    set(KEYS.autoSourceOrder, JSON.stringify(normalizeAutoSourceOrder(value))),
  getTextModelMode: async (): Promise<ModelSelectionMode> => parseMode(await get(KEYS.textModelMode)),
  setTextModelMode: (value: ModelSelectionMode) => set(KEYS.textModelMode, value),
  getVisionModelMode: async (): Promise<ModelSelectionMode> => parseMode(await get(KEYS.visionModelMode)),
  setVisionModelMode: (value: ModelSelectionMode) => set(KEYS.visionModelMode, value),
  getLocalModelId: async (): Promise<LocalModelId> => parseLocalModel(await get(KEYS.localModelId)),
  setLocalModelId: (value: LocalModelId) => set(KEYS.localModelId, value),
  getWifiOnlyDownload: async (): Promise<boolean> => (await get(KEYS.wifiOnlyDownload)) !== '0',
  setWifiOnlyDownload: (value: boolean) => set(KEYS.wifiOnlyDownload, value ? '1' : '0'),
  getEnableNanoFallback: async (): Promise<boolean> => (await get(KEYS.enableNanoFallback)) !== '0',
  setEnableNanoFallback: (value: boolean) => set(KEYS.enableNanoFallback, value ? '1' : '0'),
  getPaidFailureFallbackToFree: async (): Promise<boolean> =>
    (await get(KEYS.paidFailureFallbackToFree)) !== '0',
  setPaidFailureFallbackToFree: (value: boolean) =>
    set(KEYS.paidFailureFallbackToFree, value ? '1' : '0'),
  getModelsCache: () => get(KEYS.modelsCache),
  getModelsCacheAt: () => get(KEYS.modelsCacheAt),
  setModelsCache: async (json: string, cachedAt: number) => {
    await set(KEYS.modelsCache, json)
    await set(KEYS.modelsCacheAt, String(cachedAt))
  },
  getBenchCache: () => get(KEYS.benchCache),
  setBenchCache: (json: string) => set(KEYS.benchCache, json),
  getSpreadsheetId: () => get(KEYS.spreadsheetId),
  setSpreadsheetId: (value: string) => set(KEYS.spreadsheetId, value.trim()),
  getSpreadsheetUrl: () => get(KEYS.spreadsheetUrl),
  setSpreadsheetUrl: (value: string) => set(KEYS.spreadsheetUrl, value.trim()),
  getEmail: () => get(KEYS.email),
  getName: () => get(KEYS.name),
  getImageUrl: () => get(KEYS.imageUrl),
  setProfile: async (email: string, name: string, imageUrl: string) => {
    await set(KEYS.email, email)
    await set(KEYS.name, name)
    await set(KEYS.imageUrl, imageUrl)
  },
  getPendingBatches: async (): Promise<PendingBatch[]> => {
    const json = await get(KEYS.pendingBatches)
    if (!json) return []
    const batches: unknown = JSON.parse(json)
    if (!Array.isArray(batches)) throw new Error('Invalid pending transaction queue')
    return batches as PendingBatch[]
  },
  setPendingBatches: (batches: PendingBatch[]) =>
    set(KEYS.pendingBatches, batches.length ? JSON.stringify(batches) : ''),
  getSpeechDraft,
  getNotificationAiFallback: async (): Promise<boolean> => (await get(KEYS.notificationAiFallback)) === '1',
  setNotificationAiFallback: (value: boolean) => set(KEYS.notificationAiFallback, value ? '1' : ''),
  getBudgetSettings: async (): Promise<BudgetSettings> => {
    const json = await get(KEYS.budgetSettings)
    if (!json) return normalizeBudgetSettings(null)
    try {
      return normalizeBudgetSettings(JSON.parse(json))
    } catch {
      return normalizeBudgetSettings(null)
    }
  },
  setBudgetSettings: (value: BudgetSettings) =>
    set(KEYS.budgetSettings, JSON.stringify(normalizeBudgetSettings(value))),
  getBudgetAlertsSent: async (): Promise<string[]> => {
    const json = await get(KEYS.budgetAlertsSent)
    if (!json) return []
    try {
      const ids: unknown = JSON.parse(json)
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  },
  setBudgetAlertsSent: (ids: string[]) => set(KEYS.budgetAlertsSent, ids.length ? JSON.stringify(ids) : ''),
  getNotificationLog: async (): Promise<NotificationLogEntry[]> => {
    try {
      const value = JSON.parse(await get(KEYS.notificationLog) || '[]')
      return Array.isArray(value)
        ? value.filter((e) => e && typeof e.at === 'number' && typeof e.text === 'string')
          .map((e) => ({ at: e.at, app: String(e.app ?? ''), text: e.text }))
        : []
    } catch {
      return []
    }
  },
  setNotificationLog: (entries: NotificationLogEntry[]) => set(KEYS.notificationLog, entries.length ? JSON.stringify(entries) : ''),
  /** The phone's own copy of one sheet's ledger (see ledger.ts); one key per sheet. */
  getLedger: async (book: string): Promise<Ledger> => {
    const json = await get('ledger_v1_' + book)
    return normalizeLedger(json ? JSON.parse(json) : null, book)
  },
  setLedger: (ledger: Ledger) => set('ledger_v1_' + ledger.book, JSON.stringify(ledger)),
  clearLedger: (book: string) => set('ledger_v1_' + book, ''),
  saveSpeechDraft: (draft: SpeechDraft) => set(KEYS.speechDraft, JSON.stringify(draft)),
  clearSpeechDraft: async (id: string) => {
    if ((await getSpeechDraft())?.id === id) await set(KEYS.speechDraft, '')
  },
  clearAuth: async () => {
    await Preferences.remove({ key: KEYS.email })
    await Preferences.remove({ key: KEYS.name })
    await Preferences.remove({ key: KEYS.imageUrl })
  },
  clearSpreadsheet: async () => {
    await Preferences.remove({ key: KEYS.spreadsheetId })
    await Preferences.remove({ key: KEYS.spreadsheetUrl })
  },
}
