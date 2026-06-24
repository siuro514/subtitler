import type { VideoMeta } from '@/types'

const ACCEPTED_MIME = ['video/mp4', 'video/quicktime']
const ACCEPTED_EXT = ['mp4', 'mov', 'm4v']
export const VIDEO_ACCEPT_ATTR = '.mp4,.mov,.m4v'
const MAX_SIZE = 1024 * 1024 * 1024

export function readVideoMeta(file: File): Promise<VideoMeta> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    v.playsInline = true
    v.src = url

    let done = false
    const finish = () => {
      if (done) return
      if (v.videoWidth > 0 && v.videoHeight > 0 && isFinite(v.duration) && v.duration > 0) {
        done = true
        const meta: VideoMeta = {
          name: file.name,
          type: file.type,
          size: file.size,
          duration: v.duration,
          width: v.videoWidth,
          height: v.videoHeight,
        }
        URL.revokeObjectURL(url)
        resolve(meta)
      }
    }
    v.onloadedmetadata = finish
    v.onloadeddata = finish
    v.ondurationchange = finish
    v.onerror = () => {
      if (done) return
      done = true
      URL.revokeObjectURL(url)
      reject(new Error('無法讀取影片 metadata'))
    }
    setTimeout(() => {
      if (done) return
      done = true
      URL.revokeObjectURL(url)
      reject(new Error('讀取影片 metadata 超時'))
    }, 15000)
  })
}

/** Validate a chosen file and read its metadata. Throws on rejection. */
export async function loadVideoFile(file: File): Promise<{ file: File; meta: VideoMeta }> {
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  if (!ACCEPTED_MIME.includes(file.type) && !ACCEPTED_EXT.includes(ext)) {
    throw new Error('只支援 MP4 / MOV 格式')
  }
  if (file.size > MAX_SIZE) {
    throw new Error('檔案超過 1GB，瀏覽器可能跑不動')
  }
  const meta = await readVideoMeta(file)
  return { file, meta }
}
