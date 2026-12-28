import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

let server, app, storage
let loginWait
let loginResult = true
let refreshResult = null
let isLoggedInCalls = 0
let refreshCalls = 0
let listDelay = 0
let driveFiles = []
let driveQueries = []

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
    isLoggedInCalls++
    if (loginWait) await loginWait.promise
    return loginResult
  }
  // SocialLogin.refresh(): resolves when the session is valid or silently renewed, rejects otherwise.
  globalThis.reviewTestRefresh = async () => {
    refreshCalls++
    if (loginWait) await loginWait.promise
    if (!(refreshResult ?? loginResult)) throw new Error('No authorized account for silent sign-in')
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
          refresh: async () => globalThis.reviewTestRefresh(),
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
  delete globalThis.reviewTestRefresh
})

beforeEach(async (t) => {
  loginWait = null
  loginResult = true
  refreshResult = null
  isLoggedInCalls = 0
  refreshCalls = 0
  listDelay = 0
  driveFiles = []
  driveQueries = []
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (listDelay && url.pathname.includes('/values/')) {
      await new Promise((resolve) => setTimeout(resolve, listDelay))
    }
    if (url.pathname === '/drive/v3/files') {
      driveQueries.push(url.searchParams.get('q'))
      return Response.json({ files: driveFiles })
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

test('a cached account is restored silently even when the stored ID token has expired', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  await storage.setSpreadsheetId('book-1')
  loginResult = false // isLoggedIn() would report (and log out) the expired session
  refreshResult = true // Credential Manager auto-select renews it
  await app.hydrate()
  assert.equal(app.state.signedIn, true)
  assert.equal(app.state.spreadsheetId, 'book-1')
  assert.equal(refreshCalls > 0, true)
  assert.equal(isLoggedInCalls, 0, 'isLoggedIn() logs out an expired session, so hydrate must not ask it')
})

test('a failed silent restore shows sign-in but keeps the sheet and does not log out', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  await storage.setSpreadsheetId('book-1')
  refreshResult = false
  await app.hydrate()
  assert.equal(app.state.signedIn, false)
  assert.equal(app.state.spreadsheetId, 'book-1')
  assert.equal(await storage.getSpreadsheetId(), 'book-1')
  assert.equal(isLoggedInCalls, 0)
})

test('without a cached account hydrate still asks the plugin for an existing session', async () => {
  loginResult = false
  await app.hydrate()
  assert.equal(app.state.signedIn, false)
  assert.equal(isLoggedInCalls, 1)
  assert.equal(refreshCalls, 0)
})

test('a reinstall with no saved sheet reconnects to the ledger this app created before', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  driveFiles = [{ id: 'previous-book-id-1234567890', name: 'ji-zhang 記帳' }]
  await app.hydrate()
  assert.equal(app.state.signedIn, true)
  assert.equal(app.state.spreadsheetId, 'previous-book-id-1234567890')
  assert.equal(await storage.getSpreadsheetId(), 'previous-book-id-1234567890')
  assert.match(driveQueries[0], /name = 'ji-zhang 記帳'/)
  assert.match(driveQueries[0], /trashed = false/)
})

test('signing in on a fresh install also reconnects to the previous ledger', async () => {
  driveFiles = [{ id: 'previous-book-id-1234567890' }]
  loginResult = false // no Google session on a fresh install
  await app.hydrate()
  assert.equal(app.state.signedIn, false)
  assert.equal(app.state.spreadsheetId, '')
  loginResult = true
  await app.signIn()
  assert.equal(app.state.signedIn, true)
  assert.equal(app.state.spreadsheetId, 'previous-book-id-1234567890')
})

test('with no previous ledger the setup screen still asks for a sheet', async () => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  await app.hydrate()
  assert.equal(app.state.signedIn, true)
  assert.equal(app.state.spreadsheetId, '')
})

test('starting without a network keeps the cached account signed in', async (t) => {
  await storage.setProfile('alice@example.test', 'Alice', '')
  await storage.setSpreadsheetId('book-1')
  refreshResult = false
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  await app.hydrate()
  assert.equal(app.state.signedIn, true)
  assert.equal(app.state.spreadsheetId, 'book-1')
  assert.match(app.state.error, /網路/)
})
