import { type RefObject, useEffect, useRef } from 'react'
import { useEditor } from '@/store/editor'
import { clamp } from '@/lib/utils'
import { WAVE_BUCKETS_PER_SEC } from '@/lib/waveform'

export const WAVE_H = 32

/**
 * Audio waveform strip under the time ruler. The canvas is only as wide as
 * the visible viewport and stays pinned via `position: sticky` — drawing the
 * full timeline (duration × pxPerSec) would blow past browser canvas size
 * limits, so the visible time window is redrawn imperatively on scroll/zoom.
 */
export function Waveform({
  peaks,
  pxPerSec,
  duration,
  scrollRef,
}: {
  peaks: Float32Array
  pxPerSec: number
  duration: number
  scrollRef: RefObject<HTMLDivElement>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrubbing = useRef(false)
  const setCurrentTime = useEditor((s) => s.setCurrentTime)

  useEffect(() => {
    const el = scrollRef.current
    const canvas = canvasRef.current
    if (!el || !canvas) return

    let raf = 0
    const draw = () => {
      const w = el.clientWidth
      if (w <= 0) return
      const dpr = window.devicePixelRatio || 1
      if (canvas.width !== w * dpr || canvas.height !== WAVE_H * dpr) {
        canvas.width = w * dpr
        canvas.height = WAVE_H * dpr
        canvas.style.width = `${w}px`
        canvas.style.height = `${WAVE_H}px`
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, WAVE_H)
      ctx.fillStyle = 'rgba(113, 200, 255, 0.55)'
      const mid = WAVE_H / 2
      const bucketsPerPx = WAVE_BUCKETS_PER_SEC / pxPerSec
      const startBucket = (el.scrollLeft / pxPerSec) * WAVE_BUCKETS_PER_SEC
      for (let x = 0; x < w; x++) {
        const b0 = Math.floor(startBucket + x * bucketsPerPx)
        if (b0 >= peaks.length) break
        const b1 = Math.max(b0 + 1, Math.ceil(startBucket + (x + 1) * bucketsPerPx))
        let peak = 0
        for (let b = b0; b < b1 && b < peaks.length; b++) {
          if (peaks[b] > peak) peak = peaks[b]
        }
        const h = Math.max(1, peak * (WAVE_H - 4))
        ctx.fillRect(x, mid - h / 2, 1, h)
      }
    }
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(draw)
    }

    draw()
    el.addEventListener('scroll', schedule, { passive: true })
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('scroll', schedule)
      ro.disconnect()
    }
  }, [peaks, pxPerSec, scrollRef])

  function seekTo(clientX: number) {
    const el = scrollRef.current
    const canvas = canvasRef.current
    if (!el || !canvas) return
    const rect = canvas.getBoundingClientRect()
    setCurrentTime(clamp((el.scrollLeft + clientX - rect.left) / pxPerSec, 0, duration))
  }

  return (
    <div className="sticky top-7 z-20 w-full border-b border-border bg-zinc-950" style={{ height: WAVE_H }}>
      <canvas
        ref={canvasRef}
        className="sticky left-0 block cursor-pointer"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          e.preventDefault()
          scrubbing.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          seekTo(e.clientX)
        }}
        onPointerMove={(e) => {
          if (scrubbing.current) seekTo(e.clientX)
        }}
        onPointerUp={(e) => {
          scrubbing.current = false
          e.currentTarget.releasePointerCapture?.(e.pointerId)
        }}
      />
    </div>
  )
}
