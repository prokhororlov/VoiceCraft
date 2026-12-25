// node --test scripts/test-audio-models.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
require('ts-node').register({ project: path.resolve(__dirname, '../electron/tsconfig.json'), transpileOnly: true })
let resources
require.cache[require.resolve('../electron/services/setup/paths')] = {
  loaded: true, exports: { getResourcesPath: () => resources }
}
const audio = require('../electron/services/setup/audioCpp')

test('model IDs are an allowlist distinct from provider names', () => {
  for (const id of ['voxcpm2', 'higgs', 'qwen3']) {
    assert.ok(audio.isNativeProvider(id))
    assert.ok(audio.isAudioModelId(id))
  }
  for (const id of ['qwen3-base', 'qwen3-custom']) {
    assert.ok(!audio.isNativeProvider(id))
    assert.ok(audio.isAudioModelId(id))
    const model = audio.audioModels[id]
    assert.match(model.sha256, /^[0-9a-f]{64}$/)
    assert.ok(model.url.endsWith('/' + model.filename))
    assert.equal(model.size, id === 'qwen3-base' ? 2695186240 : 2817055200)
  }
  for (const value of ['constructor', '__proto__', 'qwen3:default', '../higgs', '', null, ['higgs']]) {
    assert.equal(audio.isAudioModelId(value), false)
    assert.throws(() => audio.getModelPath(value), /Unknown/)
  }
})

const windowsTest = process.platform === 'win32' && process.arch === 'x64' ? test : test.skip
const id = 'qwen3-base'
const data = Buffer.from('GGUF test model')

