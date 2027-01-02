import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const destination = 'screenshot-gallery'
const apkHash = process.env.APK_SHA256
const revision = process.env.GITHUB_SHA
const { APK_KIND: apkKind, CAPTURE_MODE: mode } = process.env
assert.ok(['normal', 'emulator', 'pr-validation', 'gallery-only'].includes(apkKind))
assert.ok(['all', 'login', 'signed-in'].includes(mode))
assert.match(apkHash, /^[a-f0-9]{64}$/)
assert.match(revision, /^[a-f0-9]{40}$/)
console.log('Android screenshot checkout ' + revision + ' · ' + apkKind + ' APK SHA-256 ' + apkHash)

const adb = (...args) => execFileSync('adb', args, { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })
const endpoint = 'http://127.0.0.1:' + process.argv[2]
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))
async function until(description, check) {
  const deadline = performance.now() + 20_000
  do {
    const result = await check()
    if (result) return result
    await delay(250)
  } while (performance.now() < deadline)
  throw new Error('Timed out waiting for ' + description)
}

const target = await until('the app Android WebView', async () => {
  try {
    const response = await fetch(endpoint + '/json/list', { signal: AbortSignal.timeout(1000) })
    return (await response.json()).find(page => page.type === 'page' && page.url.startsWith('https://localhost/'))
  } catch {
    return null
  }
})
const socket = new WebSocket(target.webSocketDebuggerUrl)
const pending = new Map()
let id = 0
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data)
  pending.get(message.id)?.(message)
})
await until('DevTools connection', () => socket.readyState === WebSocket.OPEN)

function cdp(method, params = {}, timeout = 20_000) {
  return new Promise((resolve, reject) => {
    const request = ++id
    const timer = setTimeout(() => {
      pending.delete(request)
      reject(new Error('DevTools command timed out: ' + method))
    }, timeout)
    pending.set(request, ({ error, result }) => {
      clearTimeout(timer)
      pending.delete(request)
      if (error) reject(new Error(method + ': ' + error.message))
      else resolve(result)
    })
    socket.send(JSON.stringify({ id: request, method, params }))
  })
}

async function evaluate(fn, ...args) {
  const result = await cdp('Runtime.evaluate', {
    expression: '(' + fn + ')(...' + JSON.stringify(args) + ')',
    returnByValue: true, awaitPromise: true, userGesture: true,
  })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}

const headings = {
  '/setup': '拾帳', '/': '記一筆', '/add': '手動記帳', '/review': '待確認入帳',
  '/list': '明細', '/summary': '月報', '/settings': '設定', '/invoice': '匯入電子發票／收據',
  '/mail': '匯入 Gmail 郵件', '/video': '影片記帳', '/location': '停留記帳建議',
  '/share': '分享進來的內容',
  '/notifications': '推播通知記帳',
  '/budgets': '每月預算',
}

function snapshot() {
  return evaluate(() => {
    const loading = Boolean(document.querySelector('.loading-dots'))
    const body = document.body.innerText
    const compact = body.replace(/\s+/g, ' ').trim()
    return {
      hash: location.hash,
      h1: document.querySelector('h1')?.textContent.trim() ?? '',
      loading,
      placeholder: loading || compact === '載入中' || compact.startsWith('載入中.') || compact.startsWith('載入中…') || compact.startsWith('載入中 '),
      text: body,
      preview: body.slice(0, 300),
    }
  })
}

function pageRendered(seen, route, text) {
  return !seen.placeholder && seen.hash === '#' + route
    && seen.h1 === headings[route] && seen.text.includes(text)
}

async function screen(route, text) {
  try {
    await until(route + ' · ' + text + ' and the loading placeholder is gone', async () =>
      pageRendered(await snapshot(), route, text))
  } catch (error) {
    const seen = await snapshot().catch(() => 'unavailable')
    console.error('Expected ' + route + ' · ' + headings[route] + ' · ' + text + ' (no 載入中); saw ' + JSON.stringify({ hash: seen.hash, h1: seen.h1, loading: seen.loading, placeholder: seen.placeholder, preview: seen.preview }))
    throw error
  }
}

