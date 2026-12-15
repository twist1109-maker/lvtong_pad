<script setup lang="ts">
/**
 * 车身点云竖线测量 + 任意框图（移植自 captures_demo）
 * - 三视图均可画框；框完成后裁切 emit 到实时视频区
 * - 车顶/车侧：额外支持拖竖线测距
 * - 不做暗化、不做保存
 */
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { cropLoadedImage, type CropBoxPayload } from '@/utils/cropPreview'
import type { ProcessOptions } from '@/utils/imageProcess'

export type BodyPcView = 'body' | 'top' | 'side'

const props = defineProps<{
  imageUrl?: string
  /** 成对原图对应的预览 temp URL；缺省用 imageUrl（车身）；透视色阶后仍指向源 temp */
  sourceTempUrl?: string
  processingOptions?: ProcessOptions
  view: BodyPcView
  /** 投影原图的米/像素，跟随后端降分辨率同步更新。 */
  metersPerPixel?: number
  placeholder?: string
  /** 无图占位文字色调：default 灰 / occupied 红 / waiting 绿 */
  placeholderTone?: 'default' | 'occupied' | 'waiting'
  /** 允许拖框截图；Vue省略布尔属性时为false，透视图需显式传true。 */
  captureMode?: boolean
}>()

const emit = defineEmits<{
  crop: [payload: CropBoxPayload]
  captureError: [message: string]
}>()

const PIXEL_TO_METER = 0.01
const HIT_PX = 12
const POINT_LUMA_MAX = 250
const COL_RADIUS = 2
const MIN_BOX_PX = 8
/** 点云索引最长边；全分辨率扫描万级宽图会卡死主线程 */
const INDEX_MAX_EDGE = 1600

type PointIndex = {
  headX: number
  tailX: number
  globalMinY: number
  globalMaxY: number
  colMinY: Int32Array
  colMaxY: Int32Array
  pointCount: number
}

type Box = {
  id: number
  x1: number
  y1: number
  x2: number
  y2: number
  label: string
}

/** 仅车顶/车侧做点云竖线测距 */
const canMeasure = computed(() => props.view === 'top' || props.view === 'side')

const stageRef = ref<HTMLElement | null>(null)
const fitRef = ref<HTMLElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)

// 显示帧与原图引用一起提交，加载下一帧时始终保留当前帧。
const displayedUrl = ref('')
const displayedSource = ref('')
const fitted = ref(false)
type FrameRequest = { url: string; source: string; view: BodyPcView; processingOptions?: ProcessOptions }
type DecodedFrame = FrameRequest & { image: HTMLImageElement }
let generation = 0
let loadingImage: HTMLImageElement | null = null
let latestRequest: FrameRequest | null = null
let pendingFrame: DecodedFrame | null = null
let displayedFrame: DecodedFrame | null = null
const imgW = ref(0)
const imgH = ref(0)
const ready = computed(() => imgW.value > 0 && imgH.value > 0)
const index = ref<PointIndex | null>(null)
const linePosition = ref(0.35)
const draggingLine = ref(false)
const drawingBox = ref(false)
const draftStart = ref<{ x: number; y: number } | null>(null)
const draftEnd = ref<{ x: number; y: number } | null>(null)
const boxes = ref<Box[]>([])
const selectedBoxId = ref<number | null>(null)
let nextBoxId = 1

const measure = reactive({
  span: '—',
  toHead: '—',
  length: '—',
  tickTop: null as number | null,
  tickBot: null as number | null,
})

const spanLabel = computed(() => (props.view === 'top' ? '车宽' : '车高'))
const flipLabel = computed(() => linePosition.value > 0.72)
const placeholderToneClass = computed(() => {
  const tone = props.placeholderTone ?? 'default'
  if (tone === 'occupied') return 'tone-occupied'
  if (tone === 'waiting') return 'tone-waiting'
  return 'tone-default'
})

const draftStyle = computed(() => {
  if (!drawingBox.value || !draftStart.value || !draftEnd.value || imgW.value <= 0) {
    return null
  }
  const r = normalizeRect(draftStart.value, draftEnd.value)
  return boxToStyle(r)
})

