import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  audioModels, getAudioCppPath, getModelPath, isAudioInstalled, isNativeProvider, NativeProvider
} from '../setup/audioCpp'
import { getCustomVoiceAudioPath, loadCustomVoices } from './customVoices'
import { getFfmpegExecutable } from './utils'
import type { SpeechOptions } from './types'

const supported = process.platform === 'win32' && process.arch === 'x64'
export const nativeProviders: { id: NativeProvider; name: string; requiresSetup: boolean }[] = supported ? [
  { id: 'voxcpm2', name: 'VoxCPM2', requiresSetup: true },
  { id: 'higgs', name: 'Higgs Audio v3 TTS', requiresSetup: true },
  { id: 'qwen3', name: 'Qwen3-TTS VoiceDesign', requiresSetup: true }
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
  const installed = {
    voxcpm2: isAudioInstalled('voxcpm2'), higgs: isAudioInstalled('higgs'), qwen3: isAudioInstalled('qwen3')
  }
  const sizes = {
    voxcpm2: audioModels.voxcpm2.size, higgs: audioModels.higgs.size, qwen3: audioModels.qwen3.size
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
  return { supported, installed, sizes, ...devices }
}

export type NativeStatus = Awaited<ReturnType<typeof getNativeStatus>>

// Preserve trailing text without punctuation and never turn user input into CLI flags.
export function nativeChunks(text: string, limit = 220): string[] {
  const lines: string[] = []
  let rest = text.replace(/\s+/gu, ' ').trim()
  while (rest.length > limit) {
    const prefix = rest.slice(0, limit + 1)
    const stop = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('! '), prefix.lastIndexOf('? '))
    let cut = stop >= 35 ? stop + 1 : prefix.lastIndexOf(' ')
    if (cut < 1) cut = /[\uD800-\uDBFF]/.test(rest[limit - 1]) ? limit - 1 : limit
    lines.push(rest.slice(0, cut))
    rest = rest.slice(cut).trimStart()
  }
  if (rest) lines.push(rest)
  return lines
}

type Purpose = 'preview' | 'conversion'
type Progress = (percent: number, status: string) => void
let active: { purpose: Purpose; abort: AbortController; done: Promise<void> } | undefined

export function abortNative(purpose?: Purpose) {
  if (active && (!purpose || active.purpose === purpose)) {
    active.abort.abort()
    return active.done
  }
}

function run(exe: string, args: string[], cwd: string, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    const kill = () => { child.kill() }
    signal.addEventListener('abort', kill, { once: true })
    let errors = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', data => { errors = (errors + data).slice(-1800) })
    child.on('error', reject)
    child.on('close', code => {
      signal.removeEventListener('abort', kill)
      if (signal.aborted) reject(new Error('Cancelled'))
      else if (code !== 0) reject(new Error(path.basename(exe) + ' (' + code + ') ' + errors.trim()))
      else resolve()
    })
  })
}

