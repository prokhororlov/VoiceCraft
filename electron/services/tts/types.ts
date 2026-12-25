import type { NativeProvider } from '../setup/audioCpp'

export type TTSProvider = 'rhvoice' | 'piper' | 'silero' | 'elevenlabs' | 'coqui' | 'bark' | NativeProvider

export interface SpeechOptions {
  rate?: string
  volume?: string | number
  sentencePause?: number
  pitch?: number
  timeStretch?: number
  customVoiceId?: string
  useRuaccent?: boolean
  language?: string
  interfaceLanguage?: string
  nativeDevice?: string
  nativeMode?: 'design' | 'auto' | 'clone' | 'preset'
  nativeInstruction?: string
  nativeReferenceText?: string
  nativeLegacyClip?: boolean
  nativeSpeaker?: string
  nativeEmotion?: string
  nativeParams?: {
    seed?: number
    temp?: number
    k?: number
    p?: number
    penalty?: number
    steps?: number
    guide?: number
    attempts?: number
  }
}

export interface VoiceInfo {
  name: string
  shortName: string
  gender: 'Male' | 'Female'
  locale: string
  provider: TTSProvider
  modelPath?: string // For Piper and Silero
  voiceId?: string // For ElevenLabs
  isInstalled?: boolean // For RHVoice and Piper
}

export interface AvailableDevice {
  id: string
  name: string
  available: boolean
  description: string
}

export interface TTSServerStatus {
  running: boolean
  silero: {
    ru_loaded: boolean
    en_loaded: boolean
  }
  coqui: {
    loaded: boolean
  }
  bark: {
    loaded: boolean
    backend?: string | null
    acoustic_backend?: string | null
    codec_backend?: string | null
  }
  memory_gb: number
  cpu_percent: number
  device: string
  backend: string
  gpu_name: string | null
  preferred_device: string
  available_devices: AvailableDevice[]
  ipex_available: boolean
}
