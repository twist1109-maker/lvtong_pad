/** Incremental multipart parser: chunks may end anywhere, including inside JPEG headers. */
const MAX_FRAME = 8 * 1024 * 1024
const MAX_HEADER = 8192
const ascii = new TextDecoder('ascii')
const bytes = new TextEncoder()

export function mjpegBoundary(contentType: string): string {
  if (!/^multipart\/x-mixed-replace\s*;/i.test(contentType)) throw new Error('非MJPEG视频流')
  const match = /boundary\s*=\s*(?:"([^"\r\n]+)"|([^;"\s]+))/i.exec(contentType)
  const boundary = match?.[1] ?? match?.[2] ?? ''
  if (!boundary || boundary.length > 200 || /[^\x20-\x7e]/.test(boundary)) throw new Error('视频分隔符无效')
  return boundary
}

function indexOf(data: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= data.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (data[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

export class MjpegDecoder {
  private buffer: Uint8Array = new Uint8Array()
  private state: 'boundary' | 'headers' | 'body' | 'done' = 'boundary'
  private length: number | null = null
  private marker: Uint8Array
  private separator: Uint8Array
  private headerEnd = bytes.encode('\r\n\r\n')

  constructor(boundary: string) {
    this.marker = bytes.encode('--' + boundary)
    this.separator = bytes.encode('\r\n--' + boundary)
  }

  push(chunk: Uint8Array): Uint8Array[] {
    if (this.state === 'done') return []
    if (this.buffer.length + chunk.length > MAX_FRAME + MAX_HEADER) throw new Error('视频帧过大')
    const combined = new Uint8Array(this.buffer.length + chunk.length)
    combined.set(this.buffer); combined.set(chunk, this.buffer.length)
    this.buffer = combined
    const frames: Uint8Array[] = []
    while (true) {
      if (this.state === 'boundary') {
        const start = indexOf(this.buffer, this.marker)
        if (start < 0) {
          if (this.buffer.length > MAX_HEADER) throw new Error('视频分隔符缺失')
          break
        }
        const end = start + this.marker.length
        if (this.buffer.length < end + 2) break
        const suffix = ascii.decode(this.buffer.subarray(end, end + 2))
        if (suffix === '--') { this.state = 'done'; this.buffer = new Uint8Array(); break }
        if (suffix !== '\r\n') throw new Error('视频分隔符无效')
        this.buffer = this.buffer.subarray(end + 2)
        this.state = 'headers'
      }
      if (this.state === 'headers') {
        const end = indexOf(this.buffer, this.headerEnd)
        if (end < 0) {
          if (this.buffer.length > MAX_HEADER) throw new Error('视频帧头过大')
          break
        }
        if (end > MAX_HEADER) throw new Error('视频帧头过大')
        const header = ascii.decode(this.buffer.subarray(0, end))
        const type = /^content-type:\s*([^\r\n]+)/im.exec(header)?.[1]?.trim()
        if (type && !/^image\/jpeg(?:\s*;|$)/i.test(type)) throw new Error('视频帧类型无效')
        const rawLength = /^content-length:\s*([^\r\n]+)/im.exec(header)?.[1]?.trim()
        this.length = rawLength === undefined ? null : Number(rawLength)
        if (rawLength !== undefined && (!/^\d+$/.test(rawLength) || !this.length || this.length > MAX_FRAME)) {
          throw new Error('视频帧长度无效')
        }
        this.buffer = this.buffer.subarray(end + 4)
        this.state = 'body'
      }
      if (this.state === 'body') {
        const end = this.length ?? indexOf(this.buffer, this.separator)
        if (end < 0 || this.buffer.length < end) break
        if (end > MAX_FRAME) throw new Error('视频帧过大')
        const frame = this.buffer.slice(0, end)
        if (frame.length < 4 || frame[0] !== 255 || frame[1] !== 216 || frame[end - 2] !== 255 || frame[end - 1] !== 217) {
          throw new Error('视频帧损坏')
        }
        frames.push(frame)
        this.buffer = this.buffer.subarray(end + (this.length === null ? 2 : 0))
        this.state = 'boundary'
      }
    }
    return frames
  }
}