async function go(route, text = headings[route]) {
  await evaluate(route => { location.hash = route }, route)
  await screen(route, text)
  await evaluate(() => window.scrollTo(0, 0))
}

async function selectButton(text) {
  return until('enabled button ' + text, () => evaluate(text => {
    const button = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text)
    if (!button || button.disabled || !button.getClientRects().length) return false
    button.scrollIntoView({ block: 'center' })
    return true
  }, text))
}

async function click(text) {
  await selectButton(text)
  await evaluate(text => [...document.querySelectorAll('button')]
    .find(node => node.textContent.trim() === text).click(), text)
}

async function fill(selector, value, event = 'input') {
  await until('editable ' + selector, () => evaluate((selector, value, event) => {
    const field = document.querySelector(selector)
    if (!field || field.disabled) return false
    field.value = value
    field.dispatchEvent(new Event(event, { bubbles: true }))
    return field.value === value
  }, selector, value, event))
}

const loginManifest = destination + '/login.json'
const captures = mode === 'signed-in' ? [JSON.parse(await readFile(loginManifest, 'utf8'))] : []
const images = new Set(captures.map(capture => capture.sha256))
await mkdir(destination, { recursive: true })

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function framebufferContentRatio(image) {
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(image.toString('ascii', 12, 16), 'IHDR')
  const width = image.readUInt32BE(16)
  const height = image.readUInt32BE(20)
  const bitDepth = image[24], colorType = image[25]
  assert.equal(bitDepth, 8)
  assert.ok(colorType === 2 || colorType === 6, 'Unexpected screenshot colour type')
  const bpp = colorType === 6 ? 4 : 3
  const blocks = []
  for (let offset = 8; offset + 12 <= image.length;) {
    const size = image.readUInt32BE(offset)
    assert.ok(offset + size + 12 <= image.length, 'Truncated screenshot')
    if (image.toString('ascii', offset + 4, offset + 8) === 'IDAT') blocks.push(image.subarray(offset + 8, offset + 8 + size))
    offset += size + 12
  }
  const data = inflateSync(Buffer.concat(blocks))
  const stride = width * bpp
  assert.equal(data.length, height * (stride + 1))
  const pixels = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)]
    const row = data.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    const dest = pixels.subarray(y * stride, (y + 1) * stride)
    const prev = y ? pixels.subarray((y - 1) * stride, y * stride) : null
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? dest[i - bpp] : 0
      const b = prev ? prev[i] : 0
      const c = prev && i >= bpp ? prev[i - bpp] : 0
      const x = row[i]
      const val = filter === 0 ? x
        : filter === 1 ? x + a
        : filter === 2 ? x + b
        : filter === 3 ? x + ((a + b) >> 1)
        : filter === 4 ? x + paeth(a, b, c)
        : null
      if (val == null) throw new Error('Unknown PNG filter ' + filter)
      dest[i] = val & 255
    }
  }
  // Ignore the status and navigation bars; a loading placeholder is almost
  // only background in the remaining content area (01-login was ~0.07%).
  const y0 = Math.round(height * 0.08), y1 = height - Math.round(height * 0.12)
  const counts = new Map()
  let total = 0
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * bpp
      const key = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]
      counts.set(key, (counts.get(key) ?? 0) + 1)
      total++
    }
  }
  let mode = 0, modeCount = 0
  for (const [key, count] of counts) if (count > modeCount) { mode = key; modeCount = count }
  const mr = mode >> 16, mg = (mode >> 8) & 255, mb = mode & 255
  let different = 0
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * bpp
      if (Math.abs(pixels[i] - mr) > 25 || Math.abs(pixels[i + 1] - mg) > 25 || Math.abs(pixels[i + 2] - mb) > 25) different++
    }
  }
  return { width, height, ratio: different / total }
}

function accessibilityText() {
  const path = '/sdcard/ji-zhang-screen.xml'
  adb('shell', 'uiautomator', 'dump', path)
  const xml = adb('shell', 'cat', path).toString()
  return [...xml.matchAll(/ text="([^"]*)"/g)].map(match => match[1]).join('\n')
}

