import { useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useEditor } from '@/store/editor'
import { VIDEO_ACCEPT_ATTR, loadVideoFile } from '@/lib/video'

/**
 * Swap the underlying MP4 while keeping every track, cue, style and the
 * watermark. setVideo only resets the video fields when tracks already exist.
 */
export function ReplaceVideoButton() {
  const setVideo = useEditor((s) => s.setVideo)
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleFile(file: File) {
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
  }

  return (
    <>
      <button
        className="flex items-center gap-1 rounded-md border border-border px-3 py-1 text-xs hover:bg-zinc-800 disabled:opacity-50"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        title="換一支影片，保留所有字幕與設定"
      >
        <RefreshCw className={'h-3 w-3 ' + (busy ? 'animate-spin' : '')} />
        {busy ? '讀取中…' : '換影片'}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={VIDEO_ACCEPT_ATTR}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void handleFile(f)
          e.target.value = ''
        }}
      />
      {error && <span className="text-[10px] text-red-400">{error}</span>}
    </>
  )
}
