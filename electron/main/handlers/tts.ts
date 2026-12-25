import { ipcMain, dialog, shell } from 'electron'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'path'
import {
  convertToSpeech,
  getVoicesForLanguage,
  previewVoice,
  abortPreview,
  getAvailableProviders,
  startTTSServer,
  stopTTSServer,
  getTTSServerStatus,
  loadTTSModel,
  unloadTTSModel,
  setPreferredDevice,
  cleanupTempAudio
} from '../../services/tts'
import {
  loadCustomVoices,
  addNativeSample,
  getCustomVoiceAudioPath,
  addCustomVoice,
  updateCustomVoice,
  deleteCustomVoice,
  validateAudioFile
} from '../../services/tts/customVoices'
import { getMainWindow } from '../window'
import { installAudio, isAudioModelId, removeAudioModel, getAudioModelsDir } from '../../services/setup/audioCpp'
import { abortNative, getNativeStatus, getLastNativeReference, isNativeBusy, nativeVoice } from '../../services/tts/native'
import type { SpeechOptions } from '../../services/tts/types'

let conversionAborted = false
let lastConversionOutputPath: string | null = null
let installation: { controller: AbortController; done: Promise<void> } | undefined

export async function cancelNativeInstall() {
  installation?.controller.abort()
  await installation?.done.catch(() => {})
}

export function registerTTSHandlers() {
  ipcMain.handle('native-status', getNativeStatus)
  ipcMain.handle('native-install', async (event, provider: unknown, reinstall: unknown) => {
    if (!isAudioModelId(provider)) return { success: false, error: 'Unknown model' }
    if (installation || isNativeBusy()) return { success: false, error: 'Model is busy' }
    const controller = new AbortController()
    const done = installAudio(provider, p => {
      if (!event.sender.isDestroyed()) event.sender.send('native-progress', p)
    }, controller.signal, reinstall === true)
    installation = { controller, done }
    try {
      await done
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    } finally {
      installation = undefined
    }
  })
  ipcMain.handle('native-cancel-install', cancelNativeInstall)
  ipcMain.handle('native-remove', async (_event, id: unknown) => {
    if (!isAudioModelId(id)) return { success: false, error: 'Unknown model' }
    if (installation || isNativeBusy()) return { success: false, error: 'Model is busy' }
    try {
      await removeAudioModel(id)
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })
  ipcMain.handle('native-folder', async () => {
    const dir = getAudioModelsDir()
    await mkdir(dir, { recursive: true })
    return shell.openPath(dir)
  })
  ipcMain.handle('native-save-sample', async (_event, name: string) => {
    const sample = getLastNativeReference()
    if (!sample || isNativeBusy()) return { success: false, error: 'No completed sample' }
    return addNativeSample(sample.wav, sample.transcript, name)
  })
  ipcMain.handle('voice-sample', async (_event, id: string) => {
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || !(await loadCustomVoices()).some(v => v.id === id)) {
      throw new Error('Unknown voice')
    }
    return 'data:audio/wav;base64,' + await readFile(getCustomVoiceAudioPath(id), 'base64')
  })

  ipcMain.handle('get-voices', async (_event, language: string) => {
    try {
      const voices = await getVoicesForLanguage(language)
      return { success: true, voices }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  ipcMain.handle('get-available-providers', () => {
    return getAvailableProviders()
  })

  ipcMain.handle('convert-to-speech', async (
    event,
    text: string,
    voice: string,
    outputPath: string,
    options: SpeechOptions
  ) => {
    if (installation && nativeVoice(voice)) return { success: false, error: 'Model installation in progress' }
    conversionAborted = false

    // Cleanup temp from previous conversion before starting new one
    if (lastConversionOutputPath) {
      cleanupTempAudio(path.dirname(lastConversionOutputPath))
    }
    lastConversionOutputPath = outputPath

    try {
      await convertToSpeech(
        text,
        voice,
        outputPath,
        options,
        (progress: number, status: string) => {
          if (!conversionAborted && !event.sender.isDestroyed()) {
            event.sender.send('conversion-progress', { progress, status })
          }
        },
        () => conversionAborted
      )
      return { success: true }
    } catch (error) {
      // Cleanup on error
      cleanupTempAudio(path.dirname(outputPath))
      if (conversionAborted) {
        return { success: false, error: 'Conversion cancelled' }
      }
      return { success: false, error: (error as Error).message }
    }
  })

  ipcMain.handle('abort-conversion', async () => {
    conversionAborted = true
    await abortNative('conversion')
    // Cleanup temp files on abort
    if (lastConversionOutputPath) {
      cleanupTempAudio(path.dirname(lastConversionOutputPath))
    }
    return { success: true }
  })

  ipcMain.handle('preview-voice', async (event, text: string, voiceShortName: string, options: SpeechOptions = {}) => {
    if (installation && nativeVoice(voiceShortName)) return { success: false, error: 'Model installation in progress' }
    return await previewVoice(text, voiceShortName, options, (_percent, status) => {
      if (!event.sender.isDestroyed()) event.sender.send('preview-progress', status)
    })
  })

  ipcMain.handle('abort-preview', () => {
    abortPreview()
    return { success: true }
  })

  // TTS Server handlers
  ipcMain.handle('tts-server-start', async () => {
    try {
      await startTTSServer()
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  ipcMain.handle('tts-server-stop', async () => {
    try {
      await stopTTSServer()
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  ipcMain.handle('tts-server-status', async () => {
    return getTTSServerStatus()
  })

  ipcMain.handle('tts-model-load', async (_event, engine: 'silero' | 'coqui' | 'bark', language?: string) => {
    return loadTTSModel(engine, language)
  })

  ipcMain.handle('tts-model-unload', async (_event, engine: 'silero' | 'coqui' | 'bark' | 'all', language?: string) => {
    return unloadTTSModel(engine, language)
  })

  ipcMain.handle('tts-set-device', async (_event, device: string) => {
    return setPreferredDevice(device)
  })

  // Custom Voices handlers
  ipcMain.handle('get-custom-voices', async () => {
    return loadCustomVoices()
  })

  ipcMain.handle('add-custom-voice', async (_event, filePath: string, name: string) => {
    return addCustomVoice(filePath, name)
  })

  ipcMain.handle('update-custom-voice', async (_event, id: string, updates: { name?: string; newFilePath?: string }) => {
    return updateCustomVoice(id, updates)
  })

  ipcMain.handle('delete-custom-voice', async (_event, id: string) => {
    return deleteCustomVoice(id)
  })

  ipcMain.handle('validate-audio-file', async (_event, filePath: string) => {
    return validateAudioFile(filePath)
  })

  ipcMain.handle('open-audio-file-dialog', async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) {
      return null
    }

    const result = await dialog.showOpenDialog(mainWindow, {
      filters: [
        { name: 'Audio Files', extensions: ['mp3', 'wav', 'wma', 'ogg', 'flac', 'amr', 'm4a', 'aiff', 'aac'] }
      ],
      properties: ['openFile']
    })

    return result.filePaths[0] || null
  })
}