async function png(slug, title, route, expectedText = '', { nativeDialog = false } = {}) {
  const frame = await until('a composed framebuffer for ' + slug, async () => {
    // window.confirm() blocks the WebView JS thread, so DevTools evaluate would hang
    // for the duration of a native dialog.
    if (!nativeDialog) {
      const seen = await snapshot()
      if (expectedText) {
        if (!pageRendered(seen, route, expectedText)) return null
      } else if (seen.placeholder) {
        return null
      }
    }
    const image = adb('exec-out', 'screencap', '-p')
    const sha256 = createHash('sha256').update(image).digest('hex')
    if (images.has(sha256)) return null
    const { ratio } = framebufferContentRatio(image)
    // Loading placeholder (~0.0007) vs the emptiest real screen (~0.028).
    if (ratio < 0.005) return null
    if (expectedText) {
      try {
        const text = accessibilityText()
        if (text.includes('載入中') && !text.includes(expectedText)) return null
      } catch {
        // WebView text is not always in the accessibility tree; DOM + density still apply.
      }
    }
    return { image, sha256 }
  })
  const { image, sha256 } = frame
  const { width, height, ratio } = framebufferContentRatio(image)
  assert.ok(width >= 360 && height > width, 'Expected portrait Android framebuffer')
  assert.ok(ratio >= 0.005, slug + ' still looks like the 載入中 placeholder (content ratio ' + ratio.toFixed(4) + ')')
  if (!nativeDialog) {
    const seen = await snapshot()
    if (expectedText) {
      assert.ok(pageRendered(seen, route, expectedText),
        slug + ' was captured without its marker or while 載入中 was still showing: ' + JSON.stringify(seen))
    } else {
      assert.ok(!seen.placeholder, slug + ' was captured while 載入中 was still showing')
    }
  }
  images.add(sha256)
  const file = slug + '.png'
  await writeFile(destination + '/' + file, image)
  captures.push({ file, title, route, width, height, sha256, apkKind, apkHash })
  console.log('Captured ' + file + ' (' + width + '×' + height + ')')
}

async function shot(slug, title, route, sentinel = headings[route], anchor = 'h1') {
  await screen(route, sentinel)
  await evaluate(async anchor => {
    const element = document.querySelector(anchor)
    if (!element) throw new Error('Missing capture anchor: ' + anchor)
    element.scrollIntoView({ block: 'center' })
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const box = element.getBoundingClientRect()
    if (box.top < 0 || box.bottom > innerHeight) throw new Error('Capture anchor is outside the viewport')
  }, anchor)
  // WebView DOM readiness can precede composition in the Android framebuffer.
  await delay(250)
  await png(slug, title, route, sentinel)
}

// The page is blocked while window.confirm() is open, so a quick evaluate that answers
// means no dialog is showing. Returns the click state, or 'blocked' when the page is busy.
async function confirmClickState() {
  try {
    const result = await cdp('Runtime.evaluate', { expression: 'window.__galleryConfirmClick ?? "none"', returnByValue: true }, 1500)
    return result.result.value
  } catch {
    return 'blocked'
  }
}

function dialogShows(path, message) {
  try {
    adb('shell', 'uiautomator', 'dump', path)
    const xml = adb('shell', 'cat', path).toString()
    return [...xml.matchAll(/<node\b[^>]+>/g)].some(([node]) =>
      node.includes('class="android.widget.TextView"')
      && node.includes('package="com.richardhan.jizhang"')
      && node.match(/ text="([^"]*)"/)?.[1].includes(message))
  } catch {
    return false
  }
}

// Seen on CI: "Application Not Responding: com.android.launcher3" took focus over the app's
// confirm dialog. Press that system dialog's Wait button; never touch the app's own dialogs.
function dismissForeignAnr(path) {
  try {
    const focus = adb('shell', 'dumpsys', 'window').toString().match(/mCurrentFocus=Window\{[^}]*\}/)?.[0] ?? ''
    if (!focus.includes('Application Not Responding') || focus.includes('com.richardhan.jizhang')) return false
    adb('shell', 'uiautomator', 'dump', path)
    const xml = adb('shell', 'cat', path).toString()
    const wait = [...xml.matchAll(/<node\b[^>]+>/g)].map(([node]) => node)
      .find(node => /resource-id="android:id\/aerr_wait"/.test(node))
    const bounds = wait?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
    if (!bounds) return false
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number)
    adb('shell', 'input', 'tap', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2)))
    console.log('Dismissed a background system ANR dialog: ' + focus)
    return true
  } catch {
    return false
  }
}

