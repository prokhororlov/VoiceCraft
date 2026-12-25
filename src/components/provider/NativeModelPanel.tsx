import { AlertCircle, Cpu, Download, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { useNativeModel } from '@/hooks/useNativeModel'
import { useI18n } from '@/i18n'

interface NativeModelPanelProps {
  model: ReturnType<typeof useNativeModel>
  disabled: boolean
}

export function NativeModelPanel({ model, disabled }: NativeModelPanelProps) {
  const { t, language } = useI18n()
  const { provider, prefs, status, error, progress, cancelled } = model
  if (!provider || !prefs) return null
  if (status && !status.supported) {
    return <p className="text-sm text-muted-foreground">{t.native.unsupported}</p>
  }
  if (!status && !error) {
    return (
      <div className="flex items-center gap-2 text-sm" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />{t.setup.checkingDependencies}
      </div>
    )
  }

  if (!status || !model.ready) {
    const bytes = status?.sizes[provider]
    const size = bytes && new Intl.NumberFormat(language, {
      style: 'unit', unit: 'gigabyte', maximumFractionDigits: 2,
    }).format(bytes / 1e9)
    return (
      <div className="space-y-3 rounded-md border bg-muted/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Cpu className="h-4 w-4 text-primary" />
            {t.native[provider].name}
            {size && <span className="text-xs text-muted-foreground">{size}</span>}
          </div>
          {progress ? (
            <Button size="sm" variant="outline" onClick={model.cancel} disabled={cancelled}>
              {cancelled ? t.native.cancelling : t.common.cancel}
            </Button>
          ) : (
            <Button size="sm" disabled={disabled} onClick={status ? model.install : model.refresh}>
              {error || cancelled ? <RefreshCw /> : <Download />}
              {error || cancelled ? t.common.retry : t.common.downloadAndInstall}
            </Button>
          )}
        </div>
        {progress ? (
          <div className="space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <span className="break-all">
                {progress.details.includes('SHA-256') && t.native.verifying + ' '}
                {progress.details || t.setup.preparing}
              </span>
              <span className="tabular-nums">{Math.round(progress.progress)}%</span>
            </div>
            <Progress value={progress.progress} aria-label={t.setup.installing} />
          </div>
        ) : (
          <p role="status" className="text-xs text-muted-foreground">
            {cancelled ? t.native.cancelled : t.native.localInstall}
          </p>
        )}
        {error && (
          <div role="alert" className="flex gap-2 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <p>{status ? t.setup.installationError : t.native.statusFailed}</p>
              <p className="break-words text-xs">{error}</p>
            </div>
          </div>
        )}
      </div>
    )
  }

  const recommended = status.devices.find(d => d.id === status.recommended)
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="native-device">{t.native.device}</Label>
        <Select value={model.device} onValueChange={model.setDevice} disabled={disabled}>
          <SelectTrigger id="native-device"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">
              {t.native.automatic}{recommended && ' · ' + recommended.name}
            </SelectItem>
            {status.devices.filter(d => d.id !== 'auto').map(d => (
              <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {provider !== 'higgs' && (
        <div className="space-y-1.5">
          <Label htmlFor="native-instruction">{t.native.instruction}</Label>
          <textarea
            id="native-instruction"
            className="block min-h-16 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
            rows={2}
            maxLength={500}
            placeholder={t.native.example}
            value={prefs.instruction}
            onChange={event => model.update({ instruction: event.target.value })}
            disabled={disabled}
          />
        </div>
      )}
    </div>
  )
}
