import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = Math.floor(total % 60)
  const ms = Math.floor((total - Math.floor(total)) * 1000)
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms, 3)}`
  return `${pad(m)}:${pad(s)}.${pad(ms, 3)}`
}

/** Parse "ss.s", "m:ss.s" or "h:mm:ss.s" into seconds; null when malformed. */
export function parseTime(input: string): number | null {
  const parts = input.trim().split(':')
  if (parts.length === 0 || parts.length > 3) return null
  let total = 0
  for (const p of parts) {
    if (!/^\d+(\.\d+)?$/.test(p)) return null
    total = total * 60 + parseFloat(p)
  }
  return Number.isFinite(total) ? total : null
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10)
}