function meters(px: number) {
  const resolution = props.metersPerPixel
  return px * (resolution && Number.isFinite(resolution) && resolution > 0 ? resolution : PIXEL_TO_METER)
}

function fmt(m: number) {
  return `${m.toFixed(2)} m`
}

function normalizeRect(a: { x: number; y: number }, b: { x: number; y: number }) {
  return {
    x1: Math.round(Math.min(a.x, b.x)),
    y1: Math.round(Math.min(a.y, b.y)),
    x2: Math.round(Math.max(a.x, b.x)),
    y2: Math.round(Math.max(a.y, b.y)),
  }
}

function boxToStyle(box: { x1: number; y1: number; x2: number; y2: number }) {
  if (imgW.value <= 0 || imgH.value <= 0) return {}
  return {
    left: `${(box.x1 / imgW.value) * 100}%`,
    top: `${(box.y1 / imgH.value) * 100}%`,
    width: `${((box.x2 - box.x1) / imgW.value) * 100}%`,
    height: `${((box.y2 - box.y1) / imgH.value) * 100}%`,
  }
}

function buildPointCloudIndex(img: HTMLImageElement): PointIndex | null {
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (nw <= 0 || nh <= 0) return null

  // 缩到 INDEX_MAX_EDGE 再扫；结果坐标映射回 natural，避免万级宽图卡死主线程
  const edge = Math.max(nw, nh)
  const down = edge > INDEX_MAX_EDGE ? INDEX_MAX_EDGE / edge : 1
  const w = Math.max(1, Math.round(nw * down))
  const h = Math.max(1, Math.round(nh * down))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)

  const colMinY = new Int32Array(nw)
  const colMaxY = new Int32Array(nw)
  colMinY.fill(-1)
  colMaxY.fill(-1)

  let headX = nw
  let tailX = -1
  let globalMinY = nh
  let globalMaxY = -1
  let pointCount = 0

  for (let y = 0; y < h; y++) {
    const natY = Math.min(nh - 1, Math.round((y * nh) / h))
    const row = y * w * 4
    for (let x = 0; x < w; x++) {
      const i = row + x * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const a = data[i + 3]
      if (a < 16) continue
      if ((r + g + b) / 3 >= POINT_LUMA_MAX) continue

      const natX = Math.min(nw - 1, Math.round((x * nw) / w))
      pointCount++
      if (natX < headX) headX = natX
      if (natX > tailX) tailX = natX
      if (natY < globalMinY) globalMinY = natY
      if (natY > globalMaxY) globalMaxY = natY
      if (colMinY[natX] < 0 || natY < colMinY[natX]) colMinY[natX] = natY
      if (natY > colMaxY[natX]) colMaxY[natX] = natY
    }
  }

  if (pointCount === 0 || tailX < headX) return null
  return { headX, tailX, globalMinY, globalMaxY, colMinY, colMaxY, pointCount }
}

function spanAtLine(lineX: number) {
  const idx = index.value
  if (!idx) return null
  const x0 = Math.round(lineX)
  let minY = Infinity
  let colMax = -Infinity
  let hit = false

  for (let dx = -COL_RADIUS; dx <= COL_RADIUS; dx++) {
    const x = x0 + dx
    if (x < 0 || x >= imgW.value) continue
    const cMin = idx.colMinY[x]
    const cMax = idx.colMaxY[x]
    if (cMin < 0) continue
    hit = true
    if (cMin < minY) minY = cMin
    if (cMax > colMax) colMax = cMax
  }

  if (!hit) return null
  const maxY = props.view === 'side' ? Math.max(colMax, idx.globalMaxY) : colMax
  return { minY, maxY, spanPx: maxY - minY }
}