function settings(provider: NativeProvider, options: SpeechOptions, reference: boolean) {
  const family = { voxcpm2: 'voxcpm2', higgs: 'higgs_audio_tts', qwen3: 'qwen3_tts' }[provider]
  const task = reference ? 'clon' : provider === 'qwen3' ? 'vdes' : 'tts'
  const args = ['--model', getModelPath(provider), '--family', family, '--task', task, '--seed', '136']
  if (reference) args.push('--voice-ref', 'reference.wav')
  const instruction = options.nativeInstruction?.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 500)
  if (provider === 'voxcpm2') {
    args.push('--session-option', 'weight_type=native', '--session-option', 'audiovae_weight_type=native',
      '--num-inference-steps', '10')
  } else if (provider === 'qwen3') {
    args.push('--language', options.language?.startsWith('en') ? 'English' : 'Russian',
      '--instruct', instruction || 'A calm female audiobook narrator with clear diction and natural pauses.',
      '--temperature', '0.65', '--top-k', '25', '--repetition-penalty', '1.1')
  }
  const prefix = provider === 'voxcpm2' && (instruction || !reference)
    ? '(' + (instruction || 'A warm female audiobook narrator, natural and clear') + ')' : ''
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
  const chunks = nativeChunks(text)
  if (!chunks.length) throw new Error('Empty text')
  if (!output && chunks.length > 10) throw new Error('Preview text too long')
  if (!isAudioInstalled(provider)) throw new Error('Install ' + provider + ' first')
  if (!existsSync(getFfmpegExecutable())) throw new Error('Install FFmpeg first')
  const { devices, recommended } = await getNativeStatus()
  const auto = !options.nativeDevice || options.nativeDevice === 'auto'
  let device = auto ? recommended : options.nativeDevice!
  if (!devices.some(d => d.id === device)) throw new Error('Selected device is unavailable')
  const parent = output ? path.dirname(output) : os.tmpdir()
  await mkdir(parent, { recursive: true })
  const temp = await mkdtemp(path.join(parent, '.voicecraft-'))
  try {
    const voice = options.customVoiceId
    if (voice) {
      if (provider === 'qwen3' || !/^[\w-]+$/.test(voice) || !(await loadCustomVoices()).some(v => v.id === voice)) {
        throw new Error('Invalid voice profile')
      }
      await run(getFfmpegExecutable(), ['-nostdin', '-v', 'error', '-i', getCustomVoiceAudioPath(voice),
        '-t', '12', '-ar', '24000', '-ac', '1', 'reference.wav'], temp, signal)
    }
    // Text-only runs can choose a new narrator on every line, even with a fixed seed.
    // Bootstrap the reference from the first line once and reuse it across book parts.
    const anchor = !voice && provider !== 'qwen3' && chunks.length > 1
    const batch = async (lines: string[], start: number, reference: boolean) => {
      signal.throwIfAborted()
      const { args, prefix } = settings(provider, options, reference)
      if (anchor && reference) {
        args.push('--reference-text', chunks[0])
        if (provider === 'voxcpm2') args.push('--request-option', 'ultimate_clone=true')
      }
      await writeFile(path.join(temp, 'input.txt'), lines.map(line => prefix + line).join('\n') + '\n')
      const wavs = lines.map((_, i) => 'line_' + (i + 1) + '.wav')
      const report = (count: number) => progress?.(Math.round(98 * (start + count) / chunks.length),
        provider + ' · ' + device + ' · ' + (start + count) + '/' + chunks.length)
      const generate = async () => {
        report(0)
        const adapter = device === 'cpu' ? ['--backend', 'cpu'] : ['--backend', 'vulkan', '--device-name', device]
        let running = true
        const timer = setInterval(async () => {
          const files = await readdir(temp).catch(() => [] as string[])
          if (running && !signal.aborted) report(files.filter(f => /^line_\d+\.wav$/.test(f)).length)
        }, 1500)
        try {
          await run(getAudioCppPath(), [...args, ...adapter, '--batch-text-file', 'input.txt', '--out-dir', '.'], temp, signal)
          for (const name of wavs) {
            if ((await stat(path.join(temp, name))).size <= 44) throw new Error('Empty audio: ' + name)
          }
        } finally {
          running = false
          clearInterval(timer)
        }
      }
      try {
        await generate()
      } catch (err) {
        if (signal.aborted || !auto || device === 'cpu') throw err
        console.warn('Vulkan synthesis failed, retrying on CPU', err)
        await Promise.all(wavs.map(name => rm(path.join(temp, name), { force: true })))
        device = 'cpu'
        await generate()
      }
      return wavs
    }

    if (anchor) {
      await batch([chunks[0]], 0, false)
      await rename(path.join(temp, 'line_1.wav'), path.join(temp, 'reference.wav'))
    }
    const perPart = 100
    const parts = Math.ceil(chunks.length / perPart)
    for (let start = 0; start < chunks.length; start += perPart) {
      const part = start / perPart + 1
      const includeFirst = anchor && start === 0
      const from = includeFirst ? 1 : start
      const wavs = await batch(chunks.slice(from, start + perPart), from, !!voice || anchor)
      const files = includeFirst ? ['reference.wav', ...wavs] : wavs
      await writeFile(path.join(temp, 'files.txt'), files.map(file => 'file ' + file).join('\n') + '\n')
      const encoded = output ? 'part.mp3' : 'preview.wav'
      const codec = output ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'pcm_s16le']
      await run(getFfmpegExecutable(), ['-nostdin', '-v', 'error', '-xerror', '-f', 'concat', '-i', 'files.txt',
        '-af', filters(options), ...codec, encoded], temp, signal)
      signal.throwIfAborted()
      const result = path.join(temp, encoded)
      if (!output) return 'data:audio/wav;base64,' + await readFile(result, 'base64')
      const target = parts === 1 ? output : path.join(parent, path.parse(output).name + '_part' + part + '.mp3')
      await rename(result, target)
      await Promise.all(wavs.map(name => rm(path.join(temp, name), { force: true })))
    }
    progress?.(100, provider + ' · ' + device + ' · MP3')
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function synthesizeNative(provider: NativeProvider, text: string, output: string | null,
  options: SpeechOptions, progress?: Progress) {
  if (active) throw new Error('Another synthesis is running')
  const abort = new AbortController()
  const result = render(provider, text, output, options, abort.signal, progress)
  active = { purpose: output ? 'conversion' : 'preview', abort, done: result.then(() => {}, () => {}) }
  try {
    return await result
  } finally {
    active = undefined
  }
}
