import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

let server, quick

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  quick = await server.ssrLoadModule('/src/quickEntry.ts')
})

after(async () => { await server?.close() })
beforeEach(() => { quick.pendingQuick.value = undefined })

test('widget, shortcut and adb deep links map to one quick action each', () => {
  assert.equal(quick.parseQuickEntryUrl('jizhang://add/photo'), 'photo')
  assert.equal(quick.parseQuickEntryUrl('jizhang://add/voice'), 'voice')
  assert.equal(quick.parseQuickEntryUrl('jizhang://add/manual'), 'manual')
  assert.equal(quick.parseQuickEntryUrl('jizhang://add/voice/'), 'voice')
  assert.equal(quick.parseQuickEntryUrl('JIZHANG://ADD/photo'), 'photo')
})

test('anything else is ignored rather than guessed', () => {
  for (const url of [undefined, null, '', 'not a url', 'jizhang://add/video', 'jizhang://add/',
    'jizhang://settings/photo', 'https://add/photo', 'com.richardhan.jizhang://add/photo',
    'jizhang://add/photo/extra']) {
    assert.equal(quick.parseQuickEntryUrl(url), undefined, String(url))
  }
})

test('photo and voice land on 記一筆, manual on 手動記帳', () => {
  assert.deepEqual(quick.quickRoute('photo'), { name: 'home' })
  assert.deepEqual(quick.quickRoute('voice'), { name: 'home' })
  assert.deepEqual(quick.quickRoute('manual'), { name: 'add' })
})

test('a pending action is consumed once, and only by its own screen', () => {
  quick.requestQuick('voice', 1000)
  assert.equal(quick.takeQuick('photo', 1001), false)
  assert.equal(quick.peekQuick(1001), 'voice')
  assert.equal(quick.takeQuick('voice', 1002), true)
  assert.equal(quick.takeQuick('voice', 1003), false)
})

test('a later tap replaces an earlier one', () => {
  quick.requestQuick('voice', 1000)
  quick.requestQuick('photo', 2000)
  assert.equal(quick.takeQuick('voice', 2001), false)
  assert.equal(quick.takeQuick('photo', 2001), true)
})

test('an abandoned tap expires instead of opening the camera much later', () => {
  quick.requestQuick('photo', 0)
  assert.equal(quick.takeQuick('photo', quick.QUICK_ACTION_TTL_MS + 1), false)
  assert.equal(quick.pendingQuick.value, undefined)
})

test('after setup: a shared item first, then the pending action, else home', () => {
  assert.deepEqual(quick.routeAfterSetup(), { name: 'home' })
  quick.requestQuick('manual')
  assert.deepEqual(quick.routeAfterSetup('mail'), { name: 'mail' })
  assert.deepEqual(quick.routeAfterSetup(), { name: 'add' })
  // Routing alone does not consume the action; the target screen does.
  assert.equal(quick.peekQuick(), 'manual')
})
