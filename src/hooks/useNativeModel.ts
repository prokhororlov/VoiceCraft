import { useEffect, useRef, useState } from 'react'
import { isNativeProvider, type NativeProvider } from '@/types'
import { useI18n } from '@/i18n'

type NativeStatus = Awaited<ReturnType<typeof window.electronAPI.getNativeStatus>>
type NativeProgress = Parameters<Parameters<typeof window.electronAPI.onNativeProgress>[0]>[0]

function readPreferences(provider: NativeProvider) {
  const key = 'voicecraft-' + provider
  return {
    instruction: localStorage.getItem(key + '-instruction') ?? '',
    cloning: localStorage.getItem(key + '-cloning') === 'true',
    voice: localStorage.getItem(key + '-voice') ?? '',
  }
}

export function useNativeModel(selectedProvider: string) {
  const { t } = useI18n()
  const provider = isNativeProvider(selectedProvider) ? selectedProvider : null
  const [preferences, setPreferences] = useState(() => ({
    voxcpm2: readPreferences('voxcpm2'),
    higgs: readPreferences('higgs'),
    qwen3: readPreferences('qwen3'),
  }))
  const [selectedDevice, setSelectedDevice] = useState(() => localStorage.getItem('voicecraft-native-device') || 'auto')
  const [status, setStatus] = useState<NativeStatus | null>(null)
  const [progress, setProgress] = useState<NativeProgress | null>(null)
  const [error, setError] = useState('')
  const [cancelled, setCancelled] = useState(false)
  const cancelRequested = useRef(false)
  const [revision, setRevision] = useState(0)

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

  const install = async () => {
    if (!provider || progress) return
    setError('')
    setCancelled(false)
    cancelRequested.current = false
    setProgress({ stage: 'preparing', progress: 0, details: '' })
    const unsubscribe = window.electronAPI.onNativeProgress(data => {
      if (data.stage === provider) setProgress(data)
    })
    try {
      const result = await window.electronAPI.installNativeModel(provider)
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
  const update = (changes: Partial<ReturnType<typeof readPreferences>>) => {
    if (!provider) return
    for (const [field, value] of Object.entries(changes)) {
      localStorage.setItem('voicecraft-' + provider + '-' + field, String(value))
    }
    setPreferences(prev => ({ ...prev, [provider]: { ...prev[provider], ...changes } }))
  }
  const device = selectedDevice === 'cpu' || status?.devices.some(d => d.id === selectedDevice)
    ? selectedDevice : 'auto'
  const ready = Boolean(provider && status?.supported && status.installed[provider] && !progress)
  return {
    provider, status, ready, progress, error, cancelled, install, cancel,
    refresh: () => setRevision(value => value + 1),
    device, setDevice, update, prefs: provider ? preferences[provider] : null,
  }
}
