import { Muxer, ArrayBufferTarget } from 'mp4-muxer'
import { rgbaToI420Bt709, shouldUseBt709Path } from './color'
import { demuxMp4 } from './demux'
import { loadWatermarkImage, renderFrame } from './render'
import { ensureFontLoaded } from './fonts'
import type { Track, Watermark } from '@/types'

export interface ExportOptions {
  blob: Blob
  tracks: Track[]
  watermark: Watermark
  /** Bitrate budget for the re-encode. Defaults to 'original'. */
  quality?: ExportQuality
  onProgress?: (p: number, stage: ExportStage) => void
  signal?: AbortSignal
}

export type ExportStage = 'demux' | 'encode' | 'finalize'

/** Bitrate budget preset. Exporting always re-encodes, so this trades size for detail. */
export type ExportQuality = 'original' | 'standard' | 'compact'

/**
 * Bitrate budget per preset, expressed against two references: the source's own
 * bitrate and a resolution baseline. The final budget is
 * `clamp(source * source, baseline * floor, baseline * cap)`.
 *
 * `original.source` is above 1 on purpose — re-encoding already-compressed
 * frames costs bits, so matching the source 1:1 would still lose detail. The
 * baseline floor keeps already-compressed sources from being squeezed twice,
 * and the cap keeps a 100 Mbps HEVC phone clip from ballooning as H.264.
 */
const QUALITY_PRESETS: Record<ExportQuality, { source: number; floor: number; cap: number }> = {
  original: { source: 1.3, floor: 1, cap: 3 },
  standard: { source: 0.9, floor: 0.6, cap: 1 },
  compact: { source: 0.5, floor: 0.3, cap: 0.6 },
}

function baselineBitrate(width: number, height: number, framerate: number): number {
  const pixels = width * height
  let base: number
  if (pixels >= 3840 * 2160) base = 25_000_000
  else if (pixels >= 1920 * 1080) base = 8_000_000
  else if (pixels >= 1280 * 720) base = 5_000_000
  else base = 2_500_000
  // High-framerate footage needs proportionally more bits to look the same.
  if (framerate > 45) base = Math.round(base * 1.5)
  return base
}

/**
 * Video-only bitrate of the source, derived from file size — the container
 * doesn't report per-track bitrate, so audio is subtracted as a rough constant.
 * Returns 0 when it can't be estimated, which makes callers fall back to the
 * resolution baseline.
 */
export function estimateSourceVideoBitrate(
  fileSize: number,
  duration: number,
  hasAudio: boolean,
): number {
  if (!(duration > 0) || !(fileSize > 0)) return 0
  return Math.max(0, (fileSize * 8) / duration - (hasAudio ? 128_000 : 0))
}

export function planBitrate(
  quality: ExportQuality,
  src: { width: number; height: number; framerate: number; sourceBitrate: number },
): number {
  const base = baselineBitrate(src.width, src.height, src.framerate)
  const p = QUALITY_PRESETS[quality]
  const target = src.sourceBitrate > 0 ? src.sourceBitrate * p.source : base * p.floor
  return Math.round(Math.min(Math.max(target, base * p.floor), base * p.cap))
}

/**
 * H.264 level limits as `[level_idc, MaxMBPS, MaxFS]` (spec Table A-1). Picking
 * the level from both frame size *and* macroblock rate matters: 1080p60 needs
 * Level 4.2, and a too-low level makes the encoder clamp its own rate control.
 */
const AVC_LEVELS: readonly (readonly [number, number, number])[] = [
  [0x1e, 40_500, 1620], // 3.0
  [0x1f, 108_000, 3600], // 3.1
  [0x20, 216_000, 5120], // 3.2
  [0x28, 245_760, 8192], // 4.0
  [0x2a, 522_240, 8704], // 4.2
  [0x32, 589_824, 22_080], // 5.0
  [0x33, 983_040, 36_864], // 5.1
  [0x34, 2_073_600, 36_864], // 5.2
  [0x3c, 4_177_920, 139_264], // 6.0
  [0x3d, 8_355_840, 139_264], // 6.1
  [0x3e, 16_711_680, 139_264], // 6.2
]

