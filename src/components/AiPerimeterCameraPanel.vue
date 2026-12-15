<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { appConfig } from '@/config/env'
import { MjpegDecoder, mjpegBoundary } from '@/utils/mjpeg'

const canvasRef = ref<HTMLCanvasElement | null>(null)
const playing = ref(false)
const hint = ref('AI视频连接中…')
let disposed = false
let controller: AbortController | undefined
let retryTimer: ReturnType<typeof setTimeout> | undefined
let frameTimer: ReturnType<typeof setTimeout> | undefined

async function start() {
  if (disposed) return
  const connection = new AbortController()
  controller = connection
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let retryAllowed = true
  playing.value = false
  hint.value = 'AI视频连接中…'
  const renewDeadline = () => {
    clearTimeout(frameTimer)
    frameTimer = setTimeout(() => connection.abort(), 8000)
  }
  renewDeadline()
  try {
    const token = localStorage.getItem('lvtong_token') || sessionStorage.getItem('lvtong_token')
    const response = await fetch(`${appConfig.apiBaseUrl}/device/perimeter/left/stream`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      cache: 'no-store', signal: connection.signal,
    })
    if (response.status === 401) {
      retryAllowed = false
      throw new Error('登录已过期，请重新登录')
    }
    if (!response.ok || !response.body) throw new Error('AI视频不可用，正在重试…')
    const decoder = new MjpegDecoder(mjpegBoundary(response.headers.get('Content-Type') || ''))
    reader = response.body.getReader()
    while (!disposed && !connection.signal.aborted) {
      const { done, value } = await reader.read()
      if (done) throw new Error('AI视频已断开，正在重试…')
      const frames = decoder.push(value)
      const frame = frames[frames.length - 1]
      if (!frame) continue
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(frame)], { type: 'image/jpeg' }))
      try {
        if (disposed || connection.signal.aborted) break
        const canvas = canvasRef.value
        const context = canvas?.getContext('2d')
        if (!canvas || !context) throw new Error('浏览器无法显示AI视频')
        if (canvas.width !== bitmap.width) canvas.width = bitmap.width
        if (canvas.height !== bitmap.height) canvas.height = bitmap.height
        context.drawImage(bitmap, 0, 0)
        playing.value = true
        renewDeadline()
      } finally { bitmap.close() }
    }
  } catch (error) {
    if (!disposed) {
      hint.value = connection.signal.aborted ? 'AI视频超时，正在重试…'
        : error instanceof Error ? error.message : 'AI视频连接失败，正在重试…'
    }
  } finally {
    playing.value = false
    clearTimeout(frameTimer)
    connection.abort()
    await reader?.cancel().catch(() => {})
    if (!disposed && retryAllowed) retryTimer = setTimeout(() => void start(), 3000)
  }
}

onMounted(() => void start())
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(retryTimer)
  clearTimeout(frameTimer)
  controller?.abort()
})
</script>

<template>
  <section class="perimeter-camera" aria-label="周界左">
    <h3>周界左</h3>
    <div class="video-panel">
      <canvas ref="canvasRef" aria-label="周界左AI视频" />
      <div v-if="!playing" class="video-status">{{ hint }}</div>
    </div>
  </section>
</template>

<style scoped lang="scss">
.perimeter-camera {
  min-width: 0;
  border: 1px solid #b9ddd1;
  background: #f0f9f5;
  h3 { margin: 0; padding: 10px; color: #2c3e50; font-size: 18px; }
}
.video-panel {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #000;
  canvas { width: 100%; height: 100%; object-fit: contain; }
}
.video-status {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  color: #ddd;
  background: #000;
  overflow-wrap: anywhere;
}
</style>
