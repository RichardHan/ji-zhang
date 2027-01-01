import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeAutoSourceOrder, normalizeAutoSourceOrder, runAutoSources } from '../src/ai/source-order.ts'

const enabled = () => Promise.resolve(true)
const disabled = () => Promise.resolve(false)

function fixture({ local = enabled, nano = enabled, cloud = enabled, failure } = {}) {
  const calls = []
  const source = (id, probe) => ({
    isAvailable: async () => {
      calls.push(['check', id])
      return probe()
    },
    run: async () => {
      calls.push(['run', id])
      if (id === failure) throw new Error('mock failure')
      return id
    },
  })
  return {
    calls,
    sources: { local: source('local', local), nano: source('nano', nano), openrouter: source('openrouter', cloud) },
  }
}

test('old, corrupt and incomplete preferences preserve one of each known source', () => {
  for (const old of ['', '{bad', 'null', '{}']) {
    assert.deepEqual(decodeAutoSourceOrder(old), ['local', 'nano', 'openrouter'])
  }
  assert.deepEqual(normalizeAutoSourceOrder(['openrouter', 'nano', 'nano', 'auto']), ['openrouter', 'nano', 'local'])
})

test('default starts at local and does not call a later source on success', async () => {
  const { sources, calls } = fixture()
  assert.equal(await runAutoSources(undefined, true, sources), 'local')
  assert.deepEqual(calls, [['check', 'local'], ['run', 'local']])
})

test('a saved Nano-first order checks, runs and stops at Nano', async () => {
  const { sources, calls } = fixture()
  const restored = decodeAutoSourceOrder(JSON.stringify(['nano', 'local', 'openrouter']))
  assert.equal(await runAutoSources(restored, true, sources), 'nano')
  assert.deepEqual(calls, [['check', 'nano'], ['run', 'nano']])
})

test('disabled Nano is not probed; unavailable and failed sources fall through in order', async () => {
  const { sources, calls } = fixture({ cloud: disabled, local: enabled })
  assert.equal(await runAutoSources(['nano', 'openrouter', 'local'], false, sources), 'local')
  assert.deepEqual(calls, [['check', 'openrouter'], ['check', 'local'], ['run', 'local']])
  const failed = fixture({ failure: 'openrouter' })
  assert.equal(await runAutoSources(['openrouter', 'nano', 'local'], true, failed.sources), 'nano')
  assert.deepEqual(failed.calls, [['check', 'openrouter'], ['run', 'openrouter'], ['check', 'nano'], ['run', 'nano']])
})

test('an availability error falls through and a final model error is not hidden', async () => {
  const { sources } = fixture({ local: async () => { throw Error('model probe') }, nano: disabled, failure: 'openrouter' })
  await assert.rejects(runAutoSources(['local', 'nano', 'openrouter'], true, sources), /mock failure/)
})

test('a failing source is reported before the next one is tried', async () => {
  const { sources } = fixture({ failure: 'local' })
  const steps = []
  assert.equal(await runAutoSources(undefined, true, sources, step => steps.push(step)), 'nano')
  assert.deepEqual(steps, ['本機 LiteRT-LM 失敗，換下一個來源'])
})