/**
 * Codec strings to try, best first: High profile at the lowest sufficient level,
 * then higher levels, then Main, then Baseline. High/Main carry CABAC and
 * B-frames, worth roughly 20-30% quality per bit over Baseline — so Baseline is
 * only ever a last resort, never the default for small frames.
 */
function avcCodecCandidates(width: number, height: number, framerate: number): string[] {
  const frameMBs = Math.ceil(width / 16) * Math.ceil(height / 16)
  const mbRate = frameMBs * framerate
  const start = AVC_LEVELS.findIndex(
    ([, maxMBPS, maxFS]) => maxFS >= frameMBs && maxMBPS >= mbRate,
  )
  const levels = (start === -1 ? AVC_LEVELS.slice(-1) : AVC_LEVELS.slice(start)).map(
    ([level]) => level.toString(16).padStart(2, '0'),
  )
  return [
    ...levels.map((l) => `avc1.6400${l}`), // High
    ...levels.map((l) => `avc1.4D00${l}`), // Main
    ...levels.map((l) => `avc1.42E0${l}`), // Baseline
  ]
}

async function pickSupportedConfig(
  width: number,
  height: number,
  bitrate: number,
  framerate: number,
): Promise<VideoEncoderConfig> {
  for (const codec of avcCodecCandidates(width, height, framerate)) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate,
      latencyMode: 'quality',
      avc: { format: 'avc' },
    }
    const { supported } = await VideoEncoder.isConfigSupported(cfg)
    if (supported) return cfg
  }
  throw new Error('找不到可用的 H.264 編碼器設定')
}

/**
 * Average framerate of the source. Deliberately not clamped down to 60: the
 * encoder gets every decoded frame regardless, so under-reporting the rate makes
 * rate control spread one second of bit budget over two seconds of frames.
 */
function pickFramerate(sampleCount: number, duration: number): number {
  if (sampleCount < 2 || !(duration > 0)) return 30
  return Math.min(240, Math.max(1, Math.round(sampleCount / duration)))
}

function abortReason(signal?: AbortSignal): Error {
  return new Error(signal?.reason instanceof Error ? signal.reason.message : '已取消')
}

