import { useCallback, useState } from 'react'
import { Book, Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { BookContent, FileInfo } from '@/types'
import { formatFileSize } from '@/utils'
import { useI18n } from '@/i18n'

interface FileDropZoneProps {
  compact?: boolean
  file: FileInfo | null
  bookContent: BookContent | null
  isConverting: boolean
  onFileSelect: () => void
  onFileDrop: (filePath: string) => void
  onClear: () => void
}

export function FileDropZone({
  compact = false,
  file,
  bookContent,
  isConverting,
  onFileSelect,
  onFileDrop,
  onClear,
}: FileDropZoneProps) {
  const { t } = useI18n()
  const [isDragging, setIsDragging] = useState(false)

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDragging(false)

      const files = e.dataTransfer.files
      if (files.length > 0) {
        const filePath = window.electronAPI.pathForFile(files[0])
        if (filePath) {
          onFileDrop(filePath)
        }
      }
    },
    [onFileDrop]
  )

  return (
    <Card>
      <CardContent className={compact ? 'p-3' : 'p-6'}>
        {!file ? (
          <div
            role="button"
            aria-disabled={isConverting}
            tabIndex={isConverting ? -1 : 0}
            onKeyDown={e => {
              if (!isConverting && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault()
                onFileSelect()
              }
            }}
            className={`border-2 border-dashed rounded-lg text-center transition-colors cursor-pointer
              ${compact ? 'flex items-center justify-center flex-wrap gap-x-3 gap-y-1 px-2 py-3' : 'p-12'}
              ${isDragging ? 'border-primary bg-accent' : 'border-muted-foreground/25 hover:border-primary/50'}`}
            onClick={isConverting ? undefined : onFileSelect}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <Upload className={compact ? 'h-5 w-5 text-primary' : 'h-12 w-12 mx-auto mb-4 text-muted-foreground'} />
            <p className={compact ? 'text-sm font-medium' : 'text-lg font-medium mb-2'}>
              {t.file.dropZone}
            </p>
            <p className={compact ? 'text-xs text-muted-foreground' : 'text-sm text-muted-foreground'}>
              {t.file.supportedFormats}
            </p>
          </div>
        ) : (
          <div className="flex items-center gap-4">
            <Book className="h-12 w-12 text-primary flex-shrink-0" />
            <div className="flex-grow min-w-0">
              <h3 className="font-medium text-lg truncate">
                {bookContent?.title || file.name}
              </h3>
              {bookContent?.author && (
                <p className="text-base text-muted-foreground truncate">
                  {bookContent.author}
                </p>
              )}
              <div className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                <span className="uppercase">{file.extension}</span>
                <span>•</span>
                <span>{formatFileSize(file.size)}</span>
                {bookContent && (
                  <>
                    <span>•</span>
                    <span>{bookContent.chapters.length} {t.file.chapters}</span>
                  </>
                )}
              </div>
            </div>
            <Button
              variant="ghost-icon"
              size="icon"
              className="h-10 w-10"
              onClick={onClear}
              disabled={isConverting}
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