function updateMeasure() {
  if (!canMeasure.value || imgW.value <= 0) {
    measure.span = '—'
    measure.toHead = '—'
    measure.length = '—'
    measure.tickTop = null
    measure.tickBot = null
    return
  }

  const lineXPx = linePosition.value * imgW.value
  const idx = index.value
  if (!idx) {
    measure.span = '—'
    measure.toHead = '—'
    measure.length = '—'
    measure.tickTop = null
    measure.tickBot = null
    return
  }

  const lengthPx = idx.tailX - idx.headX
  const toHeadPx = Math.max(0, lineXPx - idx.headX)
  measure.length = fmt(meters(lengthPx))
  measure.toHead = fmt(meters(toHeadPx))

  const span = spanAtLine(lineXPx)
  if (!span) {
    measure.span = '—'
    measure.tickTop = null
    measure.tickBot = null
    return
  }
  measure.span = fmt(meters(span.spanPx))
  measure.tickTop = (span.minY / imgH.value) * 100
  measure.tickBot = (span.maxY / imgH.value) * 100
}

function currentMeasureLabel() {
  if (props.view === 'body') return '标注'
  if (props.view === 'top') {
    return measure.span !== '—' ? `车宽 ${measure.span}` : '车宽'
  }
  if (measure.length !== '—') return `车长 ${measure.length}`
  if (measure.span !== '—') return `车高 ${measure.span}`
  return '标注'
}

function clearBoxes() {
  boxes.value = []
  selectedBoxId.value = null
  draftStart.value = null
  draftEnd.value = null
  drawingBox.value = false
}

function resetState() {
  clearBoxes()
  index.value = null
  imgW.value = 0
  imgH.value = 0
  linePosition.value = 0.35
  draggingLine.value = false
  updateMeasure()
}

function commitFrame(frame: DecodedFrame) {
  if (drawingBox.value || draggingLine.value) {
    pendingFrame = frame
    return
  }
  pendingFrame = null
  displayedFrame = frame
  displayedUrl.value = frame.url
  displayedSource.value = frame.source
  imgW.value = frame.image.naturalWidth
  imgH.value = frame.image.naturalHeight
  clearBoxes()
  index.value = null
  updateMeasure()
  nextTick(() => {
    updateFitSize()
    bindFitResize()
  })
  if (!canMeasure.value) return
  const currentGeneration = generation
  window.setTimeout(() => {
    if (currentGeneration !== generation || displayedUrl.value !== frame.url) return
    try {
      index.value = buildPointCloudIndex(frame.image)
    } catch (err) {
      console.error('[BodyPointCloudPanel] 点云扫描失败', err)
      index.value = null
    }
    linePosition.value = index.value ? (index.value.headX + index.value.tailX) / 2 / imgW.value : 0.5
    updateMeasure()
  }, 0)
}

function flushPendingFrame() {
  if (pendingFrame && !drawingBox.value && !draggingLine.value) {
    const frame = pendingFrame
    pendingFrame = null
    commitFrame(frame)
  } else {
    updateFitSize()
  }
}

async function loadNextFrame() {
  if (loadingImage || !latestRequest) return
  const frame = latestRequest
  latestRequest = null
  const currentGeneration = generation
  const image = new Image()
  loadingImage = image
  image.src = frame.url
  try {
    await image.decode()
    if (currentGeneration === generation && image.naturalWidth > 0) commitFrame({ ...frame, image })
  } catch {
    if (currentGeneration === generation && !latestRequest) emit('captureError', '影像加载失败，已保留上一帧')
  } finally {
    if (loadingImage === image) loadingImage = null
    if (currentGeneration === generation) void loadNextFrame()
  }
}

function clearFrame() {
  generation++
  if (loadingImage) loadingImage.src = ''
  loadingImage = null
  latestRequest = null
  pendingFrame = null
  displayedFrame = null
  fitted.value = false
  displayedUrl.value = displayedSource.value = ''
  resetState()
}

function clientToNatural(clientX: number, clientY: number) {
  const rect = fitRef.value?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0 || imgW.value <= 0) {
    return { x: 0, y: 0 }
  }
  return {
    x: Math.min(imgW.value, Math.max(0, ((clientX - rect.left) / rect.width) * imgW.value)),
    y: Math.min(imgH.value, Math.max(0, ((clientY - rect.top) / rect.height) * imgH.value)),
  }
}

function clientXToPosition(clientX: number) {
  const rect = fitRef.value?.getBoundingClientRect()
  if (!rect || rect.width <= 0) return linePosition.value
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
}