async function confirmShot(button, message, slug, title, route) {
  await screen(route, headings[route])
  // window.confirm() blocks the WebView until the dialog is dismissed, so the click runs
  // from a timer and Runtime.evaluate returns first. The enabled check happens in that same
  // timer: a background refresh can disable the button between a separate check and the
  // click, and a click on a disabled button silently opens nothing (the old 20 s timeout).
  const press = () => evaluate(button => {
    window.__galleryConfirmClick = 'scheduled'
    setTimeout(() => {
      const target = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === button)
      if (!target || target.disabled || !target.getClientRects().length) {
        window.__galleryConfirmClick = target ? 'disabled' : 'missing'
        return
      }
      window.__galleryConfirmClick = 'clicked'
      target.click()
    }, 0)
  }, button)
  // Capacitor presents window.confirm in an Android AlertDialog. Inspect the
  // native accessibility tree before reading the framebuffer.
  const path = '/sdcard/ji-zhang-dialog.xml'
  let presses = 0
  let lastState = ''
  let dialogOpen = false
  try {
    const deadline = performance.now() + 30_000
    let nextPress = 0
    while (performance.now() < deadline) {
      // 'blocked' means confirm() is open (the page cannot answer): never press again then.
      if (performance.now() >= nextPress && presses < 4 && lastState !== 'blocked') {
        await selectButton(button)
        await press()
        presses++
        nextPress = performance.now() + 4_000
      }
      await delay(250)
      dismissForeignAnr(path)
      if (dialogShows(path, message)) {
        dialogOpen = true
        break
      }
      lastState = await confirmClickState()
      // Page answers and no dialog: the click did not open one (button was disabled or the
      // click was lost). Press again right away instead of waiting.
      if (lastState === 'disabled' || lastState === 'missing') nextPress = 0
    }
    if (!dialogOpen) {
      let focus = ''
      try { focus = adb('shell', 'dumpsys', 'window').toString().split('\n').filter(line => /mCurrentFocus|mFocusedApp/.test(line)).join(' | ') } catch {}
      throw new Error('Timed out waiting for native confirmation: ' + message + ' (presses ' + presses + ', last click state ' + lastState + ', ' + focus.trim() + ')')
    }
    await png(slug, title, route, '', { nativeDialog: true })
  } finally {
    // Only dismiss a dialog we saw; BACK with no dialog would leave the settings page.
    if (dialogOpen || (await confirmClickState()) === 'blocked') adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
  }
}