export async function exportVideo(opts: ExportOptions): Promise<Blob> {
  const { blob, tracks, watermark, quality = 'original', onProgress, signal } = opts
  if (signal?.aborted) throw abortReason(signal)

  if (!('VideoEncoder' in window)) throw new Error('瀏覽器不支援 VideoEncoder')

  onProgress?.(0, 'demux')
  for (const track of tracks) {
    if (!track.visible) continue
    const text = track.cues.map((c) => c.text).join(' ')
    if (text.trim()) {
      await ensureFontLoaded(track.fontFamily, track.fontSize, text)
    }
  }
  const demux = await demuxMp4(blob)
  if (signal?.aborted) throw abortReason(signal)

  const decoderSupport = await VideoDecoder.isConfigSupported({
    codec: demux.videoCodec,
    codedWidth: demux.width,
    codedHeight: demux.height,
    description: demux.videoDescription,
  })
  if (!decoderSupport.supported) {
    throw new Error(`瀏覽器不支援解碼 ${demux.videoCodec}`)
  }

  const framerate = pickFramerate(demux.videoSamples.length, demux.duration)
  const bitrate = planBitrate(quality, {
    width: demux.width,
    height: demux.height,
    framerate,
    sourceBitrate: estimateSourceVideoBitrate(
      blob.size,
      demux.duration,
      demux.audioSamples.length > 0,
    ),
  })
  const encoderConfig = await pickSupportedConfig(
    demux.width,
    demux.height,
    bitrate,
    framerate,
  )

  const audioPlan = await planAudio(demux)

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
    video: {
      codec: 'avc',
      width: demux.width,
      height: demux.height,
    },
    audio: audioPlan
      ? {
          codec: 'aac',
          sampleRate: demux.audioSampleRate,
          numberOfChannels: demux.audioChannels,
        }
      : undefined,
  })

  const watermarkImg = await loadWatermarkImage(watermark.imageDataUrl)
  if (signal?.aborted) throw abortReason(signal)

  const offscreen = new OffscreenCanvas(demux.width, demux.height)
  // Every frame is read back to convert it to I420 (see ./color), which the CPU
  // backend does far more cheaply than a GPU-backed canvas.
  const ctx = offscreen.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('OffscreenCanvas 2D context 取得失敗')

  // Reused across frames — `new VideoFrame(buffer, ...)` copies its input.
  const i420 =
    demux.width % 2 === 0 && demux.height % 2 === 0
      ? new Uint8Array((demux.width * demux.height * 3) / 2)
      : null

  let encoderError: Error | null = null
  let processedFrames = 0
  const totalFrames = demux.videoSamples.length

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta)
    },
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e))
    },
  })
  encoder.configure(encoderConfig)

  let decoderError: Error | null = null
  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        ctx.clearRect(0, 0, demux.width, demux.height)
        ctx.drawImage(frame, 0, 0, demux.width, demux.height)
        renderFrame(
          ctx,
          {
            width: demux.width,
            height: demux.height,
            time: (frame.timestamp ?? 0) / 1_000_000,
            tracks,
            watermark,
            watermarkImage: watermarkImg,
          },
          false,
        )
        // Handing the canvas straight to VideoFrame tags it sRGB, which makes
        // the encoder re-derive YUV with the BT.601 matrix and label the output
        // smpte170m. For BT.709 sources that's a visible colour shift, so
        // convert with the matching matrix and state the colour space instead.
        let out: VideoFrame
        if (i420 && shouldUseBt709Path(frame.colorSpace, demux.width, demux.height)) {
          const rgba = ctx.getImageData(0, 0, demux.width, demux.height).data
          rgbaToI420Bt709(rgba, demux.width, demux.height, i420)
          out = new VideoFrame(i420, {
            format: 'I420',
            codedWidth: demux.width,
            codedHeight: demux.height,
            timestamp: frame.timestamp,
            duration: frame.duration ?? undefined,
            colorSpace: {
              matrix: 'bt709',
              // Keep whatever the source declared; only the matrix is ours.
              primaries: frame.colorSpace.primaries ?? 'bt709',
              transfer: frame.colorSpace.transfer ?? 'bt709',
              fullRange: false,
            },
          })
        } else {
          out = new VideoFrame(offscreen, {
            timestamp: frame.timestamp,
            duration: frame.duration ?? undefined,
          })
        }
        frame.close()
        encoder.encode(out)
        out.close()
        processedFrames++
        if (processedFrames % 5 === 0 || processedFrames === totalFrames) {
          onProgress?.(processedFrames / totalFrames, 'encode')
        }
      } catch (e) {
        decoderError = e instanceof Error ? e : new Error(String(e))
      }
    },
    error: (e) => {
      decoderError = e instanceof Error ? e : new Error(String(e))
    },
  })
  decoder.configure({
    codec: demux.videoCodec,
    codedWidth: demux.width,
    codedHeight: demux.height,
    description: demux.videoDescription,
    optimizeForLatency: false,
  })

  for (let i = 0; i < demux.videoSamples.length; i++) {
    if (signal?.aborted) break
    const sample = demux.videoSamples[i]
    const chunk = new EncodedVideoChunk({
      type: sample.is_sync ? 'key' : 'delta',
      timestamp: (sample.cts * 1_000_000) / sample.timescale,
      duration: (sample.duration * 1_000_000) / sample.timescale,
      data: sample.data,
    })
    decoder.decode(chunk)

    while (decoder.decodeQueueSize > 32 || encoder.encodeQueueSize > 32) {
      if (signal?.aborted) break
      if (decoderError || encoderError) break
      await new Promise((r) => setTimeout(r, 4))
    }
    if (decoderError || encoderError) break
  }

  try {
    await decoder.flush()
  } catch (e) {
    if (!signal?.aborted) throw e
  }
  if (decoderError) throw decoderError

  try {
    await encoder.flush()
  } catch (e) {
    if (!signal?.aborted) throw e
  }
  if (encoderError) throw encoderError

  decoder.close()
  encoder.close()

  if (signal?.aborted) throw abortReason(signal)

  if (audioPlan?.mode === 'passthrough') {
    // Only attach a decoderConfig when we actually parsed the AudioSpecificConfig.
    // If we passed `description: undefined`, mp4-muxer's Object.assign would clobber
    // the valid AAC config it auto-generates from sampleRate/channels, writing a
    // zero-length esds and producing silent audio.
    const meta: EncodedAudioChunkMetadata | undefined = demux.audioDescription
      ? {
          decoderConfig: {
            codec: demux.audioCodec!,
            sampleRate: demux.audioSampleRate,
            numberOfChannels: demux.audioChannels,
            description: demux.audioDescription,
          },
        }
      : undefined
    for (const sample of demux.audioSamples) {
      const chunk = new EncodedAudioChunk({
        type: sample.is_sync ? 'key' : 'delta',
        timestamp: (sample.cts * 1_000_000) / sample.timescale,
        duration: (sample.duration * 1_000_000) / sample.timescale,
        data: sample.data,
      })
      muxer.addAudioChunk(chunk, meta)
    }
  } else if (audioPlan?.mode === 'transcode') {
    await transcodeAudioToAAC(demux, muxer, signal)
  }

  onProgress?.(1, 'finalize')
  muxer.finalize()
  const buffer = (muxer.target as ArrayBufferTarget).buffer
  return new Blob([buffer], { type: 'video/mp4' })
}

