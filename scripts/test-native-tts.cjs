const assert = require('node:assert/strict')
const test = require('node:test')
const { mkdtemp, readFile, readdir, rm } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
require('ts-node').register({ project: 'electron/tsconfig.json', transpileOnly: true })
require.cache[require.resolve('electron')] = { loaded: true, exports: { app: { isPackaged: false } } }
const { nativeChunks, nativeVoice, selectDevices, getNativeStatus, getLastNativeReference, isNativeBusy } =
  require('../electron/services/tts/native')
const { previewVoice, convertToSpeech, abortPreview, prepareNativeText } = require('../electron/services/tts/converter')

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

test('only Higgs keeps valid controls, without transliterating tags or replacing numbers with placeholders', () => {
  const phrase = '<p>Сумма 2024</p> <|emotion:sadness|>Код 007. <|prosody:pause|>Hello!'
  const higgs = prepareNativeText(phrase + '<|im_end|><|style:unknown|>', true)
  assert.equal(higgs.replace(/\s+/g, ' '),
    'Сумма две тысячи двадцать четыре <|emotion:sadness|>Код ноль ноль семь. <|prosody:pause|>Hello!')
  assert.doesNotMatch(prepareNativeText(phrase, false), /[<>|\d]/u)
  assert.equal(prepareNativeText('I saw 12 cats.', false, 'en'), 'I saw twelve cats.')
  const tag = '<|prosody:speed_very_slow|>'
  for (const prefix of ['', '<|emotion:sadness|> ']) {
    for (let at = 165; at <= 222; at++) {
      const text = prefix + 'А'.repeat(at) + tag + 'привет'.repeat(30)
      const chunks = nativeChunks(text)
      assert.equal(chunks.join(''), text)
      assert.equal(chunks.filter(chunk => chunk.includes(tag)).length, 1)
    }
  }
})

