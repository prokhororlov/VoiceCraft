import { useEffect, useRef, useState } from 'react'
import { isNativeProvider, type CustomVoiceMetadata } from '@/types'
import {
  modelId, loadProfiles, storeKey, currentProfile, changeProfile, forgetRecording, defaultParams,
  type Preferences, type Mode,
} from './nativeProfiles'
import { useI18n } from '@/i18n'

type NativeStatus = Awaited<ReturnType<typeof window.electronAPI.getNativeStatus>>
type NativeProgress = Parameters<Parameters<typeof window.electronAPI.onNativeProgress>[0]>[0]

export function useNativeModel(selectedProvider: string, voices: CustomVoiceMetadata[]) {
  const { t, language } = useI18n()
  const provider = isNativeProvider(selectedProvider) ? selectedProvider : null
  const [profiles, setProfiles] = useState(() => loadProfiles(localStorage))
  useEffect(() => { localStorage.setItem(storeKey, JSON.stringify(profiles)) }, [profiles])
  const mode: Mode = provider ? profiles.selection[provider].mode : 'auto'
  const assetId = provider ? modelId(provider, mode) : null
  const sample = provider ? voices.find(v => v.id === profiles.selection[provider].voice) : undefined
  const legacyClip = mode === 'clone' && !!sample && sample.duration > 30 && sample.duration <= 60
  const prefs = provider ? currentProfile(profiles, provider, legacyClip ? '' : sample?.transcript ?? '',
    language === 'ru' ? 'Спокойный женский голос для аудиокниг. Чёткая дикция, естественные паузы.'
      : 'A calm female audiobook narrator with clear diction and natural pauses.') : null
  const [selectedDevice, setSelectedDevice] = useState(() => localStorage.getItem('voicecraft-native-device') || 'auto')
  const [status, setStatus] = useState<NativeStatus | null>(null)
  const [progress, setProgress] = useState<NativeProgress | null>(null)
  const [error, setError] = useState('')
  const [cancelled, setCancelled] = useState(false)
  const cancelRequested = useRef(false)
  const [revision, setRevision] = useState(0)
  const [removing, setRemoving] = useState(false)

  useEffect(() => {
    if (!provider) return
    let active = true
    setError('')
    setCancelled(false)
    window.electronAPI.getNativeStatus().then(result => {
      if (active) setStatus(result)
    }).catch(err => {
      if (active) {
        setStatus(null)
        setError(String(err))
      }
    })
    return () => { active = false }
  }, [provider, revision])

  const install = async (reinstall = false) => {
    if (!assetId || progress || removing) return
    setError('')
    setCancelled(false)
    cancelRequested.current = false
    setProgress({ stage: 'preparing', progress: 0, details: '' })
    const unsubscribe = window.electronAPI.onNativeProgress(data => {
      if (data.stage === assetId) setProgress(data)
    })
    try {
      const result = await window.electronAPI.installNativeModel(assetId, reinstall)
      if (result.success) {
        setStatus(null)
        setRevision(value => value + 1)
      } else if (!cancelRequested.current) {
        setError(result.error || t.setup.installationError)
      }
    } catch (err) {
      if (!cancelRequested.current) setError(String(err))
    } finally {
      unsubscribe()
      setProgress(null)
    }
  }

  const cancel = async () => {
    if (!progress || cancelRequested.current) return
    cancelRequested.current = true
    setCancelled(true)
    try {
      await window.electronAPI.cancelNativeInstall()
    } catch (err) {
      cancelRequested.current = false
      setCancelled(false)
      setError(String(err))
    }
  }

  const setDevice = (id: string) => {
    localStorage.setItem('voicecraft-native-device', id)
    setSelectedDevice(id)
  }
  const openFolder = async () => {
    try { setError(await window.electronAPI.openNativeFolder()) } catch (e) { setError(String(e)) }
  }
  const remove = async () => {
    if (!assetId || progress || removing) return
    setRemoving(true)
    setError('')
    try {
      const result = await window.electronAPI.removeNativeModel(assetId)
      if (result.success) {
        setStatus(null)
        setRevision(v => v + 1)
      } else setError(result.error || t.setup.installationError)
    } catch (e) { setError(String(e)) } finally { setRemoving(false) }
  }
  const update = (changes: Partial<Preferences>) => {
    if (provider) setProfiles(prev => changeProfile(prev, provider, changes))
  }
  const setMode = (mode: Mode) => {
    if (!provider || progress || removing) return
    setError('')
    setCancelled(false)
    setProfiles(prev => changeProfile(prev, provider, { mode }))
  }
  const useSample = (voice: CustomVoiceMetadata) => {
    if (!provider || !prefs) return
    const { pitch, rate, volume } = prefs
    setProfiles(prev => changeProfile(prev, provider, {
      mode: 'clone', voice: voice.id, pitch, rate, volume,
    }))
    setError('')
    setCancelled(false)
  }
  const resetParams = () => { if (provider) update(defaultParams(provider)) }
  const forgetVoice = (id: string, deleted: boolean) => {
    setProfiles(prev => forgetRecording(prev, id, deleted))
  }
  const device = selectedDevice === 'cpu' || status?.devices.some(d => d.id === selectedDevice)
    ? selectedDevice : 'auto'
  const ready = Boolean(assetId && status?.supported && status.installed[assetId] && !progress && !removing)
  const valid = ready && (mode !== 'design' || !!prefs?.instruction.trim()) &&
    (mode !== 'clone' || legacyClip || !!sample && sample.duration >= 3 && sample.duration <= 30)
  return {
    provider, assetId, mode, setMode, prefs, valid, legacyClip, useSample, forgetVoice, resetParams,
    status, ready, progress, error, cancelled, install, cancel, remove, removing, openFolder,
    refresh: () => setRevision(value => value + 1),
    device, setDevice, update,
  }
}