try {
  await cdp('Page.enable')
  if (mode !== 'signed-in') await shot('01-login', '登入與初始設定', '/setup', '使用 Google 登入')
  if (mode === 'login') {
    await screen('/setup', '尚未設定 Google 登入')
    await writeFile(loginManifest, JSON.stringify(captures[0]))
    socket.close()
    process.exit(0)
  }
  assert.ok(await evaluate(() => ![...document.querySelectorAll('button')]
    .find(node => node.textContent.trim() === '使用 Google 登入').disabled),
  'The normal APK has no Google Web client ID. Captured the unconfigured login screen; signed-in capture needs a configured build.')
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: await readFile(new URL('./fixture.js', import.meta.url), 'utf8'),
  })
  await cdp('Page.reload', { ignoreCache: true })
  await until('isolated fixture installation', () => evaluate(() => Boolean(window.galleryFixture)).catch(() => false))
  await screen('/setup', '使用 Google 登入')
  await click('使用 Google 登入')
  await shot('02-choose-sheet', '已登入，選擇試算表', '/setup', '範例使用者')
  await fill('input[placeholder^="https://docs.google.com"]', 'fabricated-gallery-ledger-001')
  await click('使用這張表')
  await shot('03-home-without-key', '記一筆，尚未設定 AI', '/', 'AI 還沒設定好')

  await go('/settings')
  await shot('04-settings', '帳號、試算表及 AI 設定', '/settings', '範例使用者')
  await confirmShot('解除連結', '解除目前的試算表', '05-disconnect-dialog', '解除連結確認', '/settings')
  await confirmShot('新建一張表', '新建一張', '06-create-sheet-dialog', '建立試算表確認', '/settings')
  await fill('input[type=password]', 'fixture-token')
  await click('儲存 AI 設定')
  await shot('07-settings-saved', 'AI 設定已儲存', '/settings', '已儲存。', 'input[type=password]')
  await shot('07a-settings-source-order', '自動模式來源順序', '/settings', '自動模式優先順序', '[aria-label="自動模式來源順序"]')
  await evaluate(() => {
    const label = [...document.querySelectorAll('label')].find(node => node.textContent.includes('測試資料'))
    const select = label?.querySelector('select')
    if (!select) throw new Error('Missing model comparison sample-mode select')
    select.value = 'voice'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await shot('07b-settings-voice-compare', '模型比較，語音逐字稿', '/settings', '比較用逐字稿', 'textarea[placeholder="說一段話，或貼上逐字稿"]')

  await go('/review')
  await shot('08-review-empty', '待確認清單，無記錄', '/review', '沒有待確認的記錄。')
  await go('/add')
  await shot('09-manual-expense', '手動記帳，支出', '/add', '檢查這筆記錄')
  await click('收入')
  await shot('10-manual-income', '手動記帳，收入', '/add', '金額（TWD）')
  await fill('input[type=number]', '500')
  await fill('input[id$="-note"]', '範例手動收入')
  await click('檢查這筆記錄')
  await shot('11-review-manual', '待確認清單，手動交易', '/review', '範例手動收入')
  await click('修改')
  await shot('12-review-edit', '修改待確認交易', '/review', '套用修改', 'input[type=number]')
  await click('取消')
  // Closing the form keeps this card on screen: its 確認入帳 button stays in view.
  await until('confirm button of the edited card in view', () => evaluate(() => {
    const button = document.querySelector('[data-confirm]')
    if (!button) return false
    const box = button.getBoundingClientRect()
    return box.top >= 0 && box.bottom <= innerHeight
  }))
  await click('略過')
  await screen('/review', '沒有待確認的記錄。')

  await go('/')
  await shot('13-home-with-key', '記一筆，AI 已設定', '/', '改用手動記一筆')
  await click('語音')
  await until('mock speech transcript', () => evaluate(() => document.querySelector('#ai-transaction-input')?.value === '午餐 180'))
  await shot('14-home-dictation', '語音輸入完成', '/', '已轉成文字', '#ai-transaction-input')
  await click('解析並預覽')
  await shot('15-review-ai', '待確認清單，語音解析', '/review', '範例語音午餐')
  await click('略過')

  await go('/list', '範例午餐')
  await shot('16-list', '明細，有交易', '/list', '範例午餐')
  await click('修改')
  await shot('17-list-edit', '修改已入帳交易', '/list', '修改記錄', '.page h3')
  await click('取消')
  await confirmShot('刪除', '確定刪除', '18-delete-dialog', '刪除交易確認', '/list')
  await fill('input[placeholder="備註、類別、金額…"]', '查無範例')
  await shot('19-list-filter-empty', '明細，搜尋無結果', '/list', '沒有符合的記錄。')

  await go('/summary', '支出分類')
  await shot('20-summary', '月報，有收支和分類', '/summary', '餐飲', '.stat-grid')
  await click('請 AI 寫一段觀察')
  await shot('21-summary-ai', '月報，AI 觀察', '/summary', '這個月的主要支出', '.page .card:last-child strong')
  await click('上月')
  await shot('22-summary-empty', '月報，沒有支出', '/summary', '這個月還沒有支出。', '.page h3')

  await go('/budgets')
  await shot('22a-budgets', '每月預算，尚未設定', '/budgets', '還沒有設定預算。')

  await go('/invoice')
  await shot('23-invoice-input', '電子發票與收據匯入', '/invoice')
  await fill('#invoice-text', '商家：範例茶舖\n2026/11/28\n合計 120')
  await click('讀取文字')
  await shot('24-invoice-candidate', '收據交易候選', '/invoice', '發票號碼（一般收據可留白）', '#invoice-number')

  await go('/mail')
  await shot('25-mail-input', '郵件匯入', '/mail')
  await fill('#mail-text', '信用卡月結帳單\n帳單期間：2026/10/01 至 2026/10/31\n本期應繳金額：NT$ 1,250\n繳款截止日：2026/11/20')
  await click('讀取郵件')
  await shot('26-mail-bill', '郵件，帳單摘要', '/mail', '帳單摘要', 'h2')
  await click('讀取另一封郵件')
  await fill('#mail-text', '信用卡消費通知\n特店名稱：範例茶舖\n交易時間：2026/11/27 09:41\n交易金額：NT$ 120')
  await click('讀取郵件')
  await shot('27-mail-card', '郵件，信用卡通知', '/mail', '信用卡通知', 'h2')

  await go('/video')
  await shot('28-video-input', '影片記帳入口', '/video')
  await click('選取短片')
  await shot('29-video-candidate', '影片交易候選', '/video', '候選交易（1 筆）', 'h2')

  await go('/location')
  await shot('30-location-input', '停留記帳建議入口', '/location')
  await click('開啟前景定位')
  await shot('31-location-stop', '已辨識停留', '/location', '這次停留約', 'h2')
  await click('查詢附近場所')
  await shot('32-location-suggestions', '停留後的商家與停車建議', '/location', '範例麵店', 'h2')

  await go('/')
  await click('相簿')
  await shot('33-review-photo', '收據照片和交易核對', '/review', '核對收據照片', 'details summary')
  // Local first: the entry is booked on the phone at once. The fixture sheet refuses the write,
  // so the list shows it waiting to sync, with the records still on the phone.
  // 語音補充: the fixture transcript fills the note and category of the record on screen.
  await click('語音')
  await shot('33a-review-voice-detail', '待確認記錄，語音補上備註', '/review', '已補上', '.banner.ok')
  // 確認入帳 leaves a short 已入帳 line in the card's place, with 復原 for a few seconds.
  await click('確認入帳')
  await shot('33b-review-confirmed', '確認入帳後，可以復原', '/review', '已入帳', '.done-strip')
  await until('confirmed record written', () => evaluate(() => !document.querySelector('.done-strip .undo-bar')))
  await go('/list')
  await shot('34-list-sync-waiting', '明細，等待同步到試算表', '/list', '這次沒同步成功', '[aria-label="同步狀態"]')
  await go('/settings')
  await confirmShot('從試算表重新載入', '用 Google 試算表的內容更新', '35-reload-sheet-dialog', '從試算表重新載入確認', '/settings')

  await go('/mail')
  await fill('#mail-text', '電子發票\n商家：範例茶舖\n發票號碼 AB-11223344\n2026/11/27\n實付 120')
  await click('讀取郵件')
  await shot('36-mail-invoice', '郵件，發票候選與付款提醒', '/mail', '付款狀態待核對', 'h2')
  await click('取消')
  await fill('#mail-text', '信用卡未成立通知\n特店名稱：範例茶舖\n交易時間：2026/11/27 09:41\n交易金額：NT$ 120')
  await click('讀取郵件')
  await shot('37-mail-declined', '郵件，未成立交易', '/mail', '此通知不會新增交易', 'h2')

  // Home-screen widget / App Shortcut landing screens. Both open these deep links on the
  // running app (warm start); Capacitor's App plugin forwards them to Vue Router.
  const deepLink = action => adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW',
    '-d', 'jizhang://add/' + action, 'com.richardhan.jizhang')
  deepLink('voice')
  await until('quick-entry dictation transcript', () => evaluate(() =>
    document.querySelector('#ai-transaction-input')?.value === '午餐 180'))
  await shot('38-quick-voice', '桌面捷徑，語音一句話記帳', '/', '先放待確認，改一下再記', '.quick-preview')
  await go('/review')
  const photoBatches = await evaluate(() => document.querySelectorAll('details').length)
  deepLink('photo')
  await until('quick-entry receipt in review', () => evaluate(count =>
    location.hash === '#/review' && document.querySelectorAll('details').length > count, photoBatches))
  await shot('39-quick-photo', '桌面捷徑，拍照記帳後核對', '/review', '核對收據照片', 'section:last-of-type details summary')
  deepLink('manual')
  await shot('40-quick-manual', '桌面捷徑，手動輸入', '/add', '從桌面捷徑開啟手動輸入')

  // Share sheet (#13). These are the intents the Android share sheet sends to MainActivity;
  // ReceiptPhotoPlugin turns them into events for the web app (warm start).
  const app = 'com.richardhan.jizhang'
  const send = (type, ...extra) => adb('shell', ['am', 'start', '-W', '-n', app + '/.MainActivity',
    '-a', 'android.intent.action.SEND', '-t', type, ...extra].join(' '))
  send('text/plain', '--es', 'android.intent.extra.TEXT', "'午餐 180'")
  await until('shared text on the share screen', () => evaluate(() =>
    location.hash === '#/share' && document.querySelector('#share-text')?.value === '午餐 180'))
  await shot('41-share-text', '分享選單，文字', '/share', '分享的文字', '#share-text')
  await click('用 AI 解析並加入待確認')
  await shot('42-share-text-review', '分享的文字，AI 解析後核對', '/review', '範例語音午餐', 'section:last-of-type h2')

  const fixtureImage = '/sdcard/Pictures/jizhang-share-fixture.png'
  adb('push', fileURLToPath(new URL('./share-fixture-receipt.png', import.meta.url)), fixtureImage)
  adb('shell', 'pm grant ' + app + ' android.permission.READ_MEDIA_IMAGES')
  adb('shell', 'am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://' + fixtureImage)
  const imageUri = await until('MediaStore entry for the share fixture image', () => {
    const rows = adb('shell', 'content query --uri content://media/external/images/media --projection _id '
      + '--where "_display_name=\'jizhang-share-fixture.png\'"').toString()
    const found = rows.match(/_id=(\d+)/)
    return found && 'content://media/external/images/media/' + found[1]
  })
  // 分享截圖自動記帳: a shared screenshot is read right away (AI when ready, else on-device OCR)
  // and lands in 待確認 prefilled, without a tap on the share screen.
  const reviewBatches = await evaluate(() => location.hash === '#/review' ? document.querySelectorAll('details').length : 0)
  send('image/png', '--grant-read-uri-permission', '--eu', 'android.intent.extra.STREAM', imageUri)
  await until('shared screenshot read into review', () => evaluate(count =>
    location.hash === '#/review' && document.querySelectorAll('details').length > count, reviewBatches))
  await shot('43-share-image', '分享截圖，自動讀進待確認', '/review', '核對收據照片', 'section:last-of-type .tx-item')

  send('text/plain', '--es', 'android.intent.extra.TEXT', "'商家：範例書店\n2026/11/28\n合計 350'")
  await shot('45-share-receipt', '分享收據文字，直接進入發票匯入', '/invoice', '發票號碼（一般收據可留白）', '#invoice-number')


  // Payment-notification capture (#11), end to end on the emulator: grant 通知存取權 with
  // adb (a user does this in Android settings), turn the feature on, allowlist the shell
  // package as a custom app, post a fabricated LINE Pay-style notification from it and
  // check that the listener service queued it and the app drained it into 待確認.
  adb('shell', 'cmd', 'notification', 'allow_listener', app + '/' + app + '.NotificationCaptureService')
  await go('/notifications')
  await until('notification capture switch', () => evaluate(() => {
    const box = [...document.querySelectorAll('label')].find(node => node.textContent.includes('開啟推播通知記帳'))?.querySelector('input')
    if (!box || box.disabled) return false
    if (!box.checked) box.click()
    return true
  }))
  await fill('input[aria-label="套件名稱"]', 'com.android.shell')
  await click('加入')
  await screen('/notifications', '運作中，監聽 1 個 App')
  await shot('46-notification-settings', '推播通知記帳設定', '/notifications', '運作中，監聽 1 個 App', '[aria-label="推播通知記帳狀態"]')
  await go('/review')
  adb('logcat', '-c')
  // Android 13+ drops notifications from apps without POST_NOTIFICATIONS, shell included.
  try {
    adb('shell', 'pm', 'grant', 'com.android.shell', 'android.permission.POST_NOTIFICATIONS')
  } catch (error) {
    console.log('pm grant POST_NOTIFICATIONS to shell: ' + String(error.stderr ?? error).trim())
  }
  // Single quotes keep NT$ literal in the device shell.
  // adbd runs as root here; post as the shell user (uid 2000) so the notification belongs
  // to com.android.shell like it does from a normal `adb shell`.
  console.log('Posted fixture notification: ' + adb('shell', "su 2000 cmd notification post -S bigtext -t 'LINE Pay' jizhang-fixture '付款完成，商店名稱：範例茶舖，付款金額：NT$135'").toString().trim())
  try {
    await screen('/review', '通知來源：com.android.shell')
  } catch (error) {
    const status = await evaluate(() => window.Capacitor.Plugins.NotificationCapture.getStatus()).catch(e => String(e))
    console.error('NotificationCapture status: ' + JSON.stringify(status))
    console.error('Listener log:\n' + adb('logcat', '-d', '-s', 'NotificationCapture:*', 'Capacitor/Console:*').toString().slice(-4000))
    console.error('Notification list:\n' + adb('shell', 'cmd notification list').toString())
    console.error('Notification dump:\n' + adb('shell', 'dumpsys notification --noredact | grep -n -i -E "shell_cmd|jizhang|com.android.shell" | head -40').toString())
    console.error('System log:\n' + adb('logcat', '-d', '-t', '300').toString().split('\n').filter(line => /otif|shell/i.test(line)).slice(-60).join('\n'))
    throw error
  }
  await shot('47-review-notification', '推播通知產生的待確認記錄', '/review', '通知來源：com.android.shell', 'section:last-of-type')
  adb('shell', 'cmd', 'notification', 'disallow_listener', app + '/' + app + '.NotificationCaptureService')

  assert.deepEqual(await evaluate(() => window.galleryFixture.violations), [])
  assert.equal(captures.length, 51)
} finally {
  socket.close()
}