function isNearLine(clientX: number) {
  const rect = fitRef.value?.getBoundingClientRect()
  if (!rect) return false
  const lineX = rect.width * linePosition.value
  return Math.abs(clientX - rect.left - lineX) <= HIT_PX
}

function emitCrop(box: Box) {
  const sourceTempUrl = displayedSource.value
  try {
    if (!displayedFrame) throw new Error('图片尚未加载，无法截图')
    const fallbackImage = cropLoadedImage(displayedFrame.image, box)
    emit('crop', { x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2, sourceTempUrl, displayWidth: imgW.value, displayHeight: imgH.value, fallbackImage,
      ...(displayedFrame.processingOptions ? { processingOptions: { ...displayedFrame.processingOptions } } : {}) })
  } catch (error) {
    emit('captureError', error instanceof Error ? error.message : '截图失败，请重新框选')
  }
}

/** 等比放大铺满 stage（可放大可缩小，不超过容器），保证 .fit 与可见图同尺寸以便框图对齐 */
function updateFitSize() {
  const stage = stageRef.value
  const fit = fitRef.value
  if (!stage || !fit || imgW.value <= 0 || imgH.value <= 0 || drawingBox.value || draggingLine.value) return
  const sw = stage.clientWidth
  const sh = stage.clientHeight
  if (sw <= 0 || sh <= 0) return
  const scale = Math.min(sw / imgW.value, sh / imgH.value)
  const w = Math.max(1, Math.floor(imgW.value * scale))
  const h = Math.max(1, Math.floor(imgH.value * scale))
  fit.style.width = `${w}px`
  fit.style.height = `${h}px`
  if (!fitted.value) {
    fit.getBoundingClientRect() // 首帧直接适应窗口，后续尺寸变化才做短过渡。
    fitted.value = true
  }
}

let fitResizeObserver: ResizeObserver | null = null

function bindFitResize() {
  fitResizeObserver?.disconnect()
  fitResizeObserver = null
  const stage = stageRef.value
  if (!stage || typeof ResizeObserver === 'undefined') return
  fitResizeObserver = new ResizeObserver(() => updateFitSize())
  fitResizeObserver.observe(stage)
}

function onPointerDown(e: PointerEvent) {
  if (!displayedUrl.value || imgW.value <= 0) return
  if (e.button !== 0) return

  const target = e.target as HTMLElement
  if (target.closest('.box-rect')) return

  const stage = stageRef.value
  if (!stage) return

  // 过渡中开始框选时固定当前可见尺寸，整次手势使用同一帧及坐标系。
  const fit = fitRef.value
  if (fit) {
    // 页面可能整体transform缩放；冻结必须使用布局CSS尺寸，不能写回屏幕像素。
    const style = getComputedStyle(fit)
    const width = style.width
    const height = style.height
    fit.style.width = width
    fit.style.height = height
  }

  if (canMeasure.value && isNearLine(e.clientX)) {
    draggingLine.value = true
    drawingBox.value = false
    stage.setPointerCapture(e.pointerId)
    return
  }

  if (props.captureMode === false) return

  // 开始画新框：影像上旧框先消失；右侧预览等松手裁切成功后再更新（不在此处 emit）
  boxes.value = []
  selectedBoxId.value = null

  drawingBox.value = true
  draggingLine.value = false
  draftStart.value = clientToNatural(e.clientX, e.clientY)
  draftEnd.value = { ...draftStart.value }
  stage.setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (drawingBox.value && draftStart.value) {
    draftEnd.value = clientToNatural(e.clientX, e.clientY)
    return
  }
  if (!draggingLine.value) return
  linePosition.value = clientXToPosition(e.clientX)
  updateMeasure()
}

