// Installed by DevTools before a reload in the isolated emulator. Never bundled.
(() => {
  const book = 'fabricated-gallery-ledger-001'
  const email = 'gallery@example.invalid'
  const date = '2026-11-28'
  const receipt = '商家：範例茶舖\n2026/11/28\n合計 120'
  const created = date + 'T04:00:00Z'
  const rows = [
    [date, 120, '餐飲', '現金', '範例午餐', '支出', created, 'demo-lunch'],
    [date, 35, '交通', '行動支付', '範例車票', '支出', created, 'demo-train'],
    [date, 3200, '薪水', '轉帳', '範例收入', '收入', created, 'demo-income'],
  ]
  const fixed = Date.parse(created)
  const NativeDate = Date
  window.Date = new Proxy(NativeDate, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length ? args : [fixed], newTarget)
    },
    get(target, property, receiver) {
      return property === 'now' ? () => fixed : Reflect.get(target, property, receiver)
    },
  })

  const violations = []
  window.galleryFixture = { violations }
  const deny = (what) => {
    violations.push(what)
    throw new Error('Screenshot fixture blocked an unexpected call: ' + what)
  }

  const localFetch = window.fetch.bind(window)
  async function fixtureFetch(resource, init) {
    const req = new Request(resource, init)
    const url = new URL(req.url)
    if (url.origin === location.origin) return localFetch(resource, init)
    // The AI image resize reads the screenshot's own data: URL (no network).
    if (url.protocol === 'data:' && req.method === 'GET') return localFetch(resource, init)
    const path = decodeURIComponent(url.pathname)
    if (url.origin === 'https://sheets.googleapis.com' && req.method === 'GET') {
      const sheet = '/v4/spreadsheets/' + book
      if (path === sheet) return Response.json({ sheets: [{ properties: { title: '交易', sheetId: 1 } }] })
      if (path === sheet + '/values/交易!A1:L1') {
        return Response.json({ values: [['日期', '金額', '類別', '帳戶/付款方式', '備註', '類型', '建立時間', 'id', '來源', '時間', '發票號碼', '通知App']] })
      }
      if (path === sheet + '/values/交易!A2:L') return Response.json({ values: rows })
    }
    if (url.origin === 'https://sheets.googleapis.com' && path === '/v4/spreadsheets/' + book + ':batchUpdate'
      && req.method === 'POST') {
      const body = await req.json()
      const requests = body.requests
      if (requests?.length !== 2 || !requests[0]?.addNamedRange || !requests[1]?.appendCells) {
        return deny('unexpected ledger mutation')
      }
      return Response.json({ error: { message: '範例：未收到寫入結果' } }, { status: 503 })
    }
    // Reconnecting to a ledger this app made before (fresh install): the gallery account has none.
    if (url.origin === 'https://www.googleapis.com' && path === '/drive/v3/files' && req.method === 'GET') {
      return Response.json({ files: [] })
    }
    if (url.origin === 'https://openrouter.ai' && path === '/api/v1/models' && req.method === 'GET') {
      return Response.json({ data: [
        { id: 'fixture/free-text:free', name: '範例免費文字模型', pricing: { prompt: '0', completion: '0' },
          architecture: { input_modalities: ['text'] }, context_length: 32768 },
        { id: 'fixture/free-vision:free', name: '範例免費視覺模型', pricing: { prompt: '0', completion: '0' },
          architecture: { input_modalities: ['text', 'image'] }, context_length: 32768 },
        { id: 'fixture/paid-vision', name: '範例付費視覺模型', pricing: { prompt: '0.000001', completion: '0.000002' },
          architecture: { input_modalities: ['text', 'image'] }, context_length: 32768 },
      ] })
    }
    if (url.origin === 'https://openrouter.ai' && path === '/api/v1/chat/completions' && req.method === 'POST') {
      const { messages } = await req.json()
      const content = messages.at(-1).content
      // A shared screenshot (vision request): the fabricated tea-shop receipt fixture.
      if (Array.isArray(content) && content.some(part => part.type === 'image_url')) {
        return Response.json({ choices: [{ message: { content: JSON.stringify({ transactions: [
          { date: '2026-11-28', note: 'SAMPLE TEA SHOP', amount: 120, category: '餐飲', account: '行動支付' }] }) } }] })
      }
      const result = content.includes('午餐 180')
        ? JSON.stringify({ transactions: [{ date, note: '範例語音午餐', amount: 180, category: '餐飲' }] })
        : '範例觀察：這個月的主要支出是餐飲與交通。'
      return Response.json({ choices: [{ message: { content: result } }] })
    }
    // Hourly free-model bench ranking (app/src/ai/bench-ranking.ts). Fabricated, dated just before the fixed clock.
    if (url.origin === 'https://raw.githubusercontent.com'
      && path === '/RichardHan/ji-zhang/bench-results/openrouter/latest.json' && req.method === 'GET') {
      return Response.json({
        schema_version: 1, generated_at: '2026-11-28T03:23:00Z', generated_at_taipei: '2026-11-28 11:23',
        min_samples: 3, status: 'ok',
        recommended: { text: 'fixture/free-text:free', vision: null }, fallbacks: { text: [], vision: [] },
        models: [{ id: 'fixture/free-text:free', vision: false,
          text: { samples: 12, score: 0.9, eligible: true }, image: { samples: 0, score: 0, eligible: false } }],
      })
    }
    if (url.origin === 'https://api.openstreetmap.org' && path === '/api/0.6/map.json' && req.method === 'GET') {
      return Response.json({ elements: [
        { type: 'node', id: 1, lat: 23.5, lon: 120.5, tags: { amenity: 'restaurant', name: '範例麵店' } },
        { type: 'node', id: 2, lat: 23.5, lon: 120.5, tags: { amenity: 'parking', fee: 'yes', name: '範例停車場' } },
      ] })
    }
    return deny(req.method + ' ' + url.origin)
  }

  let signedIn = false
  const locations = new Map()
  const wrapped = new WeakSet()
  function install(cap) {
    window.fetch = fixtureFetch
    if (typeof cap?.nativePromise === 'function' && !wrapped.has(cap.nativePromise)) {
      const native = cap.nativePromise.bind(cap)
      cap.nativePromise = async (plugin, method, options) => {
        if (plugin === 'SocialLogin') {
          if (method === 'initialize' || method === 'refresh') return {}
          if (method === 'isLoggedIn') return { isLoggedIn: signedIn }
          if (method === 'login') {
            signedIn = true
            return { result: { responseType: 'online', accessToken: { token: 'fixture-token' },
              profile: { name: '範例使用者', email } } }
          }
          if (method === 'getAuthorizationCode') return { accessToken: 'fixture-token' }
          if (method === 'logout') { signedIn = false; return {} }
        }
        if (plugin === 'Preferences') return native(plugin, method, options)
        // Capacitor App plugin: delivers the jizhang://add/... quick-entry deep links.
        if (plugin === 'App') return native(plugin, method, options)
        // Payment-notification capture (#11): the real listener service and its on-device queue.
        // The harness posts a fabricated notification from the shell package.
        if (plugin === 'NotificationCapture') return native(plugin, method, options)
        // Budget reminders: the page only reads the status. No budget is saved in the gallery, so a
        // notification attempt (or a permission prompt) would be a bug and is denied below.
        if (plugin === 'BudgetAlert' && method === 'getStatus') return { enabled: true, canAsk: false }
        // Original receipt photos: app-private files on the emulator only (fixture photos carry no original).
        if (plugin === 'ReceiptPhoto' && ['listReceipts', 'pruneReceipts', 'keepReceipt', 'discardReceipt', 'deleteReceipt'].includes(method)) {
          return native(plugin, method, options)
        }
        // The emulator is x86_64: report on-device AI as unavailable so every run is deterministic
        // and the native LiteRT-LM / AICore code is never started.
        if (plugin === 'LocalAi' && method === 'getStatus') {
          return {
            available: false, downloading: false, downloadProgress: 0, reason: '範例：模擬器不提供本機模型。',
            backend: '', modelId: options?.modelId ?? 'gemma-4-e2b', modelName: '範例本機模型', modelPath: '',
            downloadedBytes: 0, totalBytes: 2588147712, freeStorageBytes: 0,
            nanoStatus: 'unavailable', nanoModelName: '',
          }
        }
        if (plugin === 'BookkeepingSpeech' && method === 'recognize') return { text: '午餐 180' }
        if (plugin === 'ReceiptPhoto' && method === 'select' && !options.invoice) {
          const canvas = document.createElement('canvas')
          canvas.width = 460
          canvas.height = 230
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = '#fffbf1'
          ctx.fillRect(0, 0, 460, 230)
          ctx.fillStyle = '#182c20'
          ctx.font = '26px sans-serif'
          for (const [i, line] of ['範例茶舖', date, '合計 TWD 120', 'SCREENSHOT FIXTURE'].entries()) {
            ctx.fillText(line, 26, 42 + i * 49)
          }
          return { text: receipt, preview: canvas.toDataURL() }
        }
        if (plugin === 'VideoReceipt' && method === 'select') return { frames: [receipt, receipt] }
        if (plugin === 'StayLocation') {
          if (method === 'stop') return {}
          if (method === 'start') {
            const point = (time, offset = 0, speed = 0) => ({
              time: fixed + time, lat: 23.5, lon: 120.5 + offset / 100000,
              accuracy: 5, speed, session: options.session,
            })
            setTimeout(() => {
              const position = locations.get('position')
              if (!position) return deny('missing location listener')
              position(point(-80000, -145))
              position(point(-70000, -65, 8))
              for (let i = 1; i <= 5; i++) position(point(-70000 + i * 10000, -65 + 13 * i, 1.3))
              for (let i = 0; i < 22; i++) position(point(i * 60000))
            }, 0)
            return {}
          }
        }
        return deny(plugin + '.' + method)
      }
      wrapped.add(cap.nativePromise)
    }
    if (typeof cap?.nativeCallback === 'function' && !wrapped.has(cap.nativeCallback)) {
      const native = cap.nativeCallback.bind(cap)
      cap.nativeCallback = (plugin, method, options, callback) => {
        if (plugin !== 'StayLocation') return native(plugin, method, options, callback)
        const event = options.eventName
        if (method === 'addListener') {
          locations.set(event, callback)
          return 'gallery-' + event
        }
        if (method === 'removeListener') {
          locations.delete(event)
          return
        }
        return deny(plugin + '.' + method)
      }
      wrapped.add(cap.nativeCallback)
    }
  }

  // Capacitor installs its native bridge before the module entry point. Support
  // either ordering relative to the DevTools document-start script.
  let cap = window.Capacitor
  Object.defineProperty(window, 'Capacitor', {
    configurable: true,
    get: () => cap,
    set: (value) => { cap = value; install(value) },
  })
  install(cap)
})()
