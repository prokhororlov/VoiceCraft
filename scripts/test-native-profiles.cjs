const { test } = require('node:test')
const assert = require('node:assert/strict')
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'CommonJS', moduleResolution: 'node' } })
const {
  loadProfiles, currentProfile, storeKey, changeProfile, forgetRecording, modelId,
} = require('../src/hooks/nativeProfiles')

const load = (data = {}) => loadProfiles({ getItem: key => data[key] ?? null })
const get = (store, transcript = '') => currentProfile(store, 'qwen3', transcript, 'narrator')
const set = (store, values) => changeProfile(store, 'qwen3', values)

test('switching Qwen tasks selects the correct model without changing the others', () => {
  assert.deepEqual(['design', 'preset', 'clone'].map(mode => modelId('qwen3', mode)),
    ['qwen3', 'qwen3-custom', 'qwen3-base'])
  assert.equal(modelId('higgs', 'clone'), 'higgs')
  assert.equal(modelId('voxcpm2', 'clone'), 'voxcpm2')
})

test('old instructions and previously chosen recordings survive the migration', () => {
  const store = load({
    'voicecraft-qwen3-instruction': 'old prompt',
    'voicecraft-higgs-voice': 'voice-id',
    'voicecraft-higgs-cloning': 'true',
  })
  assert.equal(get(store).instruction, 'old prompt')
  assert.equal(store.selection.higgs.mode, 'clone')
  assert.equal(store.selection.higgs.voice, 'voice-id')
  assert.equal(store.selection.voxcpm2.mode, 'design')
})

test('transcripts and controls never leak between voices or modes, including after reload', () => {
  let state = set(load(), { instruction: 'voice description', rate: 1.15 })
  state = set(state, { mode: 'clone', voice: 'a', referenceText: 'text a', pitch: 1.2 })
  state = set(state, { voice: 'b' })
  assert.equal(get(state, 'text b').referenceText, 'text b')
  assert.equal(get(state).pitch, 1)
  state = set(state, { mode: 'preset', speaker: 'ryan', instruction: 'slow', seed: 777 })
  state = set(state, { speaker: 'serena' })
  assert.equal(get(state).instruction, '')
  assert.equal(get(state).seed, 136)
  state = load({ [storeKey]: JSON.stringify(state) })
  assert.equal(get(set(state, { speaker: 'ryan' })).seed, 777)
  assert.equal(get(set(state, { mode: 'design' })).rate, 1.15)
  state = set(state, { mode: 'clone', voice: 'a' })
  assert.equal(get(state).referenceText, 'text a')
  assert.equal(get(state).pitch, 1.2)
  assert.equal(get(forgetRecording(state, 'a', false)).referenceText, '')
  assert.equal(get(forgetRecording(state, 'a', true)).voice, '')
})