// Use tiny local stand-ins. Never access a real installation or download any weights.
function fixture(t) {
  resources = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecraft-models-'))
  const saved = audio.audioModels[id]
  audio.audioModels[id] = { ...saved, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  t.after(() => {
    audio.audioModels[id] = saved
    fs.rmSync(resources, { recursive: true, force: true, maxRetries: 3 })
  })
  const runtime = path.dirname(audio.getAudioCppPath())
  fs.mkdirSync(path.join(runtime, 'model_specs'), { recursive: true })
  const files = ['audiocpp_cli.exe', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'ggml-vulkan.dll', 'ggml.dll',
    'model_specs/voxcpm2.json', 'model_specs/higgs_audio_tts.json', 'model_specs/qwen3_tts.json']
  const manifest = files.map(name => {
    const file = path.join(runtime, name)
    fs.writeFileSync(file, 'stub')
    return [name, 4, fs.statSync(file).mtimeMs]
  })
  const sha = '99e8a05111441e504b9c3df7a4f8c4a3d79abc3fd2c4ea14e50d09e11718295f'
  fs.writeFileSync(path.join(runtime, '.verified'), JSON.stringify([sha, manifest]))
  const models = audio.getAudioModelsDir()
  fs.mkdirSync(models, { recursive: true })
  const file = audio.getModelPath(id)
  assert.equal(path.dirname(file), models)
  fs.writeFileSync(file, data)
  const fetch = t.mock.method(globalThis, 'fetch', () => new Response(data))
  const install = (reinstall = false, callback = () => {}, signal = new AbortController().signal) =>
    audio.installAudio(id, callback, signal, reinstall)
  return { file, part: file + '.part', models, fetch, install }
}

windowsTest('reinstall resumes safely, then removal touches only the selected GGUF and its own files', async t => {
  const { file, part, fetch, install } = fixture(t)
  const other = audio.getModelPath('qwen3-custom')
  fs.writeFileSync(other, 'other model')
  await install()
  assert.equal(fetch.mock.callCount(), 0)
  assert.ok(audio.isAudioInstalled(id))
  fs.writeFileSync(part, data.subarray(0, 4))
  fetch.mock.mockImplementation(() => new Response(data.subarray(4), {
    status: 206, headers: { 'content-range': `bytes 4-${data.length - 1}/${data.length}` }
  }))
  const progress = []
  await install(true, p => progress.push(p))
  assert.equal(fetch.mock.calls[0].arguments[1].headers.Range, 'bytes=4-')
  assert.ok(progress.every(p => p.stage === id))
  assert.equal(progress.at(-1).progress, 100)
  assert.ok(audio.isAudioInstalled(id))
  fs.writeFileSync(part, 'partial')
  await audio.removeAudioModel(id)
  for (const name of [file, part, file + '.verified']) assert.ok(!fs.existsSync(name))
  assert.equal(fs.readFileSync(other, 'utf8'), 'other model')
  assert.ok(fs.existsSync(audio.getAudioCppPath()))
  await audio.removeAudioModel(id)
})

windowsTest('failed and cancelled reinstalls preserve the working model and release the lock', async t => {
  const { file, fetch, install } = fixture(t)
  await install()
  fetch.mock.mockImplementationOnce(() => new Response(Buffer.alloc(data.length)))
  await assert.rejects(install(true), /SHA-256/)
  assert.ok(audio.isAudioInstalled(id))
  const controller = new AbortController()
  const running = install(true, p => {
    if (p.details.includes('SHA-256')) controller.abort()
  }, controller.signal)
  await assert.rejects(audio.removeAudioModel(id), /already running/)
  await assert.rejects(install(), /already running/)
  await assert.rejects(running, { name: 'AbortError' })
  assert.deepEqual(fs.readFileSync(file), data)
  assert.ok(audio.isAudioInstalled(id))
  await install(true)
  assert.equal(fetch.mock.callCount(), 2)
})

windowsTest('refuses removal of unrelated or changed files', async t => {
  const { file, install } = fixture(t)
  await assert.rejects(audio.removeAudioModel('../qwen3'), /Unknown/)
  await assert.rejects(audio.removeAudioModel(id), /receipt/)
  await install()
  fs.writeFileSync(file, 'changed')
  assert.ok(!audio.isAudioInstalled(id))
  await assert.rejects(audio.removeAudioModel(id))
  assert.equal(fs.readFileSync(file, 'utf8'), 'changed')
})

windowsTest('checks free space before requesting a replacement without dropping the existing model', async t => {
  const { fetch, install } = fixture(t)
  await install()
  t.mock.method(require('node:fs/promises'), 'statfs', async () => ({ bavail: 0, bsize: 4096 }))
  await assert.rejects(install(true), /ENOSPC/)
  assert.ok(audio.isAudioInstalled(id))
  assert.equal(fetch.mock.callCount(), 0)
})

windowsTest('a hardlinked partial file blocks writes and removal', async t => {
  const { file, part, install } = fixture(t)
  await install()
  try {
    fs.linkSync(file, part)
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Windows denied creation of the test hardlink')
    throw error
  }
  await assert.rejects(audio.removeAudioModel(id), /partial download/)
  await assert.rejects(install(true), /download path/)
  assert.ok(audio.isAudioInstalled(id))
})

windowsTest('a relocated tts_resources root retains installed models across upgrades', async t => {
  const { install, fetch } = fixture(t)
  await install()
  const original = resources
  const holder = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecraft-junction-'))
  const link = path.join(holder, 'tts_resources')
  try {
    fs.symlinkSync(original, link, 'junction')
    resources = link
    assert.ok(audio.isAudioInstalled(id))
    await install()
    assert.equal(fetch.mock.callCount(), 0)
    assert.ok(audio.isAudioInstalled(id))
  } finally {
    resources = original
    if (fs.existsSync(link)) fs.unlinkSync(link)
    fs.rmdirSync(holder)
  }
})

windowsTest('a redirected model directory cannot be used to delete or overwrite files', async t => {
  const { file, models, install } = fixture(t)
  await install()
  const outside = path.join(resources, 'other')
  fs.renameSync(models, outside)
  try {
    fs.symlinkSync(outside, models, 'junction')
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Windows denied creation of the test junction')
    throw error
  }
  assert.ok(!audio.isAudioInstalled(id))
  await assert.rejects(audio.removeAudioModel(id), /directory/)
  await assert.rejects(install(true), /directory/)
  assert.deepEqual(fs.readFileSync(path.join(outside, path.basename(file))), data)
})
