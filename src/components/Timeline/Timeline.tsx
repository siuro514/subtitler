import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Plus, Scissors, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { useEditor } from '@/store/editor'
import { TimeRuler } from './TimeRuler'
import { SubtitleTrack } from './SubtitleTrack'
import { Waveform } from './Waveform'
import { getWaveformPeaks } from '@/lib/waveform'
import { formatTime, parseTime, clamp, cn } from '@/lib/utils'

const MIN_PX_PER_SEC = 20
const MAX_PX_PER_SEC = 400
const LANE_H = 64

/** Editable time field; commits a parsed value on Enter/blur. */
function CueTimeField({
  label,
  value,
  onCommit,
}: {
  label: string
  value: number
  onCommit: (seconds: number) => void
}) {
  const [text, setText] = useState(() => formatTime(value))
  useEffect(() => setText(formatTime(value)), [value])

  function commit() {
    const t = parseTime(text)
    if (t == null) {
      setText(formatTime(value)) // revert malformed input
      return
    }
    if (Math.abs(t - value) > 1e-4) onCommit(t)
    else setText(formatTime(value))
  }

  return (
    <label className="flex items-center gap-1 text-xs text-zinc-500">
      {label}
      <input
        type="text"
        className="w-24 rounded border border-border bg-zinc-900 px-1.5 py-0.5 font-mono text-xs text-zinc-200"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
            ;(e.target as HTMLInputElement).blur()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setText(formatTime(value))
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
    </label>
  )
}

