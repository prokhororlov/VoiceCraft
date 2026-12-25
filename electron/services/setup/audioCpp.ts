import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdtemp, rename, rm, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { downloadAudioAsset, type AudioAsset } from './audioDownloads'
import { getResourcesPath } from './paths'
import type { SetupProgress } from './types'

const runtimeName = 'audio-v0.9.9-bin-windows-x64-vulkan-portable.zip'
const runtime: AudioAsset = {
  filename: runtimeName,
  url: `https://github.com/0xShug0/audio.cpp/releases/download/v0.9.9/${runtimeName}`,
  size: 59_411_087,
  sha256: '99e8a05111441e504b9c3df7a4f8c4a3d79abc3fd2c4ea14e50d09e11718295f'
}

const weights = 'https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/b0cc520b36ebcf0434a97184224a670677379895'

function model(remote: string, size: number, sha256: string): AudioAsset {
  return { filename: path.posix.basename(remote), url: `${weights}/${remote}`, size, sha256 }
}

export type NativeProvider = 'voxcpm2' | 'higgs' | 'qwen3'
export type AudioModelId = NativeProvider | 'qwen3-base' | 'qwen3-custom'

export const audioModels: Record<AudioModelId, AudioAsset> = {
  voxcpm2: model('VoxCPM2-GGUF/voxcpm2-orig.gguf', 4_960_723_200,
    '30dfeb1f74a8d7efb893ae625f3c4ec9651b2dd8c22d5e40dc08ced2aa9cac89'),
  higgs: model('Higgs-Audio-v3-TTS-4B-GGUF/higgs-audio-v3-tts-4b-q8_0.gguf', 5_095_359_136,
    'cfa5cc01adcd199dfcf1baf0f610aa474cda83418fd1802aa6defa82d956a0e4'),
  qwen3: model('Qwen3-TTS-12Hz-1.7B-VoiceDesign-GGUF/qwen3-tts-12hz-1.7b-voicedesign-bf16.gguf', 4_179_100_352,
    'f12c79e8c492f006b04f5ba823bebe512c9d46e13a7837081f1d34803b4bac0e'),
  'qwen3-base': model('Qwen3-TTS-12Hz-1.7B-Base-GGUF/qwen3-tts-12hz-1.7b-base-q8_0_v2.gguf', 2_695_186_240,
    '92641a8022d521efd79a5db45e952589b3f2b781680f9abfcf26f075d37b86c6'),
  'qwen3-custom': model('Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf', 2_817_055_200,
    'c8ac3f94b6e73f137c0e7ecc9270bc8faec7a476ff799b87e48844d1d0987ac3')
}

export function isNativeProvider(value: unknown): value is NativeProvider {
  return value === 'voxcpm2' || value === 'higgs' || value === 'qwen3'
}

export function isAudioModelId(value: unknown): value is AudioModelId {
  return isNativeProvider(value) || value === 'qwen3-base' || value === 'qwen3-custom'
}

const supported = process.platform === 'win32' && process.arch === 'x64'
const root = () => path.join(getResourcesPath(), 'audio-cpp')
const runtimeDir = () => path.join(root(), 'runtime')
const executable = 'audiocpp_cli.exe'

export function getAudioCppPath(): string {
  return path.join(runtimeDir(), executable)
}

export function getAudioModelsDir(): string {
  return path.join(root(), 'models')
}

export function getModelPath(id: AudioModelId): string {
  if (!isAudioModelId(id)) throw new Error('Unknown audio.cpp model')
  return path.join(getAudioModelsDir(), audioModels[id].filename)
}

function checkModelDirectory() {
  // The shared resources root may itself be relocated to another drive.
  // Forbid redirects below that root, where this installer owns the files.
  const resources = statSync(getResourcesPath(), { throwIfNoEntry: false })
  if (resources && !resources.isDirectory()) throw new Error('Invalid resources directory')
  for (const dir of [root(), getAudioModelsDir()]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw new Error('Invalid audio.cpp model directory')
  }
}

// Keep startup checks cheap. Receipts are written only after verifying the pinned SHA-256.
function fingerprint(file: string, size?: number) {
  const stat = lstatSync(file)
  if (!stat.isFile() || !stat.size || (size && stat.size !== size)) throw new Error('Invalid audio.cpp file')
  return [stat.size, stat.mtimeMs]
}

