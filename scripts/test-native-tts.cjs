const assert = require('node:assert/strict')
const test = require('node:test')
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
require('ts-node').register({ project: 'electron/tsconfig.json', transpileOnly: true })
require.cache[require.resolve('electron')] = { loaded: true, exports: { app: { isPackaged: false } } }
const { nativeChunks, nativeVoice, selectDevices, getNativeStatus } = require('../electron/services/tts/native')
const { previewVoice, convertToSpeech, abortPreview } = require('../electron/services/tts/converter')

test('a discrete GPU wins over larger shared memory, and CPU remains selectable', () => {
  const { devices, recommended } = selectDevices([
    { backend: 'vulkan', name: 'Vulkan0', type: 'igpu', description: 'Intel', memory: { free_bytes: 16000 } },
    { backend: 'vulkan', name: 'Vulkan1', type: 'gpu', description: 'AMD', memory: { free_bytes: 7000 } },
    { backend: 'cpu', name: 'CPU' }
  ])
  assert.equal(recommended, 'Vulkan1')
  assert.deepEqual(devices.map(d => d.id), ['Vulkan1', 'Vulkan0', 'cpu'])
  assert.equal(selectDevices([]).recommended, 'cpu')
})

test('only exact native voice IDs dispatch to audio.cpp', () => {
  for (const id of ['voxcpm2', 'higgs', 'qwen3']) assert.equal(nativeVoice(id + ':default'), id)
  for (const id of ['__proto__:default', 'higgs', 'qwen3:default:file', 'custom-voice', 'bark:default']) {
    assert.equal(nativeVoice(id), undefined)
  }
})

test('book sections retain unpunctuated endings, accent marks and long words', () => {
  const text = 'А пока повар взбивал белкИ для торта, две рыжие бЕлки стащили ключ от зАмка!\n' +
    'Пример текста без знаков препинания '.repeat(60) + 'последняя строка'
  const chunks = nativeChunks(text)
  assert.ok(chunks.length > 1)
  assert.ok(chunks.every(c => c.length > 0 && c.length <= 220))
  assert.equal(chunks.join(' '), text.replace(/\s+/g, ' '))
  const word = 'а'.repeat(219) + '🪶' + 'я'.repeat(300)
  assert.equal(nativeChunks(word).join(''), word)
  assert.deepEqual(nativeChunks('   \n  '), [])
})

test('multi-part books keep their first narrator, retry on CPU only in auto, and clean up', async t => {
  const { EventEmitter } = require('node:events')
  const { PassThrough } = require('node:stream')
  const fs = require('node:fs')
  const cp = require('node:child_process')
  const dir = await mkdtemp(path.join(os.tmpdir(), 'voicecraft-unit-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const setup = require('../electron/services/setup/audioCpp')
  t.mock.method(setup, 'isAudioInstalled', () => true)
  t.mock.method(require('../electron/services/tts/utils'), 'getFfmpegExecutable', () => process.execPath)
  // Avoid carrying over Node's util.promisify.custom hook from the real execFile.
  const execFile = cp.execFile
  t.after(() => { cp.execFile = execFile })
  cp.execFile = (_exe, _args, _options, callback) => {
    callback(null, { stdout: JSON.stringify({ devices: [
      { backend: 'vulkan', name: 'Vulkan2', type: 'gpu', description: 'Discrete' }
    ] }) })
  }
  t.mock.method(console, 'warn', () => {})
  const tasks = []
  const parts = []
  t.mock.method(cp, 'spawn', (exe, args, { cwd }) => {
    const processStub = new EventEmitter()
    processStub.stderr = new PassThrough()
    let exit = 0
    if (exe === process.execPath) {
      const inputs = fs.readFileSync(path.join(cwd, 'files.txt'), 'utf8').trim().split('\n')
      parts.push(inputs.map(line => fs.readFileSync(path.join(cwd, line.slice(5)), 'utf8')))
      fs.writeFileSync(path.join(cwd, 'part.mp3'), 'MP3')
    } else {
      const task = args[args.indexOf('--task') + 1]
      const backend = args[args.indexOf('--backend') + 1]
      tasks.push([task, backend])
      if (backend === 'vulkan') exit = 1
      if (task === 'clon') {
        assert.ok(fs.existsSync(path.join(cwd, args[args.indexOf('--voice-ref') + 1])))
        assert.ok(args.includes('--reference-text'))
      }
      const lines = fs.readFileSync(path.join(cwd, 'input.txt'), 'utf8').trim().split('\n')
      lines.forEach((s, i) => fs.writeFileSync(path.join(cwd, 'line_' + (i + 1) + '.wav'), s))
    }
    queueMicrotask(() => processStub.emit('close', exit))
    return processStub
  })
  const dest = path.join(dir, 'book.mp3')
  const input = Array.from({ length: 102 }, (_, i) => 'Глава ' + 'а'.repeat(145) + String.fromCharCode(1040 + i) + '.')
  await convertToSpeech(input.join(' '), 'higgs:default', dest, { language: 'ru-RU' })
  assert.deepEqual(tasks, [['tts', 'vulkan'], ['tts', 'cpu'], ['clon', 'cpu'], ['clon', 'cpu']])
  assert.deepEqual(parts.map(p => p.length), [100, 2])
  assert.deepEqual(parts.flat(), input)
  assert.deepEqual((await readdir(dir)).sort(), ['book_part1.mp3', 'book_part2.mp3'])
  const result = await previewVoice(input[0], 'higgs:default', { nativeDevice: 'Vulkan2' })
  assert.equal(result.success, false)
  assert.equal(tasks.length, 5, result.error)
  assert.equal(tasks.at(-1)[1], 'vulkan')
})

// Opt-in hardware check. Never install models, start Python, or contact a remote API here.
test('preview, cancel and produce an MP3 through the installed models', {
  skip: process.env.VOICECRAFT_NATIVE_SMOKE !== '1', timeout: 900000
}, async () => {
  const status = await getNativeStatus()
  const options = { language: 'ru-RU', nativeDevice: process.env.VOICECRAFT_DEVICE || 'auto' }
  console.log(status)
  const dir = await mkdtemp(path.join(os.tmpdir(), 'voicecraft-smoke-'))
  try {
    const preview = previewVoice('Проверка отмены.', 'voxcpm2:default', options)
    abortPreview()
    assert.equal((await preview).success, false)
    const phrase = 'Я помню тот вечер. Мы сидели у костра и слушали, как шумит река.'
    for (const id of ['voxcpm2', 'higgs', 'qwen3']) {
      assert.ok(status.installed[id], id)
      const result = await previewVoice(phrase, id + ':default', options)
      assert.ok(result.success, result.error)
      assert.match(result.audioData, /^data:audio\/wav;base64,UklG/)
      assert.ok(result.audioData.length > 10000)
    }
    const mp3 = path.join(dir, 'Проверка книги.mp3')
    const updates = []
    await convertToSpeech((phrase + ' ').repeat(4), 'voxcpm2:default', mp3, options,
      p => updates.push(p))
    assert.equal(updates.at(-1), 100)
    assert.ok((await readFile(mp3)).length > 50000)
    assert.deepEqual(await readdir(dir), [path.basename(mp3)])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
