import { useState } from 'react'
import { AudioLines, Check, Loader2, Pencil, Play, Plus, RefreshCw, Save, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { modes } from '@/hooks/nativeProfiles'
import type { useNativeModel } from '@/hooks/useNativeModel'
import { useI18n } from '@/i18n'
import type { CustomVoiceMetadata } from '@/types'
import { NativePackage } from './NativePackage'
import { NativeVoiceControls, voiceInput, voiceLabel } from './NativeVoiceControls'
import { nativeVoiceLabels } from './nativeVoiceLabels'

interface NativeModelPanelProps {
  model: ReturnType<typeof useNativeModel>
  disabled: boolean
  language: string
  onLanguageChange: (language: string) => void
  customVoices: CustomVoiceMetadata[]
  onAddVoice: () => void
  onEditVoice: (voice: CustomVoiceMetadata) => void
  previewText: string
  onPreviewTextChange: (text: string) => void
  isPreviewing: boolean
  isGenerating: boolean
  previewStatus: string
  onPreview: () => void
  onStopPreview: () => void
  canSave: boolean
  onSaveSample: (name: string) => Promise<boolean>
  saving: boolean
}

const speakers = [
  'Vivian', 'Serena', 'Ryan', 'Aiden', 'Dylan', 'Eric', 'Ono Anna', 'Sohee', 'Uncle Fu',
].map(name => ({ name, id: name.toLowerCase().replace(' ', '_') }))

const emotions = ['neutral', 'elation', 'sadness', 'surprise', 'amusement', 'contentment'] as const

function VoiceChoice({ id, label, options, value, onChange, disabled, placeholder }: {
  id: string
  label: string
  options: { id: string; name: string }[]
  value: string
  onChange: (value: string) => void
  disabled: boolean
  placeholder?: string
}) {
  return (
    <div className={voiceLabel + ' flex-1'}>
      <Label className="text-[13px] font-semibold leading-normal" htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled || !options.length}>
        <SelectTrigger id={id} className="h-[37px] min-w-0 rounded-lg bg-card px-2.5 font-normal shadow-none [&>span]:truncate">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-3rem)] font-normal">
          {options.map(option => (
            <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function VoiceSource({ model, disabled, customVoices, onAddVoice, onEditVoice }: NativeModelPanelProps) {
  const { t, language } = useI18n()
  const text = nativeVoiceLabels[language]
  const { provider, mode, prefs, update } = model
  if (!provider || !prefs) return null
  const voice = customVoices.find(item => item.id === prefs.voice)
  const showDescription = provider === 'voxcpm2' || (provider === 'qwen3' && mode !== 'clone')

  return (
    <div className="grid gap-2.5">
      {mode === 'clone' && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <VoiceChoice
              id="native-reference" label={text.sample} value={voice?.id ?? ''}
              placeholder={customVoices.length ? text.choose : t.voiceCloning.noVoices}
              options={customVoices.map(item => ({
                id: item.id,
                name: item.name + ' · ' + item.duration.toLocaleString(language, {
                  style: 'unit', unit: 'second', maximumFractionDigits: 1,
                }),
              }))}
              onChange={voiceId => update({ voice: voiceId })} disabled={disabled}
            />
            <Button type="button" className="rounded-lg" variant="outline"
              title={t.voiceCloning.addVoice} disabled={disabled} onClick={onAddVoice}>
              <Plus />{text.import}
            </Button>
            {voice && (
              <Button type="button" className="rounded-lg" variant="outline" size="icon"
                title={t.voiceCloning.editVoice} aria-label={t.voiceCloning.editVoice}
                disabled={disabled} onClick={() => onEditVoice(voice)}>
                <Pencil />
              </Button>
            )}
          </div>
          {model.legacyClip && <p className="text-xs text-muted-foreground">{text.legacyClip}</p>}
          {provider === 'qwen3' && (
            <label className={voiceLabel}>
              {model.legacyClip ? text.legacyTranscript : text.transcript}
              <textarea rows={2} maxLength={400} className={voiceInput}
                disabled={disabled || !voice} value={prefs.referenceText}
                onChange={event => update({ referenceText: event.target.value })} />
              <span className="text-xs font-normal text-muted-foreground">
                {prefs.referenceText.trim() ? text.exactText : text.timbreOnly}
              </span>
            </label>
          )}
        </>
      )}
      {mode === 'preset' && (
        <VoiceChoice id="native-speaker" label={text.narrator} options={speakers}
          value={prefs.speaker} disabled={disabled} onChange={speaker => update({ speaker })} />
      )}
      {showDescription && (
        <label className={voiceLabel}>
          {mode === 'design' ? t.native.instruction : text.delivery}
          <textarea id="native-instruction" rows={2} maxLength={500} className={voiceInput}
            placeholder={mode === 'design' ? t.native.example : text.deliveryHint}
            value={prefs.instruction} disabled={disabled} onChange={event => update({ instruction: event.target.value })} />
        </label>
      )}
      {provider === 'higgs' && (
        <VoiceChoice id="native-emotion" label={text.emotion}
          options={emotions.map(id => ({ id, name: text[id] }))}
          value={prefs.emotion || 'neutral'} disabled={disabled}
          onChange={emotion => update({ emotion: emotion === 'neutral' ? '' : emotion })} />
      )}
    </div>
  )
}

function Audition({
  model, disabled, previewText, onPreviewTextChange, isPreviewing, isGenerating, previewStatus,
  onPreview, onStopPreview, canSave, onSaveSample, saving, customVoices,
}: NativeModelPanelProps) {
  const { t, language } = useI18n()
  const text = nativeVoiceLabels[language]
  const [name, setName] = useState('')
  const [naming, setNaming] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const allowSave = model.mode === 'design' || model.mode === 'auto'
  const showForm = naming && allowSave && (canSave || saving)
  const voice = model.mode === 'clone' ? customVoices.find(v => v.id === model.prefs?.voice) : undefined
  const hint = () => {
    if (previewStatus) return previewStatus
    if (isGenerating) return t.native.wait
    if (model.progress || model.removing) return ''
    if (voice && !model.legacyClip && (voice.duration < 3 || voice.duration > 30)) return text.invalidDuration
    if (!model.ready) return text.missing
    if (model.mode === 'clone' && !voice) return text.addSample
    if (!previewText.trim()) return text.enterPhrase
    if (model.mode === 'design' && !model.valid && !model.prefs?.instruction.trim()) return text.enterDescription
    if (allowSave && !canSave && !isPreviewing) return text.afterPreview
    return ''
  }

  return (
    <div className="grid gap-2.5">
      <label className={voiceLabel}>
        {text.phrase}
        <textarea id="native-phrase" rows={2} maxLength={200} disabled={disabled} className={voiceInput}
          value={previewText} onChange={event => onPreviewTextChange(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="rounded-lg font-semibold max-sm:flex-auto"
          onClick={isPreviewing ? onStopPreview : onPreview}
          disabled={!isPreviewing && (disabled || !model.valid || !previewText.trim())}>
          {isGenerating ? <Loader2 className="animate-spin" /> : isPreviewing ? <Square /> : <Play className="fill-current" />}
          {isPreviewing ? text.stop : t.voice.preview}
        </Button>
        {allowSave && !showForm && (
          <Button type="button" variant="outline" className="rounded-lg max-sm:flex-auto"
            disabled={disabled || !canSave} onClick={() => { setNaming(true); setSaveError(false) }}>
            <Save />{text.saveVoice}
          </Button>
        )}
      </div>
      {showForm && (
        <form className="grid gap-2 rounded-lg border bg-card p-3" onSubmit={async event => {
          event.preventDefault()
          if (!name.trim() || !canSave || disabled) return
          setSaveError(false)
          if (await onSaveSample(name.trim())) {
            setName('')
            setNaming(false)
          } else setSaveError(true)
        }}>
          <div className="flex flex-wrap items-end gap-2">
            <label className={voiceLabel + ' flex-auto'}>
              {t.voiceCloning.voiceName}
              <input autoFocus required type="text" maxLength={80}
                value={name} onChange={event => setName(event.target.value)}
                className={voiceInput + ' bg-background'} disabled={disabled}
                placeholder={t.voiceCloning.voiceNamePlaceholder} />
            </label>
            <Button type="submit" disabled={!name.trim() || !canSave || disabled}>
              {saving && <Loader2 className="animate-spin" />}{t.common.save}
            </Button>
            <Button type="button" disabled={saving} variant="outline" onClick={() => setNaming(false)}>
              {t.common.cancel}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {text.useSaved} {model.provider === 'qwen3' && !model.status?.installed['qwen3-base'] && text.qwenSave}
          </p>
          {saveError && <p role="alert" className="text-xs text-destructive">{t.voiceCloning.errorAdding}</p>}
        </form>
      )}
      <p role="status" className="text-xs leading-relaxed text-muted-foreground empty:hidden">{hint()}</p>
    </div>
  )
}

export function NativeModelPanel(props: NativeModelPanelProps) {
  const { model, language, onLanguageChange } = props
  const { t, language: locale } = useI18n()
  const text = nativeVoiceLabels[locale]
  const { provider, prefs, mode, status, error, progress } = model
  if (!provider || !prefs) return null
  if (status && !status.supported) {
    return <p className="text-sm text-muted-foreground">{t.native.unsupported}</p>
  }
  if (!status) {
    return error ? (
      <div className="grid gap-2">
        <p role="alert" className="select-text break-words text-sm text-destructive">{t.native.statusFailed} {error}</p>
        <Button type="button" variant="outline" size="sm" onClick={model.refresh}>
          <RefreshCw />{t.common.retry}
        </Button>
      </div>
    ) : (
      <p className="flex items-center gap-2 text-sm" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />{t.setup.checkingDependencies}
      </p>
    )
  }

  const disabled = props.disabled || !!progress || model.removing
  const recommended = status.devices.find(d => d.id === status.recommended)
  const devices = [
    { id: 'auto', name: t.native.automatic + (recommended ? ' · ' + recommended.name : '') },
    ...status.devices.filter(d => d.id !== 'auto'),
  ]
  const profileKey = provider + '-' + mode
  return (
    <section aria-labelledby="native-title" className="min-w-0 rounded-xl border bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-3.5 sm:px-5">
        <h2 id="native-title" className="flex items-center gap-2 text-[17px] font-semibold">
          <AudioLines className="h-[22px] w-[22px] text-primary" />{text.title}
        </h2>
        <span className="text-xs text-muted-foreground">{t.native[provider].name}</span>
      </header>
      <div className="grid grid-cols-1 gap-[15px] p-3.5 sm:px-5 sm:py-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <VoiceChoice id="native-language" label={t.voice.language} value={language}
            onChange={onLanguageChange} disabled={disabled}
            options={[{ id: 'ru-RU', name: t.languages['ru-RU'] }, { id: 'en', name: t.languages['en-US'] }]} />
          <VoiceChoice id="native-device" label={text.device} options={devices}
            value={model.device} onChange={model.setDevice} disabled={disabled} />
        </div>
        <div>
          <div role="group" aria-label={text.source} className="flex flex-wrap gap-1.5">
            {modes[provider].map(item => (
              <Button
                key={item} type="button" variant="outline" aria-pressed={mode === item}
                disabled={disabled} onClick={() => model.setMode(item)}
                className="flex-auto basis-24 rounded-lg bg-card px-1.5 text-[13px] hover:border-primary aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground"
              >
                {mode === item && <Check />}{text[item]}
              </Button>
            ))}
          </div>
          <NativePackage key={model.assetId} model={model} disabled={disabled} />
        </div>
        <VoiceSource {...props} disabled={disabled} />
        <NativeVoiceControls model={model} disabled={disabled} />
        <Audition {...props} key={profileKey} disabled={disabled} />
      </div>
    </section>
  )
}