export function Timeline() {
  const meta = useEditor((s) => s.videoMeta)
  const videoBlob = useEditor((s) => s.videoBlob)
  const currentTime = useEditor((s) => s.currentTime)
  const isPlaying = useEditor((s) => s.isPlaying)
  const tracks = useEditor((s) => s.tracks)
  const activeTrackId = useEditor((s) => s.activeTrackId)
  const addCue = useEditor((s) => s.addCue)
  const updateCue = useEditor((s) => s.updateCue)
  const removeCue = useEditor((s) => s.removeCue)
  const addTrack = useEditor((s) => s.addTrack)
  const splitCueAt = useEditor((s) => s.splitCueAt)
  const pushHistory = useEditor((s) => s.pushHistory)
  const selectedCueId = useEditor((s) => s.selectedCueId)
  const dropTargetTrackId = useEditor((s) => s.dropTargetTrackId)
  const [pxPerSec, setPxPerSec] = useState(100)
  const [peaks, setPeaks] = useState<Float32Array | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const followBlockedRef = useRef(false)
  const [viewW, setViewW] = useState(0)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setViewW(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      followBlockedRef.current = true
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        setPxPerSec((v) => {
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
          return clamp(Math.round(v * factor), MIN_PX_PER_SEC, MAX_PX_PER_SEC)
        })
        return
      }
      if (e.shiftKey) {
        e.preventDefault()
        el.scrollLeft += e.deltaY || e.deltaX
        return
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault()
        el.scrollLeft += e.deltaX
      }
      // otherwise let the browser scroll lanes vertically
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Compute waveform peaks once per loaded video (cached by blob in lib).
  useEffect(() => {
    let cancelled = false
    setPeaks(null)
    if (videoBlob) {
      void getWaveformPeaks(videoBlob).then((p) => {
        if (!cancelled) setPeaks(p)
      })
    }
    return () => {
      cancelled = true
    }
  }, [videoBlob])

  // Follow the playhead while playing; manual scrolling pauses following
  // until playback is (re)started.
  useEffect(() => {
    if (isPlaying) followBlockedRef.current = false
  }, [isPlaying])
  useEffect(() => {
    if (!isPlaying || followBlockedRef.current) return
    const el = scrollRef.current
    if (!el) return
    const x = currentTime * pxPerSec
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.2)
    }
  }, [currentTime, isPlaying, pxPerSec])

  if (!meta) return null

  const totalWidth = Math.max(viewW, meta.duration * pxPerSec)
  const playheadLeft = currentTime * pxPerSec

  const selTrack = tracks.find((t) => t.cues.some((c) => c.id === selectedCueId)) ?? null
  const selCue = selTrack?.cues.find((c) => c.id === selectedCueId) ?? null

  const activeTrack = tracks.find((t) => t.id === activeTrackId) ?? null
  const splittable = activeTrack
    ? activeTrack.cues.some((c) => currentTime > c.start + 0.1 && currentTime < c.end - 0.1)
    : false

  function addAtCurrent() {
    if (!meta) return
    const dur = Math.min(2, meta.duration - currentTime)
    if (dur <= 0.1) return
    addCue(currentTime, currentTime + dur, '新字幕')
  }

  function removeSelected() {
    if (selTrack && selCue) removeCue(selTrack.id, selCue.id)
  }

  function zoom(delta: number) {
    setPxPerSec((v) => clamp(Math.round(v * (delta > 0 ? 1.25 : 0.8)), MIN_PX_PER_SEC, MAX_PX_PER_SEC))
  }

  return (
    <div className="flex h-full flex-col border-t border-border bg-zinc-950">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <div className="flex items-center gap-2">
          <button
            className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-zinc-800"
            onClick={addAtCurrent}
          >
            <Plus className="h-3 w-3" /> 新增字幕
          </button>
          <button
            className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-zinc-800"
            onClick={() => addTrack()}
          >
            <Plus className="h-3 w-3" /> 新增軌道
          </button>
          <button
            className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs disabled:opacity-30 hover:bg-zinc-800"
            disabled={!splittable}
            onClick={() => splitCueAt(currentTime)}
            title="在播放頭處分割 (S)"
          >
            <Scissors className="h-3 w-3" /> 分割
          </button>
          <button
            className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs disabled:opacity-30 hover:bg-zinc-800"
            disabled={!selCue}
            onClick={removeSelected}
            title="刪除選取字幕 (Delete)"
          >
            <Trash2 className="h-3 w-3" /> 刪除
          </button>
          {selTrack && selCue && (
            <div className="ml-2 flex items-center gap-2 border-l border-border pl-3">
              <CueTimeField
                label="開始"
                value={selCue.start}
                onCommit={(t) => {
                  pushHistory()
                  updateCue(selTrack.id, selCue.id, {
                    start: clamp(t, 0, selCue.end - 0.1),
                  })
                }}
              />
              <CueTimeField
                label="結束"
                value={selCue.end}
                onCommit={(t) => {
                  pushHistory()
                  updateCue(selTrack.id, selCue.id, {
                    end: clamp(t, selCue.start + 0.1, meta.duration),
                  })
                }}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <span className="font-mono">{formatTime(currentTime)}</span>
          <button
            className="rounded border border-border p-1 hover:bg-zinc-800"
            onClick={() => zoom(-1)}
            aria-label="zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="font-mono tabular-nums">{pxPerSec}px/s</span>
          <button
            className="rounded border border-border p-1 hover:bg-zinc-800"
            onClick={() => zoom(1)}
            aria-label="zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="relative flex-1 overflow-auto">
        <div ref={innerRef} className="relative" style={{ width: totalWidth }}>
          <TimeRuler duration={meta.duration} pxPerSec={pxPerSec} />
          {peaks && (
            <Waveform
              peaks={peaks}
              pxPerSec={pxPerSec}
              duration={meta.duration}
              scrollRef={scrollRef}
            />
          )}
          <div>
            {tracks.map((track) => (
              <div
                key={track.id}
                data-track-id={track.id}
                className={cn(
                  'relative border-b border-border/40',
                  track.id === activeTrackId && 'bg-sky-500/[0.04]',
                  track.id === dropTargetTrackId && 'bg-sky-500/20 ring-1 ring-inset ring-sky-400',
                )}
                style={{ height: LANE_H }}
              >
                <SubtitleTrack
                  track={track}
                  pxPerSec={pxPerSec}
                  duration={meta.duration}
                  active={track.id === activeTrackId}
                />
              </div>
            ))}
          </div>
          <div
            className="pointer-events-none absolute top-0 bottom-0 z-40 w-0.5 bg-red-500"
            style={{ left: playheadLeft }}
          />
        </div>
      </div>
    </div>
  )
}