type AudioPlan = { mode: 'passthrough' } | { mode: 'transcode' } | null

async function planAudio(demux: Awaited<ReturnType<typeof demuxMp4>>): Promise<AudioPlan> {
  if (!demux.audioCodec || demux.audioSamples.length === 0) return null
  if (demux.audioCodec.startsWith('mp4a')) return { mode: 'passthrough' }
  if (!('AudioDecoder' in window) || !('AudioEncoder' in window)) return null
  try {
    const decSup = await AudioDecoder.isConfigSupported({
      codec: demux.audioCodec,
      sampleRate: demux.audioSampleRate,
      numberOfChannels: demux.audioChannels,
      description: demux.audioDescription,
    })
    const encSup = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: demux.audioSampleRate,
      numberOfChannels: demux.audioChannels,
      bitrate: 128_000,
    })
    if (decSup.supported && encSup.supported) return { mode: 'transcode' }
  } catch {
    // ignore
  }
  return null
}

async function transcodeAudioToAAC(
  demux: Awaited<ReturnType<typeof demuxMp4>>,
  muxer: Muxer<ArrayBufferTarget>,
  signal: AbortSignal | undefined,
) {
  let encErr: Error | null = null
  let decErr: Error | null = null

  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => {
      encErr = e instanceof Error ? e : new Error(String(e))
    },
  })
  encoder.configure({
    codec: 'mp4a.40.2',
    sampleRate: demux.audioSampleRate,
    numberOfChannels: demux.audioChannels,
    bitrate: 128_000,
  })

  const decoder = new AudioDecoder({
    output: (frame) => {
      try {
        encoder.encode(frame)
        frame.close()
      } catch (e) {
        decErr = e instanceof Error ? e : new Error(String(e))
      }
    },
    error: (e) => {
      decErr = e instanceof Error ? e : new Error(String(e))
    },
  })
  decoder.configure({
    codec: demux.audioCodec!,
    sampleRate: demux.audioSampleRate,
    numberOfChannels: demux.audioChannels,
    description: demux.audioDescription,
  })

  for (const sample of demux.audioSamples) {
    if (signal?.aborted) break
    const chunk = new EncodedAudioChunk({
      type: sample.is_sync ? 'key' : 'delta',
      timestamp: (sample.cts * 1_000_000) / sample.timescale,
      duration: (sample.duration * 1_000_000) / sample.timescale,
      data: sample.data,
    })
    decoder.decode(chunk)
    while (decoder.decodeQueueSize > 32 || encoder.encodeQueueSize > 32) {
      if (signal?.aborted || decErr || encErr) break
      await new Promise((r) => setTimeout(r, 4))
    }
    if (decErr || encErr) break
  }

  try {
    await decoder.flush()
  } catch (e) {
    if (!signal?.aborted) throw e
  }
  if (decErr) throw decErr
  try {
    await encoder.flush()
  } catch (e) {
    if (!signal?.aborted) throw e
  }
  if (encErr) throw encErr
  decoder.close()
  encoder.close()
}