test('native synthesis selects the checkpoint, conditions the whole reference, and keeps clean preview audio', async t => {
  const { EventEmitter } = require('node:events')
  const { PassThrough } = require('node:stream')
  const fs = require('node:fs')
  const cp = require('node:child_process')
  const setup = require('../electron/services/setup/audioCpp')
  const profiles = require('../electron/services/tts/customVoices')
  const oldExec = cp.execFile
  t.after(() => { cp.execFile = oldExec })
  cp.execFile = (_exe, _args, _options, callback) => callback(null, { stdout: '{"devices":[]}' })
  t.mock.method(setup, 'isAudioInstalled', () => true)
  t.mock.method(require('../electron/services/tts/utils'), 'getFfmpegExecutable', () => process.execPath)
  t.mock.method(profiles, 'getCustomVoiceAudioPath', () => process.execPath)
  const sample = { id: 'my-voice', duration: 22 }
  t.mock.method(profiles, 'loadCustomVoices', async () => [sample])
  let raw = Buffer.alloc(100, 19)
  const rendered = Buffer.alloc(128, 31)
  const requests = []
  const ffmpeg = []
  const joins = []
  t.mock.method(cp, 'spawn', (exe, args, { cwd }) => {
    const child = new EventEmitter()
    child.stderr = new PassThrough()
    child.stdout = new PassThrough()
    if (exe === process.execPath) {
      ffmpeg.push(args)
      const file = args.at(-1)
      if (args.includes('files.txt')) {
        const files = fs.readFileSync(path.join(cwd, 'files.txt'), 'utf8').trim().split('\n')
        joins.push(files.map(entry => fs.statSync(path.join(cwd, entry.slice(5))).size))
      }
      const duration = args.includes('-t') ? Number(args[args.indexOf('-t') + 1]) : sample.duration
      fs.writeFileSync(path.join(cwd, file),
        file === 'reference.wav' ? Buffer.alloc(44 + 48000 * duration) : rendered)
    } else {
      const text = fs.readFileSync(path.join(cwd, 'input.txt'), 'utf8').trim()
      requests.push({ text, args })
      fs.writeFileSync(path.join(cwd, 'line_1.wav'), raw)
      queueMicrotask(() => child.stdout.end('[TRACE] runtime.load.phase loaded\n' + 'audio_out=.\\line_1.wav\n'))
    }
    queueMicrotask(() => child.emit('close', 0))
    return child
  })
  const updates = []
  const preview = async (id, model, task, options, text = 'Проба 5.') => {
    const pending = previewVoice(text, id + ':default', { ...options, interfaceLanguage: 'en' },
      (percent, status) => updates.push([percent, status]))
    assert.equal(isNativeBusy(), true)
    const result = await pending
    assert.equal(result.success, true, result.error)
    assert.equal(isNativeBusy(), false)
    assert.equal(result.audioData, 'data:audio/wav;base64,' + rendered.toString('base64'))
    const { args } = requests.at(-1)
    assert.equal(args[args.indexOf('--task') + 1], task)
    assert.equal(args[args.indexOf('--model') + 1], setup.getModelPath(model))
    return args
  }
  const design = await preview('qwen3', 'qwen3', 'vdes', {
    nativeMode: 'design', nativeInstruction: 'Спокойно.', pitch: 1.4, volume: 0.6,
    nativeParams: { seed: 0, temp: 0.35, k: 11, p: 0.7, penalty: 1.25 }
  })
  assert.ok(design.includes('Спокойно.'))
  for (const [flag, expected] of [['--seed', '0'], ['--temperature', '0.35'], ['--top-k', '11'],
    ['--top-p', '0.7'], ['--repetition-penalty', '1.25']]) assert.equal(design[design.indexOf(flag) + 1], expected)
  assert.ok(updates.some(([, status]) => status.startsWith('Loading model')))
  assert.ok(updates.some(([, status]) => status.startsWith('Synthesizing')))
  assert.equal(updates.at(-1)[0], 100)
  assert.deepEqual(getLastNativeReference(), { wav: raw, transcript: 'Проба пять.' })
  const preset = await preview('qwen3', 'qwen3-custom', 'tts', {
    nativeMode: 'preset', nativeInstruction: 'Quietly', nativeSpeaker: 'ryan', customVoiceId: sample.id
  })
  assert.equal(preset[preset.indexOf('--voice-id') + 1], 'ryan')
  assert.ok(preset.includes('Quietly') && !preset.includes('--voice-ref'))
  const clone = { nativeMode: 'clone', customVoiceId: sample.id, nativeInstruction: 'ignored on Base' }
  const withText = { ...clone, nativeReferenceText: 'Весь образец.' }
  const base = await preview('qwen3', 'qwen3-base', 'clon', withText)
  assert.equal(base[base.indexOf('--reference-text') + 1], 'Весь образец.')
  assert.ok(!base.includes('--instruct') && !base.includes('x_vector_only_mode=true'))
  const timbre = await preview('qwen3', 'qwen3-base', 'clon', clone)
  assert.ok(timbre.includes('x_vector_only_mode=true') && !timbre.includes('--reference-text'))
  const vox = await preview('voxcpm2', 'voxcpm2', 'clon', {
    ...withText, nativeParams: { steps: 19, guide: 0, attempts: 4 }
  })
  assert.ok(vox.includes('ultimate_clone=true') && vox.includes('retry_badcase_max_times=4'))
  assert.deepEqual(vox.flatMap((arg, i) => arg === '--session-option' ? [vox[i + 1]] : []), [
    'voxcpm2.weight_type=native', 'voxcpm2.audiovae_weight_type=native',
    'voxcpm2.audiovae_encoder_sample_capacity=482560'
  ])
  assert.equal(vox[vox.indexOf('--guidance-scale') + 1], '0')
  assert.equal(vox[vox.indexOf('--num-inference-steps') + 1], '19')
  assert.ok(ffmpeg.every(args => !args.includes('-t')))
  await preview('higgs', 'higgs', 'tts', { nativeEmotion: 'elation' }, 'Эй! <|prosody:pause|>Нас 3!')
  assert.equal(requests.at(-1).text, '<|emotion:elation|>Эй! <|prosody:pause|>Нас три!')
  assert.equal(getLastNativeReference().transcript, 'Эй! Нас три!')
  assert.equal((await previewVoice('Тест', 'qwen3:default', { nativeMode: 'clone' })).success, false)
  assert.equal(getLastNativeReference(), undefined)
  sample.duration = 31
  assert.equal((await previewVoice('Тест', 'voxcpm2:default', withText)).success, false)
  assert.equal(requests.length, 6)
  const legacy = { ...clone, nativeLegacyClip: true }
  for (const [provider, model] of [['voxcpm2', 'voxcpm2'], ['higgs', 'higgs'], ['qwen3', 'qwen3-base']]) {
    await preview(provider, model, 'clon', legacy)
    const args = ffmpeg.at(-2)
    assert.equal(args[args.indexOf('-t') + 1], '12')
  }
  sample.duration = 61
  assert.equal((await previewVoice('Тест', 'higgs:default', legacy)).success, false)

  // The text may fit in one chunk yet exceed the audio encoder's time limit.
  const book = ('Мы сидели у костра и слушали, как шумит река. ').repeat(5)
  assert.equal(nativeChunks(book).length, 2)
  for (const seconds of [22.24, 30, 31]) {
    raw = Buffer.alloc(44 + Math.round(48000 * 2 * seconds))
    const calls = ffmpeg.length
    const args = await preview('voxcpm2', 'voxcpm2', 'clon', {}, book)
    assert.ok(args.includes('voxcpm2.audiovae_encoder_sample_capacity=482560'))
    assert.equal(args.includes('--reference-text'), seconds <= 30)
    assert.equal(args.includes('ultimate_clone=true'), seconds <= 30)
    assert.deepEqual(ffmpeg.slice(calls).filter(a => a.includes('-t')).map(a => a[a.indexOf('-t') + 1]),
      seconds <= 30 ? [] : ['12'])
    // Both the preview and the unprocessed recording keep all of the opening.
    assert.deepEqual(joins.at(-2), [raw.length, raw.length])
    assert.deepEqual(joins.at(-1), [raw.length, raw.length])
  }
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
