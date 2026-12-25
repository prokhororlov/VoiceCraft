import { useState } from 'react'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { useNativeModel } from '@/hooks/useNativeModel'
import { useI18n } from '@/i18n'
import { nativeVoiceLabels } from './nativeVoiceLabels'

export const voiceInput = 'w-full min-w-0 rounded-lg border border-input bg-card px-2.5 py-2 text-sm font-normal text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60'
export const voiceLabel = 'grid min-w-0 content-start gap-1.5 text-[13px] font-semibold'

const limits = {
  seed: [0, 2147483647, 1],
  temp: [0.05, 2, 0.05],
  k: [1, 200, 1],
  p: [0.05, 1, 0.05],
  penalty: [1, 2, 0.05],
  steps: [1, 50, 1],
  guide: [0, 6, 0.1],
  attempts: [1, 5, 1],
} as const

const parameters = {
  qwen3: ['seed', 'temp', 'k', 'p', 'penalty'],
  voxcpm2: ['seed', 'steps', 'guide', 'attempts'],
  higgs: ['seed', 'temp', 'k', 'p'],
} as const

function NumberField({ name, label, value, disabled, onChange }: {
  name: keyof typeof limits
  label: string
  value: number
  disabled: boolean
  onChange: (value: number) => void
}) {
  const [min, max, step] = limits[name]
  // Let the user enter a decimal one character at a time without storing invalid settings.
  const [draft, setDraft] = useState<string>()
  return (
    <label className={voiceLabel}>
      {label}
      <input
        type="number" className={voiceInput + ' tabular-nums invalid:border-destructive'}
        required min={min} max={max} step={step} disabled={disabled}
        value={draft ?? value}
        onChange={({ currentTarget }) => {
          setDraft(currentTarget.value)
          if (currentTarget.validity.valid) onChange(currentTarget.valueAsNumber)
        }}
        onBlur={() => setDraft(undefined)}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </label>
  )
}

export function NativeVoiceControls({ model, disabled }: {
  model: ReturnType<typeof useNativeModel>
  disabled: boolean
}) {
  const { t, language } = useI18n()
  const { provider, prefs } = model
  if (!provider || !prefs) return null
  const text = nativeVoiceLabels[language]
  const labels = {
    seed: 'Seed', temp: text.temp, k: 'Top-K', p: 'Top-P',
    penalty: text.penalty, steps: text.steps, guide: text.guide, attempts: text.attempts,
  }
  const sound = { rate: t.playback.rate, pitch: t.playback.pitch, volume: t.playback.volume }
  const summary = provider === 'voxcpm2'
    ? text.steps + ' ' + prefs.steps
    : text.temp + ' ' + prefs.temp.toLocaleString(language)

  return (
    <>
      <div className="grid gap-2 sm:grid-cols-3 sm:gap-5">
        {(['rate', 'pitch', 'volume'] as const).map(field => {
          const value = prefs[field]
          const formatted = field === 'volume'
            ? Math.round(value * 100) + ' %'
            : value.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + '×'
          return (
            <label key={field} className={voiceLabel + ' min-[440px]:max-sm:grid-cols-2 min-[440px]:max-sm:items-center'}>
              <span className="flex items-center justify-between gap-2">
                {sound[field]}
                <output className="font-medium tabular-nums text-accent-foreground">{formatted}</output>
              </span>
              <input
                type="range" min={0.5} max={2} step={0.05} value={value}
                aria-label={sound[field]} aria-valuetext={formatted}
                disabled={disabled}
                className="h-5 w-full cursor-pointer accent-primary disabled:cursor-default disabled:opacity-60"
                onChange={event => model.update({ [field]: event.currentTarget.valueAsNumber })}
              />
            </label>
          )
        })}
      </div>
      <details className="group border-y py-2.5">
        <summary className="flex list-none flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold">
          <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
          {text.params}
          <span className="text-xs font-medium tabular-nums text-muted-foreground">
            Seed {prefs.seed} · {summary}
          </span>
        </summary>
        <div className="grid grid-cols-2 gap-3 pt-3 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
          {parameters[provider].map(field => (
            <NumberField
              key={provider + model.mode + field} name={field} label={labels[field]} value={prefs[field]}
              disabled={disabled} onChange={value => model.update({ [field]: value })}
            />
          ))}
        </div>
        <Button type="button" className="mt-2" size="sm" variant="ghost" onClick={model.resetParams} disabled={disabled}>
          <RotateCcw />{text.reset}
        </Button>
      </details>
    </>
  )
}
