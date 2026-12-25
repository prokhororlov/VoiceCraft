import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import {
  audioModels, getAudioCppPath, getAudioModelsDir, getModelPath, isAudioInstalled, isNativeProvider,
  type AudioModelId, type NativeProvider
} from '../setup/audioCpp'
import { getCustomVoiceAudioPath, loadCustomVoices } from './customVoices'
import { getFfmpegExecutable } from './utils'
import { higgsLine, nativeChunks, spokenText } from './nativeText'
import type { SpeechOptions } from './types'

export { nativeChunks }

const supported = process.platform === 'win32' && process.arch === 'x64'
export const nativeProviders: { id: NativeProvider; name: string; requiresSetup: boolean }[] = supported ? [
  { id: 'voxcpm2', name: 'VoxCPM2', requiresSetup: true },
  { id: 'higgs', name: 'Higgs Audio v3 TTS', requiresSetup: true },
  { id: 'qwen3', name: 'Qwen3-TTS', requiresSetup: true }
] : []

export function nativeVoice(voice: string): NativeProvider | undefined {
  const id = voice.split(':')[0]
  return isNativeProvider(id) && voice === id + ':default' ? id : undefined
}

interface Adapter {
  backend: string
  name: string
  description: string
  type: string
  memory?: { free_bytes?: number; total_bytes?: number }
}

export function selectDevices(adapters: Adapter[]) {
  // Integrated GPUs can report more shared RAM than the VRAM of a discrete card.
  const gpus = adapters.filter(d => d.backend === 'vulkan' && /^Vulkan\d+$/.test(d.name))
    .sort((a, b) => Number(b.type === 'gpu') - Number(a.type === 'gpu') ||
      (b.memory?.free_bytes ?? 0) - (a.memory?.free_bytes ?? 0))
  const devices = gpus.map(d => ({ id: d.name, name: d.description + ' · ' + d.name }))
  devices.push({ id: 'cpu', name: 'CPU' })
  return { devices, recommended: devices[0].id }
}

export async function getNativeStatus() {
  const installed = {} as Record<AudioModelId, boolean>
  const sizes = {} as Record<AudioModelId, number>
  for (const id of Object.keys(audioModels) as AudioModelId[]) {
    installed[id] = isAudioInstalled(id)
    sizes[id] = audioModels[id].size
  }
  let devices = selectDevices([])
  if (Object.values(installed).some(Boolean)) {
    try {
      const { stdout } = await promisify(execFile)(getAudioCppPath(), ['--list-devices', '--json'],
        { windowsHide: true, timeout: 15000 })
      devices = selectDevices(JSON.parse(stdout).devices)
    } catch (error) {
      console.warn('Vulkan detection failed, using CPU', error)
    }
  }
  return { supported, installed, sizes, folder: getAudioModelsDir(), ...devices }
}

export type NativeStatus = Awaited<ReturnType<typeof getNativeStatus>>

type Purpose = 'preview' | 'conversion'
type Progress = (percent: number, status: string) => void
let active: { purpose: Purpose; abort: AbortController; done: Promise<void> } | undefined
let lastReference: { wav: Buffer; transcript: string } | undefined

export function getLastNativeReference() {
  return lastReference
}

export function isNativeBusy() {
  return !!active
}

export function abortNative(purpose?: Purpose) {
  if (active && (!purpose || active.purpose === purpose)) {
    active.abort.abort()
    return active.done
  }
}

function run(exe: string, args: string[], cwd: string, signal: AbortSignal, onLog?: (data: string) => void) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', onLog ? 'pipe' : 'ignore', 'pipe'] })
    if (onLog && child.stdout) createInterface({ input: child.stdout }).on('line', onLog)
    const kill = () => { child.kill() }
    signal.addEventListener('abort', kill, { once: true })
    let errors = ''
    child.stderr?.setEncoding('utf8').on('data', data => { errors = (errors + data).slice(-1800) })
    child.on('error', reject)
    child.on('close', code => {
      signal.removeEventListener('abort', kill)
      if (signal.aborted) reject(new Error('Cancelled'))
      else if (code !== 0) reject(new Error(path.basename(exe) + ' (' + code + ') ' + errors.trim()))
      else resolve()
    })
  })
}

const qwenSpeakers = new Set(['aiden', 'dylan', 'eric', 'ono_anna', 'ryan', 'serena', 'sohee', 'uncle_fu', 'vivian'])

function localize(options: SpeechOptions) {
  const en = (options.interfaceLanguage || options.language || 'ru').toLowerCase().startsWith('en')
  return (ru: string, english: string) => en ? english : ru
}

