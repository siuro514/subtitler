import { extractPcm16kMono } from './audio'

/** Peak buckets per second of audio (10ms resolution). */
export const WAVE_BUCKETS_PER_SEC = 100

// One video is loaded at a time, so a single-entry cache keyed by blob
// identity is enough. `peaks: null` caches "no usable audio".
let cache: { blob: Blob; peaks: Float32Array | null } | null = null

/**
 * Normalized [0,1] peak amplitude per 10ms bucket for the video's audio
 * track, or null when the video has no decodable audio.
 */
export async function getWaveformPeaks(blob: Blob): Promise<Float32Array | null> {
  if (cache && cache.blob === blob) return cache.peaks
  let peaks: Float32Array | null = null
  try {
    const pcm = await extractPcm16kMono(blob)
    const samplesPerBucket = Math.round(16000 / WAVE_BUCKETS_PER_SEC)
    const n = Math.ceil(pcm.length / samplesPerBucket)
    peaks = new Float32Array(n)
    let max = 0
    for (let i = 0; i < n; i++) {
      let m = 0
      const end = Math.min(pcm.length, (i + 1) * samplesPerBucket)
      for (let j = i * samplesPerBucket; j < end; j++) {
        const a = Math.abs(pcm[j])
        if (a > m) m = a
      }
      peaks[i] = m
      if (m > max) max = m
    }
    if (max > 0) for (let i = 0; i < n; i++) peaks[i] /= max
  } catch {
    peaks = null
  }
  cache = { blob, peaks }
  return peaks
}
