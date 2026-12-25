import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, rename, statfs, unlink } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'

export interface AudioAsset {
  url: string
  filename: string
  size: number
  sha256: string
}

type Report = (bytes: number, verifying: boolean) => void
class DownloadError extends Error {}

async function localSize(file: string) {
  const stat = await lstat(file).catch(err => {
    if (err.code !== 'ENOENT') throw err
  })
  if (stat && (!stat.isFile() || (file.endsWith('.part') && stat.nlink !== 1))) {
    throw new DownloadError('Invalid download path')
  }
  return stat?.size ?? 0
}

async function verify(file: string, asset: AudioAsset, report: Report, signal: AbortSignal) {
  const hash = createHash('sha256')
  report(asset.size, true)
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 1024 * 1024 })) {
    hash.update(chunk)
  }
  return hash.digest('hex') === asset.sha256
}

// Always resume from the pinned origin. A previously signed CDN redirect may have expired.
async function request(asset: AudioAsset, offset: number, signal: AbortSignal) {
  let url = new URL(asset.url)
  for (let redirects = 0; redirects <= 6; redirects++) {
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/(^|\.)(github\.com|githubusercontent\.com|huggingface\.co|hf\.co)$/.test(url.hostname)) {
      throw new DownloadError('Untrusted download redirect')
    }
    const response = await fetch(url, {
      redirect: 'manual', signal,
      headers: { 'Accept-Encoding': 'identity', ...(offset ? { Range: `bytes=${offset}-` } : {}) }
    })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    await response.body?.cancel()
    const next = response.headers.get('location')
    if (!next) throw new DownloadError('Missing download redirect')
    url = new URL(next, url)
  }
  throw new DownloadError('Too many download redirects')
}

async function transfer(asset: AudioAsset, part: string, offset: number, report: Report, signal: AbortSignal) {
  const idle = new AbortController()
  const timeout = setTimeout(() => idle.abort(), 90_000)
  const combined = AbortSignal.any([signal, idle.signal])
  try {
    const response = await request(asset, offset, combined)
    if (response.status === 416 && offset) {
      await unlink(part)
      return
    }
    if (![200, 206].includes(response.status) || !response.body) {
      if ([408, 429].includes(response.status) || response.status >= 500) throw new Error()
      throw new DownloadError(`HTTP ${response.status} (${asset.filename})`)
    }
    // Servers may ignore Range. In that case the full response replaces the partial file.
    if (response.status === 200) offset = 0
    else if (response.headers.get('content-range') !== `bytes ${offset}-${asset.size - 1}/${asset.size}`) {
      throw new DownloadError('Invalid download range')
    }
    const length = response.headers.get('content-length')
    if (length !== null && Number(length) !== asset.size - offset) {
      throw new DownloadError('Invalid download size')
    }
    let bytes = offset
    report(bytes, false)
    await pipeline(
      Readable.fromWeb(response.body),
      async function* (chunks) {
        for await (const chunk of chunks) {
          timeout.refresh()
          bytes += chunk.length
          if (bytes > asset.size) throw new DownloadError('Download exceeded expected size')
          report(bytes, false)
          yield chunk
        }
      },
      createWriteStream(part, { flags: offset ? 'a' : 'w' }),
      { signal: combined }
    )
  } finally {
    clearTimeout(timeout)
    idle.abort()
  }
}

export async function downloadAudioAsset(
  asset: AudioAsset, destination: string, report: Report, signal: AbortSignal, reinstall = false
): Promise<void> {
  signal.throwIfAborted()
  await mkdir(path.dirname(destination), { recursive: true })
  // Also validate files pre-populated for an offline installation.
  const size = await localSize(destination)
  if (!reinstall && size === asset.size && await verify(destination, asset, report, signal)) return

  const part = destination + '.part'
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted()
    let offset = await localSize(part)
    if (offset > asset.size) {
      await unlink(part)
      offset = 0
    }
    if (offset < asset.size) {
      // The old model stays on disk while a replacement is being verified.
      const { bavail, bsize } = await statfs(path.dirname(part))
      if (bavail * bsize < asset.size - offset) throw new DownloadError('ENOSPC')
      try {
        await transfer(asset, part, offset, report, signal)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof DownloadError) throw error
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOSPC' || code === 'EACCES' || code === 'EPERM') throw new DownloadError(code)
        // Never propagate request errors containing signed URLs.
      }
    }
    if (await localSize(part) === asset.size) {
      if (!await verify(part, asset, report, signal)) {
        await unlink(part)
        throw new DownloadError(`SHA-256 mismatch (${asset.filename})`)
      }
      signal.throwIfAborted()
      await rename(part, destination)
      return
    }
    if (attempt < 3) await delay(500 * 2 ** attempt, undefined, { signal })
  }
  throw new DownloadError(`Download interrupted (${asset.filename})`)
}