function modelFor(provider: NativeProvider, mode: SpeechOptions['nativeMode']): AudioModelId {
  if (provider === 'qwen3') {
    if (mode === 'clone') return 'qwen3-base'
    if (mode === 'preset') return 'qwen3-custom'
  }
  return provider
}

function settings(provider: NativeProvider, model: AudioModelId, options: SpeechOptions, transcript?: string) {
  // An empty string denotes an audio reference without a transcript.
  const reference = transcript !== undefined
  const params = options.nativeParams || {}
  const value = (n: number | undefined, fallback: number, min: number, max: number, integer = false) => {
    const v = typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
    return String(integer ? Math.round(v) : v)
  }
  const family = { voxcpm2: 'voxcpm2', higgs: 'higgs_audio_tts', qwen3: 'qwen3_tts' }[provider]
  const task = reference ? 'clon' : model === 'qwen3' ? 'vdes' : 'tts'
  const args = ['--model', getModelPath(model), '--family', family, '--task', task,
    '--seed', value(params.seed, 136, 0, 2147483647, true)]
  if (reference) args.push('--voice-ref', 'reference.wav')
  if (transcript) args.push('--reference-text', transcript)
  const instruction = spokenText(options.nativeInstruction || '').replace(/\0/g, '').slice(0, 500)
  let prefix = ''
  if (provider === 'voxcpm2') {
    // audio.cpp 0.9.9 silently ignores session keys without the family prefix.
    args.push('--session-option', 'voxcpm2.weight_type=native', '--session-option', 'voxcpm2.audiovae_weight_type=native',
      '--num-inference-steps', value(params.steps, 10, 1, 50, true),
      '--guidance-scale', value(params.guide, 2, 0, 6),
      '--request-option', 'retry_badcase_max_times=' + value(params.attempts, 3, 1, 5, true))
    // At 16 kHz, allow 30 s plus one 2,560-sample patch for padding.
    if (reference) args.push('--session-option', 'voxcpm2.audiovae_encoder_sample_capacity=482560')
    if (transcript) args.push('--request-option', 'ultimate_clone=true')
    if (options.nativeMode !== 'auto' && (instruction || !reference)) {
      prefix = '(' + (instruction || 'A warm female audiobook narrator, natural and clear') + ')'
    }
  } else {
    const qwen = provider === 'qwen3'
    args.push('--temperature', value(params.temp, qwen ? 0.65 : 0.8, 0.05, 2),
      '--top-k', value(params.k, qwen ? 25 : 30, 1, 200, true),
      '--top-p', value(params.p, qwen ? 1 : 0.8, 0.05, 1))
    if (qwen) {
      args.push('--language', options.language?.toLowerCase().startsWith('en') ? 'English' : 'Russian',
        '--repetition-penalty', value(params.penalty, 1.1, 1, 2))
      if (model === 'qwen3-base') {
        if (!transcript) args.push('--request-option', 'x_vector_only_mode=true')
      } else if (model === 'qwen3-custom') {
        const speaker = options.nativeSpeaker || 'vivian'
        if (!qwenSpeakers.has(speaker)) throw new Error(localize(options)('Неизвестный голос Qwen3', 'Unknown Qwen3 speaker'))
        args.push('--voice-id', speaker)
        if (instruction) args.push('--instruct', instruction)
      } else {
        args.push('--instruct', instruction || 'A calm female audiobook narrator with clear diction and natural pauses.')
      }
    }
  }
  return { args, prefix }
}

function filters({ rate, pitch, volume }: SpeechOptions) {
  const clamp = (n: number) => Number.isFinite(n) ? Math.min(2, Math.max(0.5, n)) : 1
  const factor = clamp(1 + parseFloat(rate || '0') / 100)
  const tone = clamp(Number(pitch))
  const gain = clamp(Number(volume))
  // Split tempo changes to stay inside FFmpeg's high-quality range of 0.5–2.
  return ['aresample=48000', 'asetrate=' + Math.round(48000 * tone), 'aresample=48000',
    'atempo=' + (1 / tone), 'atempo=' + factor, 'volume=' + gain].join(',')
}

