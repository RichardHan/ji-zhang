import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

let server, app, storage
let loginWait
let loginResult = true
let listDelay = 0

function deferred() {
  let resolve
  const promise = new Promise((next) => { resolve = next })
  return { promise, resolve }
}

before(async () => {
  const local = new Map()
  globalThis.window = { localStorage: {
    getItem: (key) => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, String(value)),
    removeItem: (key) => local.delete(key),
  } }
  globalThis.reviewTestProfile = () => ({ email: 'alice@example.test', name: 'Fixture', imageUrl: '' })
  globalThis.reviewTestIsLoggedIn = async () => {
    if (loginWait) await loginWait.promise
    return loginResult
  }
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    define: { 'import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID': JSON.stringify('fixture') },
    ssr: { noExternal: ['@capgo/capacitor-social-login'] },
    plugins: [{
      name: 'hydrate-test-google-login',
      enforce: 'pre',
      resolveId(id) {
        if (id === '@capgo/capacitor-social-login') return '\0hydrate-test-google-login'
      },
      load(id) {
        if (id === '\0hydrate-test-google-login') return `export const SocialLogin = {
          initialize: async () => {},
          isLoggedIn: async () => ({ isLoggedIn: await globalThis.reviewTestIsLoggedIn() }),
          login: async () => ({ result: {
            responseType: 'online', profile: globalThis.reviewTestProfile(), accessToken: { token: 'fixture-token' },
          } }),
          logout: async () => {},
          refresh: async () => {},
          getAuthorizationCode: async () => ({ accessToken: 'fixture-token' }),
        }`
      },
    }],
  })
  const store = await server.ssrLoadModule('/src/composables/useApp.ts')
  app = store.useApp()
  ;({ storage } = await server.ssrLoadModule('/src/storage.ts'))
})

after(async () => {
  await server?.close()
  delete globalThis.window
  delete globalThis.reviewTestProfile
  delete globalThis.reviewTestIsLoggedIn
})

beforeEach(async (t) => {
  loginWait = null
  loginResult = true
  listDelay = 0
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (listDelay && url.pathname.includes('/values/')) {
      await new Promise((resolve) => setTimeout(resolve, listDelay))
    }
    if (url.pathname.includes('/values/')) return Response.json({ values: [] })
    if (url.searchParams.get('fields') === 'namedRanges(namedRangeId)') return Response.json({ namedRanges: [] })
    return Response.json({ sheets: [{ properties: { title: '交易', sheetId: 0 } }] })
  })
  await storage.setOpenRouterKey('')
  await storage.setModel('')
  await storage.setVisionModel('')
  await storage.setPendingBatches([])
  await storage.clearSpreadsheet()
  await storage.clearAuth()
  app.state.ready = false
  app.state.signedIn = false
  app.state.profile = null
  app.state.spreadsheetId = ''
  app.state.spreadsheetUrl = ''
  app.state.transactions = []
  app.state.error = ''
})

const getters = [
  'getOpenRouterKey', 'getAiProvider', 'getAutoSourceOrder', 'getTextModelMode', 'getVisionModelMode',
  'getModel', 'getVisionModel', 'getLocalModelId', 'getWifiOnlyDownload',
  'getEnableNanoFallback', 'getPaidFailureFallbackToFree', 'getSpreadsheetId',
  'getSpreadsheetUrl', 'getEmail', 'getName', 'getImageUrl', 'getPendingBatches',
]

function delayGetters(ms) {
  const starts = []
  const ends = []
  for (const name of getters) {
    const original = storage[name].bind(storage)
    storage[name] = async (...args) => {
      const start = performance.now()
      starts.push(start)
      await new Promise((resolve) => setTimeout(resolve, ms))
      const result = await original(...args)
      ends.push(performance.now())
      return result
    }
  }
  return {
    starts,
    ends,
    overlapMs() {
      return Math.max(...ends) - Math.min(...starts)
    },
    restore() {
      // ssr-loaded object; next test re-wraps, but restore to originals between tests
    },
  }
}

async function untilReady(timeout = 2000) {
  const deadline = performance.now() + timeout
  while (!app.state.ready) {
    if (performance.now() > deadline) throw new Error('Timed out waiting for state.ready')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

test('storage reads run together and first paint does not wait for the Google session check', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  await storage.setSpreadsheetId('book-1')
  loginWait = deferred()
  const delay = delayGetters(40)
  const started = performance.now()
  const hydration = app.hydrate()
  await untilReady()
  const readyAt = performance.now()
  assert.equal(app.state.ready, true)
  assert.equal(app.state.signedIn, true, 'cached email should be an optimistic signed-in hint')
  assert.equal(app.state.profile.email, 'alice@example.test')
  assert.ok(readyAt - started < 250, `ready took ${readyAt - started}ms; expected about one storage round-trip`)
  assert.ok(delay.overlapMs() < 250, `storage getters spanned ${delay.overlapMs()}ms; expected parallel ~40ms, not 16×40ms`)
  assert.equal(delay.starts.length, 17)
  const sessionReleased = performance.now()
  assert.ok(sessionReleased >= readyAt)
  loginWait.resolve()
  await hydration
  assert.equal(app.state.signedIn, true)
  console.log(JSON.stringify({
    readyMs: Math.round(readyAt - started),
    storageSpanMs: Math.round(delay.overlapMs()),
    sequentialEstimateMs: 17 * 40,
  }))
})

test('hydrate confirms an expired Google session after first paint without flashing signed-out as signed-in forever', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
    loginResult = false
  loginWait = deferred()
  const hydration = app.hydrate()
  await untilReady()
  assert.equal(app.state.signedIn, true)
  loginWait.resolve()
  await hydration
  assert.equal(app.state.signedIn, false)
})

test('first paint is not blocked by a slow Sheets refresh', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  await storage.setSpreadsheetId('book-1')
  listDelay = 400
  const started = performance.now()
  const hydration = app.hydrate()
  await untilReady()
  const readyAt = performance.now()
  assert.ok(readyAt - started < 200, `ready took ${readyAt - started}ms while Sheets was delayed ${listDelay}ms`)
  await hydration
  assert.equal(app.state.signedIn, true)
})