function onPointerUp(e: PointerEvent) {
  const stage = stageRef.value
  if (drawingBox.value && draftStart.value && draftEnd.value) {
    drawingBox.value = false
    try {
      stage?.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    const r = normalizeRect(draftStart.value, draftEnd.value)
    draftStart.value = null
    draftEnd.value = null
    if (r.x2 - r.x1 >= MIN_BOX_PX && r.y2 - r.y1 >= MIN_BOX_PX) {
      const id = nextBoxId++
      const box: Box = { id, ...r, label: currentMeasureLabel() }
      boxes.value.push(box)
      selectedBoxId.value = id
      emitCrop(box)
    }
    flushPendingFrame()
    return
  }

  if (!draggingLine.value) return
  draggingLine.value = false
  try {
    stage?.releasePointerCapture(e.pointerId)
  } catch {
    /* ignore */
  }
  flushPendingFrame()
}

function onPointerCancel(e: PointerEvent) {
  drawingBox.value = draggingLine.value = false
  draftStart.value = draftEnd.value = null
  if (stageRef.value?.hasPointerCapture(e.pointerId)) stageRef.value.releasePointerCapture(e.pointerId)
  flushPendingFrame()
}

function onSelectBox(id: number, e: PointerEvent) {
  e.stopPropagation()
  e.preventDefault()
  selectedBoxId.value = id
}

watch(() => props.metersPerPixel, updateMeasure)
watch(() => props.captureMode, () => {
  drawingBox.value = false
  draftStart.value = draftEnd.value = null
  flushPendingFrame()
})
watch(
  () => [props.imageUrl, props.sourceTempUrl, props.view, props.processingOptions] as const,
  ([url, source, view, processingOptions], previous) => {
    if (!url) { clearFrame(); return }
    if (previous && previous[2] !== view) clearFrame()
    latestRequest = { url, source: (source || url).trim(), view,
      ...(processingOptions ? { processingOptions: { ...processingOptions } } : {}) }
    void loadNextFrame()
  },
  { immediate: true },
)

onMounted(() => {
  bindFitResize()
})

onUnmounted(() => {
  fitResizeObserver?.disconnect()
  fitResizeObserver = null
  clearFrame()
})

defineExpose({
  clearBoxes: () => { clearBoxes(); flushPendingFrame() },
  ready,
  getImageSnapshot: (): CropBoxPayload => {
    if (!displayedFrame || !ready.value) throw new Error('图片尚未加载，无法预览')
    const image = displayedFrame.image
    return { x1: 0, y1: 0, x2: image.naturalWidth, y2: image.naturalHeight,
      sourceTempUrl: displayedFrame.source, displayWidth: image.naturalWidth, displayHeight: image.naturalHeight,
      fallbackImage: '',
      ...(displayedFrame.processingOptions ? { processingOptions: { ...displayedFrame.processingOptions } } : {}) }
  },
  getPreviewImage: () => {
    const image = displayedFrame?.image
    if (!image || !ready.value) throw new Error('图片尚未加载，无法预览')
    // 从已加载图像读取，临时接口过期后仍可查看；保留当前透视色阶与伪彩。
    return cropLoadedImage(image, { x1: 0, y1: 0, x2: image.naturalWidth, y2: image.naturalHeight })
  },
})
</script>

<template>
  <div class="body-pc" :class="{ interactive: !!displayedUrl, 'has-fit': fitted }">
    <template v-if="!displayedUrl">
      <span class="body-pc-placeholder" :class="placeholderToneClass">
        {{ placeholder ?? '车身影像' }}
      </span>
    </template>
    <div
      v-else
      ref="stageRef"
      class="stage"
      :class="{
        'is-dragging': draggingLine,
        'is-drawing-box': drawingBox,
        'capture-mode': captureMode,
      }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
    >
      <div ref="fitRef" class="fit">
        <img ref="imgRef" :src="displayedUrl" class="body-image" alt="" draggable="false" />

        <template v-if="canMeasure">
          <div class="vline" :style="{ left: `${linePosition * 100}%` }">
            <span class="vline-dot" />
            <span
              v-if="measure.tickTop != null"
              class="vline-tick"
              :style="{ top: `${measure.tickTop}%` }"
            />
            <span
              v-if="measure.tickBot != null"
              class="vline-tick"
              :style="{ top: `${measure.tickBot}%` }"
            />
          </div>

          <aside class="measure-label" :class="{ 'flip-left': flipLabel }" :style="{ left: `${linePosition * 100}%` }">
            <div class="row">
              <span class="k">{{ spanLabel }}</span>
              <span class="v">{{ measure.span }}</span>
            </div>
            <div class="row">
              <span class="k">线→车头</span>
              <span class="v">{{ measure.toHead }}</span>
            </div>
            <div class="row">
              <span class="k">车长</span>
              <span class="v">{{ measure.length }}</span>
            </div>
          </aside>
        </template>

        <div class="boxes-layer">
          <div
            v-for="box in boxes"
            :key="box.id"
            class="box-rect"
            :class="{ 'is-selected': box.id === selectedBoxId }"
            :style="boxToStyle(box)"
            @pointerdown="onSelectBox(box.id, $event)"
          >
            <span v-if="box.label" class="box-tag">{{ box.label }}</span>
          </div>
          <div v-if="draftStyle" class="box-rect is-draft" :style="draftStyle" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