function runtimeReceipt(dir: string) {
  const dlls = readdirSync(dir).filter(name => name.endsWith('.dll')).sort()
  for (const required of ['ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'ggml-vulkan.dll']) {
    if (!dlls.includes(required)) throw new Error(`Missing audio.cpp library (${required})`)
  }
  const files = [executable, ...dlls, 'model_specs/voxcpm2.json', 'model_specs/higgs_audio_tts.json', 'model_specs/qwen3_tts.json']
  return JSON.stringify([runtime.sha256, files.map(name => [name, ...fingerprint(path.join(dir, name))])])
}

function modelReceipt(file: string, asset: AudioAsset) {
  return JSON.stringify([asset.sha256, ...fingerprint(file, asset.size)])
}

function matchesReceipt(file: string, asset: AudioAsset) {
  const receipt = file + '.verified'
  const stat = lstatSync(receipt, { throwIfNoEntry: false })
  return stat?.isFile() && stat.size <= 512 && readFileSync(receipt, 'utf8') === modelReceipt(file, asset)
}

function runtimeInstalled() {
  const dir = runtimeDir()
  try {
    return readFileSync(path.join(dir, '.verified'), 'utf8') === runtimeReceipt(dir)
  } catch {
    return false
  }
}

export function isAudioInstalled(id: AudioModelId): boolean {
  if (!supported || !isAudioModelId(id)) return false
  try {
    checkModelDirectory()
    return !!matchesReceipt(getModelPath(id), audioModels[id]) && runtimeInstalled()
  } catch {
    return false
  }
}

async function extractRuntime(zip: string, signal: AbortSignal) {
  const stage = await mkdtemp(path.join(root(), 'runtime-'))
  const target = runtimeDir()
  const previous = stage + '.old'
  try {
    // The pinned portable ZIP is flat. Windows ships bsdtar with ZIP support.
    const tar = path.join(process.env.SystemRoot!, 'System32', 'tar.exe')
    await promisify(execFile)(tar, ['-xf', zip, '-C', stage, executable, '*.dll', 'model_specs', 'LICENSE'],
      { windowsHide: true, signal })
    await writeFile(path.join(stage, '.verified'), runtimeReceipt(stage))
    signal.throwIfAborted()
    if (existsSync(target)) await rename(target, previous)
    try {
      await rename(stage, target)
    } catch (error) {
      if (existsSync(previous)) await rename(previous, target)
      throw error
    }
    await rm(previous, { force: true, recursive: true })
  } finally {
    await rm(stage, { force: true, recursive: true, maxRetries: 3 })
  }
}

// All models share one runtime. An interrupted install must finish closing its
// streams before a later install, reinstall or removal can touch the same files.
let operation: symbol | undefined

function beginOperation(id: AudioModelId) {
  if (!supported) throw new Error('audio.cpp requires Windows x64')
  if (!isAudioModelId(id)) throw new Error('Unknown audio.cpp model')
  if (operation) throw new Error('audio.cpp model operation already running')
  checkModelDirectory()
  const token = Symbol(id)
  operation = token
  return () => { if (operation === token) operation = undefined }
}

export async function removeAudioModel(id: AudioModelId): Promise<void> {
  const release = beginOperation(id)
  try {
    const file = getModelPath(id)
    const part = file + '.part'
    const pending = lstatSync(part, { throwIfNoEntry: false })
    if (pending && (!pending.isFile() || pending.nlink !== 1)) throw new Error('Invalid partial download')
    // Never delete a replacement, a manually copied file or any other model.
    if (lstatSync(file, { throwIfNoEntry: false })) {
      if (!matchesReceipt(file, audioModels[id])) throw new Error('Model does not match installation receipt')
      await unlink(file)
      await unlink(file + '.verified')
    }
    if (pending) await unlink(part)
  } finally {
    release()
  }
}

export async function installAudio(
  id: AudioModelId, onProgress: (progress: SetupProgress) => void, signal: AbortSignal, reinstall = false
): Promise<void> {
  signal.throwIfAborted()
  const release = beginOperation(id)
  const asset = audioModels[id]
  const report = (progress: number, details: string) => onProgress({ stage: id, progress, details })
  function progressFor(file: AudioAsset, start: number, end: number) {
    let updated = 0
    return (bytes: number, verifying: boolean) => {
      if (!verifying && Date.now() - updated < 200) return
      updated = Date.now()
      const progress = start + Math.floor(bytes / file.size * (end - start))
      const details = verifying ? 'SHA-256' : `${Math.floor(bytes / 1048576)} / ${Math.ceil(file.size / 1048576)} MiB`
      report(progress, `${file.filename} · ${details}`)
    }
  }
  try {
    if (!runtimeInstalled()) {
      const zip = path.join(root(), runtime.filename)
      await downloadAudioAsset(runtime, zip, progressFor(runtime, 0, 3), signal)
      report(4, 'audio.cpp · Vulkan / CPU')
      await extractRuntime(zip, signal)
      await rm(zip, { force: true })
    }
    const file = getModelPath(id)
    // A reinstall downloads into the same resumable .part file. Until its
    // SHA-256 matches, the old GGUF and its receipt remain usable.
    await downloadAudioAsset(asset, file, progressFor(asset, 5, 99), signal, reinstall)
    const receipt = file + '.verified'
    const temporary = receipt + '.' + randomUUID()
    try {
      await writeFile(temporary, modelReceipt(file, asset), { flag: 'wx' })
      await rename(temporary, receipt)
    } finally {
      await rm(temporary, { force: true })
    }
    report(100, asset.filename)
  } finally {
    release()
  }
}
