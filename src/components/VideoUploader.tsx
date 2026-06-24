import { useCallback, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { useEditor } from '@/store/editor'
import { cn } from '@/lib/utils'
import { VIDEO_ACCEPT_ATTR, loadVideoFile } from '@/lib/video'

const ACCEPT_EXT = VIDEO_ACCEPT_ATTR

export function VideoUploader() {
  const setVideo = useEditor((s) => s.setVideo)
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const handleFile = useCallback(
    async (file: File) => {
      setError(null)
      setBusy(true)
      try {
        const { meta } = await loadVideoFile(file)
        setVideo(file, meta)
      } catch (e) {
        setError(e instanceof Error ? e.message : '讀取失敗')
      } finally {
        setBusy(false)
      }
    },
    [setVideo],
  )

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div
        className={cn(
          'flex w-full max-w-xl flex-col items-center justify-center rounded-lg border-2 border-dashed p-12 transition-colors',
          dragging ? 'border-primary bg-zinc-900' : 'border-border bg-zinc-900/50',
        )}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const f = e.dataTransfer.files?.[0]
          if (f) void handleFile(f)
        }}
      >
        <Upload className="mb-4 h-12 w-12 text-zinc-500" />
        <p className="mb-2 text-lg font-medium">上傳影片</p>
        <p className="mb-6 text-sm text-zinc-500">拖放檔案到這裡，或點按鈕選擇</p>
        <button
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          {busy ? '讀取中…' : '選擇檔案'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_EXT}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleFile(f)
            e.target.value = ''
          }}
        />
        <p className="mt-4 text-xs text-zinc-600">支援 MP4 / MOV</p>
        {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
      </div>
    </div>
  )
}