@use '@/styles/variables.scss' as *;

.body-pc {
  width: 100%;
  flex: 1;
  min-height: 0;
  background: #fff;
  border-bottom: 2px solid $border-color;
  border-radius: 0 0 12px 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  position: relative;
}
.capture-mode { cursor: crosshair; }
.capture-hint { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); padding: 5px 9px; background: #ffffffed; color: #42594f; white-space: nowrap; font-size: 13px; pointer-events: none; }

.body-pc-placeholder {
  font-family: 'SimSun', '新宋体', serif;
  font-size: 72px;
  font-weight: bold;
  color: #bbb;
  line-height: 1;
  user-select: none;
}

.body-pc-placeholder.tone-occupied {
  color: #e53935;
}

.body-pc-placeholder.tone-waiting {
  color: #1afa29;
}

.stage {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}

.body-pc.interactive .stage {
  cursor: crosshair;
}

.body-pc.interactive .stage.is-dragging {
  cursor: ew-resize;
}

.fit {
  width: 1px;
  height: 1px;
  position: relative;
  line-height: 0;
  flex-shrink: 0;
}

.has-fit .fit { transition: width 140ms linear, height 140ms linear; }

.is-drawing-box .fit, .is-dragging .fit { transition: none; }

.body-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  pointer-events: none;
}

.vline {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: #ff3030;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35);
  pointer-events: none;
  z-index: 2;
}

.vline-dot {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border-radius: 50%;
  background: #fff;
  border: 2px solid #ff3030;
  box-shadow: 0 0 4px rgba(0, 0, 0, 0.5);
}

.vline-tick {
  position: absolute;
  left: 50%;
  width: 14px;
  height: 2px;
  margin-left: -7px;
  background: #ffcf5a;
  box-shadow: 0 0 2px rgba(0, 0, 0, 0.5);
  pointer-events: none;
}

.measure-label {
  position: absolute;
  top: 50%;
  transform: translate(10px, -50%);
  z-index: 3;
  min-width: 132px;
  padding: 8px 10px;
  background: rgba(8, 22, 18, 0.88);
  border: 1px solid rgba(95, 187, 158, 0.55);
  border-radius: 6px;
  pointer-events: none;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
  color: #e8f5f0;
}

.measure-label.flip-left {
  transform: translate(calc(-100% - 10px), -50%);
}

.measure-label .row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  line-height: 1.45;
  font-size: 12px;
}

.measure-label .k {
  color: #8aada0;
  white-space: nowrap;
}

.measure-label .v {
  color: #5fbb9e;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  white-space: nowrap;
}

.boxes-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
}

.box-rect {
  position: absolute;
  border: 2px solid #ff3030;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
  background: rgba(255, 48, 48, 0.08);
  pointer-events: auto;
  box-sizing: border-box;
}

.box-rect.is-draft {
  border-style: dashed;
  pointer-events: none;
  z-index: 5;
}

.box-rect.is-selected {
  border-color: #ffcf5a;
  background: rgba(255, 207, 90, 0.12);
}

.box-tag {
  position: absolute;
  left: 0;
  top: 0;
  transform: translateY(-100%);
  margin-top: -2px;
  padding: 2px 6px;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  color: #5fbb9e;
  background: rgba(8, 22, 18, 0.88);
  border: 1px solid rgba(95, 187, 158, 0.45);
  border-radius: 3px;
  pointer-events: none;
}
</style>