async function render(provider: NativeProvider, text: string, output: string | null, options: SpeechOptions,
  signal: AbortSignal, progress?: Progress) {
  signal.throwIfAborted()
  const tr = localize(options)
  const chunks = nativeChunks(text).filter(line => spokenText(line))
  if (!chunks.length) throw new Error(tr('Введите текст для озвучки', 'Enter text to synthesize'))
  if (!output && chunks.length > 10) throw new Error(tr('Слишком длинная проба', 'Preview text too long'))
  const mode = options.nativeMode ?? (options.customVoiceId ? 'clone' : undefined)
  const model = modelFor(provider, mode)
  const durationError = tr('Выберите образец длительностью от 3 до 30 секунд', 'Select a voice sample of 3 to 30 seconds')
  let transcript: string | undefined
  let voice: string | undefined
  let legacyClip = false
  if (mode === 'clone') {
    const id = options.customVoiceId
    const profile = id && /^[\w-]+$/.test(id) && (await loadCustomVoices()).find(v => v.id === id)
    if (!profile || !existsSync(getCustomVoiceAudioPath(profile.id))) {
      throw new Error(tr('Выберите доступный образец голоса', 'Select an available voice sample'))
    }
    legacyClip = options.nativeLegacyClip === true && profile.duration > 30 && profile.duration <= 60
    if (!Number.isFinite(profile.duration) || profile.duration < 3 || (profile.duration > 30 && !legacyClip)) {
      throw new Error(durationError)
    }
    voice = profile.id
    transcript = spokenText(options.nativeReferenceText || '').replace(/\0/g, '')
    if (transcript.length > 4000) throw new Error(tr('Слишком длинная расшифровка', 'Transcript too long'))
  }
  if (!isAudioInstalled(model)) throw new Error(tr('Установите модель ', 'Install model ') + model)
  if (!existsSync(getFfmpegExecutable())) throw new Error(tr('Установите FFmpeg', 'Install FFmpeg first'))
  progress?.(0, tr('Выбор устройства', 'Selecting device'))
  const { devices, recommended } = await getNativeStatus()
  signal.throwIfAborted()
  const auto = !options.nativeDevice || options.nativeDevice === 'auto'
  let device = auto ? recommended : options.nativeDevice!
  if (!devices.some(d => d.id === device)) throw new Error(tr('Устройство недоступно', 'Selected device is unavailable'))
  const label = () => devices.find(d => d.id === device)?.name || device
  const percent = (count: number) => Math.round(98 * count / chunks.length)
  const parent = output ? path.dirname(output) : os.tmpdir()
  await mkdir(parent, { recursive: true })
  const temp = await mkdtemp(path.join(parent, '.voicecraft-'))
  try {
    if (voice) {
      progress?.(0, tr('Подготовка образца', 'Preparing voice sample'))
      // Only shorten legacy recordings when the UI explicitly shows the excerpt length.
      await run(getFfmpegExecutable(), ['-nostdin', '-v', 'error', '-i', getCustomVoiceAudioPath(voice),
        ...(legacyClip ? ['-t', '12'] : []),
        '-map_metadata', '-1', '-bitexact', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', 'reference.wav'], temp, signal)
      const size = (await stat(path.join(temp, 'reference.wav'))).size
      // FFmpeg bitexact mono 16-bit PCM has a 44-byte WAV header. Verify the
      // decoded length as well as the profile's rounded duration.
      const duration = (size - 44) / (24000 * 2)
      if (duration < 3 || duration > 30) throw new Error(durationError)
    }
    // Text-only runs can choose a new narrator on every line, even with a fixed seed.
    // Bootstrap the reference from the first line once and reuse it across book parts.
    const anchor = !voice && provider !== 'qwen3' && chunks.length > 1
    const batch = async (lines: string[], start: number, referenceText?: string) => {
      signal.throwIfAborted()
      const { args, prefix } = settings(provider, model, options, referenceText)
      const input = lines.map(line => provider === 'higgs' ? higgsLine(line, options.nativeEmotion) : prefix + line)
      await writeFile(path.join(temp, 'input.txt'), input.join('\n') + '\n')
      const wavs = lines.map((_, i) => 'line_' + (i + 1) + '.wav')
      const generate = async () => {
        progress?.(percent(start), tr('Загрузка модели', 'Loading model') + ' · ' + model + ' · ' + label())
        const adapter = device === 'cpu' ? ['--backend', 'cpu'] : ['--backend', 'vulkan', '--device-name', device]
        let reported = -1
        const report = (count: number) => {
          if (signal.aborted || count <= reported || count > lines.length) return
          reported = count
          const current = Math.min(start + count + 1, start + lines.length)
          progress?.(percent(start + count), tr('Синтез', 'Synthesizing') + ' · ' + current + '/' + chunks.length + ' · ' + label())
        }
        await run(getAudioCppPath(), [...args, ...adapter, '--batch-text-file', 'input.txt', '--out-dir', '.',
          '--log', '--load-progress', '1'], temp, signal, line => {
          if (line.endsWith('runtime.load.phase loaded')) report(0)
          const written = /^audio_out=.*\bline_(\d+)\.wav$/.exec(line)
          if (written) report(Number(written[1]))
        })
        for (const name of wavs) {
          if ((await stat(path.join(temp, name))).size <= 44) throw new Error('Empty audio: ' + name)
        }
        report(lines.length)
      }
      try {
        await generate()
      } catch (err) {
        if (signal.aborted || !auto || device === 'cpu') throw err
        console.warn('Vulkan synthesis failed, retrying on CPU', err)
        progress?.(percent(start), tr('Ошибка GPU. Переход на CPU', 'GPU failed. Switching to CPU'))
        await Promise.all(wavs.map(name => rm(path.join(temp, name), { force: true })))
        device = 'cpu'
        await generate()
      }
      return wavs
    }

    let firstFile = 'reference.wav'
    if (anchor) {
      await batch([chunks[0]], 0)
      const source = path.join(temp, 'line_1.wav')
      // VoxCPM2 writes mono PCM16 at 48 kHz. A slow opening can exceed the
      // encoder limit. Keep the whole line in the book and clone only its timbre.
      if (provider === 'voxcpm2' && (await stat(source)).size > 44 + 30 * 48000 * 2) {
        firstFile = 'opening.wav'
        await rename(source, path.join(temp, firstFile))
        await run(getFfmpegExecutable(), ['-nostdin', '-v', 'error', '-i', firstFile, '-t', '12',
          '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', 'reference.wav'], temp, signal)
        transcript = ''
      } else {
        await rename(source, path.join(temp, firstFile))
        transcript = spokenText(chunks[0])
      }
    }
    const perPart = 100
    const parts = Math.ceil(chunks.length / perPart)
    for (let start = 0; start < chunks.length; start += perPart) {
      const part = start / perPart + 1
      const includeFirst = anchor && start === 0
      const from = includeFirst ? 1 : start
      const wavs = await batch(chunks.slice(from, start + perPart), from, transcript)
      const files = includeFirst ? [firstFile, ...wavs] : wavs
      await writeFile(path.join(temp, 'files.txt'), files.map(file => 'file ' + file).join('\n') + '\n')
      const stage = output ? tr('Кодирование MP3', 'Encoding MP3') : tr('Подготовка пробы', 'Preparing preview')
      progress?.(percent(start + files.length), stage + (parts > 1 ? ' · ' + part + '/' + parts : ''))
      const encoded = output ? 'part.mp3' : 'preview.wav'
      const codec = output ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'pcm_s16le']
      const concat = ['-nostdin', '-v', 'error', '-xerror', '-f', 'concat', '-i', 'files.txt']
      await run(getFfmpegExecutable(), [...concat, '-af', filters(options), ...codec, encoded], temp, signal)
      signal.throwIfAborted()
      const result = path.join(temp, encoded)
      if (!output) {
        // Never feed the preview's pitch, speed or gain back into the voice
        // library. Concatenate multi-line PCM packets without re-encoding.
        const raw = files.length === 1 ? files[0] : 'raw.wav'
        if (files.length > 1) await run(getFfmpegExecutable(), [...concat, '-c:a', 'copy', raw], temp, signal)
        const wav = await readFile(path.join(temp, raw))
        const audio = await readFile(result, 'base64')
        signal.throwIfAborted()
        lastReference = { wav, transcript: spokenText(text) }
        progress?.(100, tr('Проба готова', 'Preview ready'))
        return 'data:audio/wav;base64,' + audio
      }
      const target = parts === 1 ? output : path.join(parent, path.parse(output).name + '_part' + part + '.mp3')
      await rename(result, target)
      await Promise.all(wavs.map(name => rm(path.join(temp, name), { force: true })))
    }
    progress?.(100, tr('MP3 готов', 'MP3 ready') + ' · ' + label())
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function synthesizeNative(provider: NativeProvider, text: string, output: string | null,
  options: SpeechOptions, progress?: Progress) {
  if (active) throw new Error(localize(options)('Синтез уже запущен', 'Another synthesis is running'))
  if (!output) lastReference = undefined
  const abort = new AbortController()
  const result = Promise.resolve().then(() => render(provider, text, output, options, abort.signal, progress))
  active = { purpose: output ? 'conversion' : 'preview', abort, done: result.then(() => {}, () => {}) }
  try {
    return await result
  } finally {
    active = undefined
  }
}
