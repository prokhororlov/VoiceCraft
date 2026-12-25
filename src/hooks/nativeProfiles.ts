import type { AudioModelId, NativeProvider } from '@/types'

export type Mode = 'design' | 'clone' | 'preset' | 'auto'
export const modes: Record<NativeProvider, readonly Mode[]> = {
  qwen3: ['design', 'clone', 'preset'],
  voxcpm2: ['design', 'clone'],
  higgs: ['auto', 'clone'],
}

export function modelId(provider: NativeProvider, mode: Mode): AudioModelId {
  if (provider === 'qwen3' && mode === 'clone') return 'qwen3-base'
  if (provider === 'qwen3' && mode === 'preset') return 'qwen3-custom'
  return provider
}

export function defaultParams(provider: NativeProvider) {
  return {
    rate: 1, pitch: 1, volume: 1,
    seed: 136, temp: provider === 'higgs' ? 0.8 : 0.65, k: provider === 'higgs' ? 30 : 25,
    p: provider === 'higgs' ? 0.8 : 1, penalty: 1.1, steps: 10, guide: 2, attempts: 3,
  }
}

type Controls = ReturnType<typeof defaultParams> & {
  instruction: string
  referenceText: string
  emotion: string
}
type Selection = { mode: Mode; voice: string; speaker: string }
type ProfileStore = {
  selection: Record<NativeProvider, Selection>
  controls: Record<string, Partial<Controls>>
}
export type Preferences = Controls & Omit<Selection, 'mode'>
export const storeKey = 'voicecraft-native-profiles-v1'

export function loadProfiles(storage: Storage): ProfileStore {
  let saved: Partial<ProfileStore> = {}
  try { saved = JSON.parse(storage.getItem(storeKey) || '{}') ?? {} } catch { /* keep v1 preferences */ }
  const controls = { ...saved.controls }
  function selection(provider: NativeProvider): Selection {
    const key = 'voicecraft-' + provider
    const item = saved.selection?.[provider]
    const oldVoice = storage.getItem(key + '-voice') || ''
    const wasCloning = storage.getItem(key + '-cloning') === 'true'
    const mode = item && modes[provider].includes(item.mode)
      ? item.mode : wasCloning ? 'clone' : modes[provider][0]
    const instruction = storage.getItem(key + '-instruction')
    if (!item && instruction) {
      controls[provider + ':design'] = { instruction }
      if (provider === 'voxcpm2' && wasCloning) controls[provider + ':clone:' + oldVoice] = { instruction }
    }
    return { mode, voice: item?.voice ?? oldVoice, speaker: item?.speaker || 'vivian' }
  }
  return { selection: { qwen3: selection('qwen3'), voxcpm2: selection('voxcpm2'), higgs: selection('higgs') }, controls }
}

function keyFor(id: NativeProvider, { mode, voice, speaker }: Selection) {
  return id + ':' + mode + (mode === 'clone' ? ':' + voice : mode === 'preset' ? ':' + speaker : '')
}

export function currentProfile(store: ProfileStore, id: NativeProvider, transcript: string, defaultDescription: string): Preferences {
  const selected = store.selection[id]
  return {
    ...defaultParams(id),
    voice: selected.voice, speaker: selected.speaker,
    instruction: selected.mode === 'design' ? defaultDescription : '',
    referenceText: selected.mode === 'clone' ? transcript : '', emotion: '',
    ...store.controls[keyFor(id, selected)],
  }
}

// Keep the choice of speaker separate from its controls. Changing a speaker must
// never carry the previous recording's transcript or pitch across to the next.
export function changeProfile(store: ProfileStore, id: NativeProvider, changes: Partial<Selection & Controls>): ProfileStore {
  const { mode, voice, speaker, ...fields } = changes
  const before = store.selection[id]
  const next = {
    mode: mode && modes[id].includes(mode) ? mode : before.mode,
    voice: voice ?? before.voice,
    speaker: speaker ?? before.speaker,
  }
  const key = keyFor(id, next)
  return {
    selection: { ...store.selection, [id]: next },
    controls: { ...store.controls, [key]: { ...store.controls[key], ...fields } },
  }
}

export function forgetRecording(store: ProfileStore, id: string, deleted: boolean): ProfileStore {
  const selection = { ...store.selection }
  const controls = { ...store.controls }
  for (const provider of Object.keys(selection) as NativeProvider[]) {
    const old = selection[provider]
    const key = keyFor(provider, { ...old, mode: 'clone', voice: id })
    if (deleted) {
      delete controls[key]
      if (old.voice === id) selection[provider] = { ...old, voice: '' }
    } else if (controls[key]) {
      const { referenceText, ...rest } = controls[key]
      controls[key] = rest
    }
  }
  return { selection, controls }
}
