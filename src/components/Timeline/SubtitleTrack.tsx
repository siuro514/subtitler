import { Eye, EyeOff, Trash2 } from 'lucide-react'
import { useEditor } from '@/store/editor'
import type { Track } from '@/types'
import { clamp } from '@/lib/utils'
import { SubtitleBlock } from './SubtitleBlock'

export function SubtitleTrack({
  track,
  pxPerSec,
  duration,
  active,
}: {
  track: Track
  pxPerSec: number
  duration: number
  active: boolean
}) {
  const selectedId = useEditor((s) => s.selectedCueId)
  const setCurrentTime = useEditor((s) => s.setCurrentTime)
  const selectCue = useEditor((s) => s.selectCue)
  const selectTrack = useEditor((s) => s.selectTrack)
  const removeTrack = useEditor((s) => s.removeTrack)
  const updateTrack = useEditor((s) => s.updateTrack)
  const pushHistory = useEditor((s) => s.pushHistory)

  function onBgPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const t = clamp(x / pxPerSec, 0, duration)
    setCurrentTime(t)
    selectTrack(track.id)
    selectCue(null)
  }

  return (
    <div className="relative h-full bg-zinc-950/40" onPointerDown={onBgPointerDown}>
      {/* Pinned to the viewport's left edge while the timeline scrolls. */}
      <span
        className={
          'sticky z-20 ml-1 mt-1 inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] ' +
          (active ? 'bg-sky-500/30 text-sky-100' : 'bg-zinc-800/80 text-zinc-400')
        }
        style={{ left: 4 }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          className={'max-w-32 truncate ' + (track.visible ? '' : 'line-through opacity-60')}
          onClick={() => selectTrack(track.id)}
          title={track.name}
        >
          {track.name}
        </button>
        <button
          className="text-zinc-400 hover:text-zinc-100"
          onClick={() => {
            pushHistory()
            updateTrack(track.id, { visible: !track.visible })
          }}
          aria-label={track.visible ? '隱藏軌道' : '顯示軌道'}
          title={track.visible ? '隱藏軌道' : '顯示軌道'}
        >
          {track.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
        </button>
        <button
          className="text-zinc-400 hover:text-red-400"
          onClick={() => removeTrack(track.id)}
          aria-label="刪除軌道"
          title="刪除軌道"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </span>
      {track.cues.map((c) => (
        <SubtitleBlock
          key={c.id}
          trackId={track.id}
          subtitle={c}
          pxPerSec={pxPerSec}
          duration={duration}
          selected={selectedId === c.id}
        />
      ))}
    </div>
  )
}
