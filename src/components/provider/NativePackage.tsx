import { useState } from 'react'
import { AlertCircle, Check, Download, Ellipsis, FolderOpen, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import type { useNativeModel } from '@/hooks/useNativeModel'
import { useI18n } from '@/i18n'
import { nativeVoiceLabels } from './nativeVoiceLabels'

const packages = {
  qwen3: 'VoiceDesign 1.7B · BF16',
  'qwen3-base': 'Base 1.7B · Q8',
  'qwen3-custom': 'CustomVoice 1.7B · Q8',
  voxcpm2: 'VoxCPM2 · Original',
  higgs: 'Higgs TTS 3 · 4B Q8',
}

export function NativePackage({ model, disabled }: {
  model: ReturnType<typeof useNativeModel>
  disabled: boolean
}) {
  const { t, language } = useI18n()
  const text = nativeVoiceLabels[language]
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState<'remove' | 'reinstall' | null>(null)
  const { assetId, status, progress, cancelled, error } = model
  if (!assetId || !status) return null
  const installed = status.installed[assetId]
  const size = new Intl.NumberFormat(language, {
    style: 'unit', unit: 'gigabyte', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(status.sizes[assetId] / 1e9)

  return (
    <div className="mt-2 grid gap-2 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span>{packages[assetId]}</span>
        <div className="flex flex-wrap items-center gap-2">
          {model.removing ? (
            <span className="flex items-center gap-1" role="status">
              <Loader2 className="h-4 w-4 animate-spin" />{t.common.pleaseWait}
            </span>
          ) : progress ? (
            <Button type="button" size="sm" variant="outline" onClick={model.cancel} disabled={cancelled}>
              {cancelled ? t.native.cancelling : t.common.cancel}
            </Button>
          ) : installed ? (
            <span className="flex items-center gap-1 text-emerald-800 dark:text-emerald-300">
              <Check className="h-4 w-4" />{text.onDisk} · {size}
            </span>
          ) : (
            <Button type="button" variant="outline" size="sm" disabled={disabled}
              className="rounded-lg border-primary/40 text-accent-foreground"
              onClick={() => model.install()}>
              {error || cancelled ? <RefreshCw /> : <Download />}
              {error || cancelled ? t.common.retry : t.common.download} · {size}
            </Button>
          )}
          <Popover open={open} onOpenChange={next => { setOpen(next); setConfirm(null) }}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost-icon" size="icon" className="h-7 w-8"
                aria-label={text.manage} title={text.manage} disabled={disabled || !!progress}>
                <Ellipsis />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="grid w-72 gap-2 p-3 text-sm" aria-label={text.manage}>
              <strong className="font-semibold">{packages[assetId]}</strong>
              {confirm ? (
                <>
                  <p className="text-xs leading-relaxed">
                    {confirm === 'remove' ? text.confirmRemove : text.confirmReinstall}
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setConfirm(null)}>
                      {t.common.cancel}
                    </Button>
                    <Button type="button" size="sm" variant={confirm === 'remove' ? 'destructive' : 'default'}
                      disabled={disabled || !!progress}
                      onClick={() => {
                        setOpen(false)
                        if (confirm === 'remove') void model.remove()
                        else void model.install(true)
                      }}>
                      {text[confirm]}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="select-text break-all text-xs text-muted-foreground">{status.folder}</p>
                  <Button type="button" size="sm" variant="outline" className="justify-start"
                    onClick={() => { setOpen(false); void model.openFolder() }}>
                    <FolderOpen />{t.conversion.openFolder}
                  </Button>
                  {installed && (
                    <>
                      <Button type="button" size="sm" variant="ghost" className="justify-start"
                        onClick={() => setConfirm('reinstall')}>
                        <RefreshCw />{text.reinstall}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="justify-start text-destructive hover:text-destructive"
                        onClick={() => setConfirm('remove')}>
                        <Trash2 />{text.remove}
                      </Button>
                    </>
                  )}
                </>
              )}
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {progress && (
        <div className="grid gap-1.5">
          <div className="flex justify-between gap-2">
            <span className="break-all">
              {progress.details.includes('SHA-256') && t.native.verifying + ' '}
              {progress.details || t.setup.preparing}
            </span>
            <span className="tabular-nums">{Math.round(progress.progress)}%</span>
          </div>
          <Progress value={progress.progress} aria-label={t.setup.installing} aria-valuenow={Math.round(progress.progress)} />
        </div>
      )}
      {!progress && cancelled && <p role="status">{t.native.cancelled}</p>}
      {error && (
        <div role="alert" className="flex items-start gap-2 text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <p className="min-w-0 select-text break-words">{error}</p>
        </div>
      )}
    </div>
  )
}