if (mode === 'signed-in') await unlink(loginManifest)
const device = Object.fromEntries(['ro.product.model', 'ro.build.version.sdk', 'ro.build.fingerprint']
  .map(property => [property, adb('shell', 'getprop', property).toString().trim()]))
const escape = value => String(value).replace(/[&<>"']/g,
  character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
await writeFile(destination + '/manifest.json', JSON.stringify({ revision, device, captures }, null, 2) + '\n')
const cards = await Promise.all(captures.map(async ({ file, title, apkKind, sha256 }) => {
  const image = await readFile(destination + '/' + file)
  assert.equal(createHash('sha256').update(image).digest('hex'), sha256)
  return `<figure><a href="${file}"><img src="data:image/png;base64,${image.toString('base64')}" loading="lazy" alt="${escape(title)}"></a><figcaption>${escape(title)}<br><small>${escape(apkKind)} APK</small></figcaption></figure>`
}))
const hashes = [...new Set(captures.map(({ apkKind, apkHash }) =>
  `${apkKind} APK SHA-256 <code>${apkHash}</code>`))].join('<br>')
await writeFile(destination + '/index.html', `<!doctype html>
<html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>拾帳 · Android 截圖</title>
<style>
body{font:1rem system-ui;margin:0 auto;padding:1rem;max-width:75rem;background:#f5f6f8;color:#17212b}
code{overflow-wrap:anywhere}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1rem}
figure{margin:0;background:white;border-radius:.8rem;overflow:hidden}img{display:block;width:100%;height:auto}figcaption{padding:.8rem}
</style>
<h1>拾帳 · Android 截圖</h1>
<p>${escape(device['ro.product.model'])} · API ${escape(device['ro.build.version.sdk'])} · 範例資料</p>
<p>Commit <code>${revision}</code><br>${hashes}</p>
<main>${cards.join('\n')}</main></html>
`)
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `\n### Android screenshot validation\n\n${captures.length} PNGs captured and validated on ${escape(device['ro.product.model'])}, API ${escape(device['ro.build.version.sdk'])}.\n\n${apkKind} APK SHA-256: \`${apkHash}\`\n\nThe PNGs are uploaded as the \`ji-zhang-android-screenshots\` artifact and, for public repositories, shown inline below. They contain fabricated fixture data only.\n`)
}
