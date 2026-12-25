// node --test scripts/test-audio-downloads.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
require('ts-node').register({ project: path.resolve(__dirname, '../electron/tsconfig.json'), transpileOnly: true })
const { downloadAudioAsset } = require('../electron/services/setup/audioDownloads')

const data = Buffer.from('GGUF-fixture')
const asset = {
  filename: 'test.gguf', url: 'https://huggingface.co/test.gguf', size: data.length,
  sha256: createHash('sha256').update(data).digest('hex')
}

function fixture(t, fetch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voicecraft-download-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const file = path.join(dir, asset.filename)
  const controller = new AbortController()
  const requests = t.mock.method(globalThis, 'fetch', fetch)
  const download = (report = () => {}) => downloadAudioAsset(asset, file, report, controller.signal)
  return { dir, file, controller, requests, download, part: file + '.part' }
}

test('resumes through a signed redirect and reuses a verified complete file offline', async t => {
  const { file, part, download, requests } = fixture(t, (url, options) => {
    assert.equal(options.headers.Range, 'bytes=4-')
    if (url.hostname === 'huggingface.co') return Response.redirect('https://cdn.hf.co/file?private=1')
    return new Response(data.subarray(4), {
      status: 206, headers: { 'content-range': `bytes 4-${data.length - 1}/${data.length}` }
    })
  })
  fs.writeFileSync(part, data.subarray(0, 4))
  await download(() => assert.equal(fs.existsSync(file), false))
  assert.deepEqual(fs.readFileSync(file), data)
  assert.equal(fs.existsSync(part), false)
  await download()
  assert.equal(requests.mock.callCount(), 2)
})

test('retries a transient failure and replaces partial bytes when Range is ignored', async t => {
  let first = true
  const { file, part, download } = fixture(t, () => {
    if (!first) return new Response(data)
    first = false
    return new Response(null, { status: 503 })
  })
  fs.writeFileSync(part, 'partial')
  await download()
  assert.deepEqual(fs.readFileSync(file), data)
})

test('rejects a mismatched Content-Range before touching the partial file', async t => {
  const { file, part, download } = fixture(t, () => new Response(data, {
    status: 206, headers: { 'content-range': 'bytes 1-7/8' }
  }))
  fs.writeFileSync(part, 'GGUF')
  await assert.rejects(download(), /range/i)
  assert.equal(fs.readFileSync(part, 'utf8'), 'GGUF')
  assert.equal(fs.existsSync(file), false)
})

test('does not publish corrupt or oversized bodies', async t => {
  let body = Buffer.alloc(data.length)
  const { file, part, download } = fixture(t, () => new Response(body))
  await assert.rejects(download(), /SHA-256/)
  assert.equal(fs.existsSync(part), false)
  body = Buffer.alloc(data.length + 1)
  await assert.rejects(download(), /exceeded/)
  assert.equal(fs.existsSync(file), false)
})

test('checks redirects and never exposes a signed location in errors', async t => {
  const { download, requests } = fixture(t, () => Response.redirect('https://notgithub.com/file?secret=1'))
  await assert.rejects(download(), { message: 'Untrusted download redirect' })
  assert.equal(requests.mock.callCount(), 1)
})

test('cancellation keeps partial data resumable and prevents publishing', async t => {
  const { file, part, download, controller } = fixture(t, () => new Response(data))
  await assert.rejects(download((_, verifying) => {
    if (verifying) controller.abort()
  }), { name: 'AbortError' })
  assert.equal(fs.existsSync(file), false)
  assert.deepEqual(fs.readFileSync(part), data)
})

// Optional Windows smoke test with the real local release ZIP. Never accesses the network.
test('installs a verified runtime once and checks each model independently',
  { skip: !process.env.AUDIO_CPP_TEST_ZIP }, async t => {
    const { dir, requests, controller } = fixture(t, () => { throw new Error('Unexpected request') })
    const paths = require.resolve('../electron/services/setup/paths')
    require.cache[paths] = { loaded: true, exports: { getResourcesPath: () => dir } }
    t.after(() => { delete require.cache[paths] })
    const audio = require('../electron/services/setup/audioCpp')
    const zip = process.env.AUDIO_CPP_TEST_ZIP
    const base = path.join(dir, 'audio-cpp')
    fs.mkdirSync(path.join(base, 'models'), { recursive: true })
    fs.copyFileSync(zip, path.join(base, path.basename(zip)))
    assert.equal(audio.isNativeProvider('__proto__'), false)
    for (const id of ['voxcpm2', 'higgs', 'qwen3']) {
      const { filename } = audio.audioModels[id]
      audio.audioModels[id] = { ...asset, filename }
      const model = audio.getModelPath(id)
      fs.writeFileSync(model, data)
      assert.equal(audio.isAudioInstalled(id), false)
      const progress = []
      await audio.installAudio(id, p => progress.push(p.progress), controller.signal)
      assert.equal(progress.at(-1), 100)
      assert.equal(audio.isAudioInstalled(id), true)
      assert.equal(fs.existsSync(audio.getAudioCppPath()), true)
    }
    fs.truncateSync(audio.getModelPath('higgs'), 1)
    assert.equal(audio.isAudioInstalled('higgs'), false)
    assert.equal(audio.isAudioInstalled('voxcpm2'), true)
    fs.unlinkSync(path.join(base, 'runtime', 'ggml-vulkan.dll'))
    assert.equal(audio.isAudioInstalled('voxcpm2'), false)
    assert.equal(requests.mock.callCount(), 0)
  })
