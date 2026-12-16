<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ApiError, request } from '@/api/request'
import { appConfig } from '@/config/env'
import type { SessionSnapshot } from '@/services/inspectionSessionSync'

type Photo = { id: string; kind: string; url: string; adopted: boolean }
type Item = { uuid: string; phone: string; plate: string; received_at: number; ocr_status: string;
  recommendation: 'match' | 'pending' | 'mismatch'; usage: string; photos: Photo[] }
type Selection = { uuid: string; plate: string; phone: string; photos: { uuid: string; photo_id: string; plate?: string }[] }
type SelectionSnapshot = SessionSnapshot & { intakeSelection?: Selection }
type State = { items: Item[]; total: number; sessionId: string; revision: number; phase: string;
  selection: Selection | null; enabled: boolean; station_id: string;
  plate: string; sync: { last_error: string; last_success: number | null } | null }
const props = defineProps<{ session: SessionSnapshot | null; beforeChange: () => Promise<void>; tile?: boolean }>()
const emit = defineEmits<{ changed: [snapshot: SessionSnapshot] }>()
const state = ref<State | null>(null)
const open = ref(false), earlier = ref(false), query = ref(''), offset = ref(0)
const preview = ref<Item | null>(null), error = ref(''), busy = ref(false)
const retaking = ref(false), retakeNotice = ref('')
const allowMismatch = ref(false), selectedPhotoId = ref('')
const trigger = ref<HTMLButtonElement | null>(null), dialog = ref<HTMLElement | null>(null)
const queryInput = ref<HTMLInputElement | null>(null), loadingPhotos = ref(false), fetchError = ref('')
const loading = ref(false)
let refreshPending = false, photoController: AbortController | undefined
const currentPage = computed(() => Math.floor(offset.value / 20) + 1)
const totalPages = computed(() => Math.max(1, Math.ceil((state.value?.total || 0) / 20)))
const photos = ref<{ id: string; kind: string; blob: string }[]>([])
let timer: ReturnType<typeof setTimeout> | undefined, disposed = false, generation = 0, photoGeneration = 0
const active = computed(() => props.session?.phase === 'detecting')
const matched = computed(() => state.value?.items.filter(i => i.recommendation === 'match').length || 0)
const conflict = computed(() => {
  const current = state.value
  if (!current?.plate) return false
  const plate = current.plate.replace(/\s/g, '').toUpperCase()
  return current.selection?.photos.some(photo => photo.plate && photo.plate.replace(/\s/g, '').toUpperCase() !== plate) || false
})
const currentPhoto = computed(() => preview.value?.photos.find(p => p.id === selectedPhotoId.value))
const currentBlob = computed(() => photos.value.find(p => p.id === selectedPhotoId.value)?.blob)
const currentCategory = computed(() => currentPhoto.value?.kind === 'goods' ? 'goods' : 'license')
const photoLabel = (kind: string) => kind === 'license_main' ? '主车行驶证' : kind === 'license_trailer' ? '挂车行驶证' : '货物照'
function cycleCategory(category: 'license' | 'goods') {
  const group = preview.value?.photos.filter(p => category === 'goods' ? p.kind === 'goods' : p.kind !== 'goods') || []
  const index = group.findIndex(p => p.id === selectedPhotoId.value)
  selectedPhotoId.value = group[(index + 1) % group.length]?.id || ''
}
const usage = (item: Item) => item.usage === 'current' ? '本次已选' : item.usage === 'used' ? '历史已使用' : '未关联'
const recommend = (item: Item) => ({ match: '车牌一致', pending: '待核对', mismatch: '车牌不一致' }[item.recommendation])
const ocrLabel = (status: string) => ({ pending: '等待识别', running: '识别中', done: '识别完成', failed: '识别失败，可人工核对' }[status] || '状态未知')
const timestamp = (seconds: number) => new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false })

async function refresh() {
  if (disposed || busy.value) return
  if (loading.value) { refreshPending = true; return }
  loading.value = true
  const epoch = generation, sid = props.session?.sessionId
  try {
    const params = new URLSearchParams({ q: query.value, earlier: earlier.value ? '1' : '0', offset: String(offset.value), limit: '20' })
    const result = await request<State>('/driver-intake/candidates?' + params)
    if (disposed || epoch !== generation || sid !== props.session?.sessionId || result.data.sessionId !== sid) return
    if (offset.value > 0 && offset.value >= result.data.total) {
      offset.value = Math.max(0, Math.floor((result.data.total - 1) / 20) * 20)
      generation++
      refreshPending = true
      return
    }
    state.value = result.data
    if (preview.value) {
      const updated = result.data.items.find(i => i.uuid === preview.value?.uuid)
      if (updated) preview.value = updated
      else {
        preview.value = null
        clearPhotos()
        allowMismatch.value = false
      }
    }
    fetchError.value = ''
  } catch (e) {
    if (epoch === generation && !disposed) fetchError.value = e instanceof Error ? e.message : '资料查询失败'
  } finally {
    loading.value = false
    if (refreshPending) { refreshPending = false; void refresh() }
  }
}
async function poll() {
  await refresh()
  if (!disposed) timer = setTimeout(poll, 2000)
}
function clearPhotos() {
  photoGeneration++
  photoController?.abort()
  photoController = undefined
  loadingPhotos.value = false
  for (const photo of photos.value) URL.revokeObjectURL(photo.blob)
  photos.value = []
}
async function inspect(item: Item) {
  clearPhotos()
  preview.value = item
  selectedPhotoId.value = item.photos[0]?.id || ''
  retakeNotice.value = ''
  error.value = ''
  loadingPhotos.value = true
  const controller = photoController = new AbortController()
  allowMismatch.value = false
  const epoch = photoGeneration
  try {
    const token = localStorage.getItem('lvtong_token') || sessionStorage.getItem('lvtong_token') || ''
    await Promise.all(item.photos.map(async photo => {
      try {
        const path = photo.url.replace(/^\/api/, '')
        const response = await fetch(appConfig.apiBaseUrl + path, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) })
        if (!response.ok) throw new Error('照片读取失败，请重新加载')
        const blob = URL.createObjectURL(await response.blob())
        if (disposed || epoch !== photoGeneration) { URL.revokeObjectURL(blob); return }
        photos.value.push({ id: photo.id, kind: photo.kind, blob })
      } catch {
        if (epoch === photoGeneration) error.value = '部分照片读取失败，已显示的照片可逐张采用。'
      }
    }))
  } catch (e) { if (epoch === photoGeneration) error.value = String(e instanceof Error ? e.message : e) }
  finally { if (epoch === photoGeneration) loadingPhotos.value = false }
}
async function requestRetake() {
  const photo = currentPhoto.value
  if (!photo || busy.value) return
  busy.value = true
  retaking.value = true
  error.value = ''
  retakeNotice.value = ''
  const sid = props.session?.sessionId
  try {
    const result = await request<{ text: string }>('/driver-intake/retake', {
      method: 'POST', body: JSON.stringify({ kind: photo.kind }),
    })
    if (!disposed && sid === props.session?.sessionId) retakeNotice.value = `已发送：${result.data.text}`
  } catch (e) {
    if (!disposed && sid === props.session?.sessionId) error.value = e instanceof Error ? e.message : '重拍提示发送失败'
  } finally {
    retaking.value = false
    busy.value = false
  }
}
async function choose(all = false) {
  if (!state.value || !preview.value || !active.value || busy.value) return
  const item = preview.value, photo = currentPhoto.value
  if (!all && !photo) return
  if (all && (loadingPhotos.value || photos.value.length !== item.photos.length)) return
  if (!all && !photo?.adopted && !currentBlob.value) return
  const sid = state.value.sessionId
  generation++
  busy.value = true
  error.value = ''
  try {
    await props.beforeChange()
    if (sid !== props.session?.sessionId) throw new Error('已切换检测，请重新选择')
    // Flushing local edits may advance the shared revision. Read it afterwards.
    const params = new URLSearchParams({ q: query.value, earlier: earlier.value ? '1' : '0', offset: String(offset.value), limit: '20' })
    const latest = await request<State>('/driver-intake/candidates?' + params)
    if (latest.data.sessionId !== sid || sid !== props.session?.sessionId) throw new Error('已切换检测，请重新选择')
    state.value = latest.data
    const latestItem = latest.data.items.find(i => i.uuid === item.uuid)
    if (!latestItem) throw new Error('上传资料已更新，请重新选择最新记录')
    const result = await request<SelectionSnapshot>('/driver-intake/selection', { method: 'POST',
      body: JSON.stringify({ uuid: item.uuid, sessionId: sid, revision: latest.data.revision,
        replace: true, allowMismatch: allowMismatch.value,
        ...(!all && photo ? { photoId: photo.id, adopted: !photo.adopted } : {}) }), timeout: 60000 })
    if (sid !== props.session?.sessionId) return
    emit('changed', result.data)
    state.value.revision = result.data.revision
    state.value.selection = result.data.intakeSelection || null
    const selected = state.value.selection?.photos || []
    for (const record of state.value.items) {
      for (const entry of record.photos) {
        entry.adopted = selected.some(p => p.uuid === record.uuid && p.photo_id === entry.id)
      }
      if (record.photos.some(p => p.adopted)) record.usage = 'current'
      else if (record.usage === 'current') record.usage = 'available'
    }
    preview.value = state.value.items.find(record => record.uuid === item.uuid) || null
  } catch (e) {
    error.value = e instanceof Error ? e.message : '采用失败'
    if (e instanceof ApiError && e.status === 409) error.value += '，请核对后再次操作。'
  } finally {
    busy.value = false
    await refresh()
  }
}
function search() { offset.value = 0; generation++; error.value = ''; void refresh() }
function changePage(delta: number) {
  offset.value = Math.max(0, offset.value + delta * 20)
  generation++; preview.value = null; clearPhotos(); error.value = ''; void refresh()
}
function closeDialog() { if (!busy.value) open.value = false }
function onDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDialog(); return }
  if (event.key !== 'Tab') return
  const elements = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]') || [])]
    .filter(el => el.getClientRects().length)
  const first = elements[0], last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
}
watch(open, async visible => {
  if (visible) {
    void refresh()
    await nextTick()
    if (open.value) queryInput.value?.focus()
  } else {
    preview.value = null; clearPhotos(); error.value = ''; retakeNotice.value = ''
    await nextTick()
    if (!disposed) trigger.value?.focus()
  }
})
watch(() => props.session?.sessionId, () => {
  open.value = false
  generation++; preview.value = null; clearPhotos(); state.value = null; offset.value = 0
  query.value = ''; earlier.value = false; error.value = ''; fetchError.value = ''; retakeNotice.value = ''
})
watch(selectedPhotoId, () => { retakeNotice.value = '' })
onMounted(() => { void poll() })
onUnmounted(() => { disposed = true; clearTimeout(timer); clearPhotos() })
</script>

<template>
  <section class="driver-intake-panel" :class="{ 'intake-tile': tile }" aria-label="司机上传资料">
    <div class="intake-summary">
      <button ref="trigger" type="button" :title="tile ? '待检：查看司机上传资料' : '司机上传资料'" aria-haspopup="dialog" :aria-expanded="open" aria-controls="driver-intake-dialog" @click="open = true">{{ tile ? '待检' : '司机上传资料' }} <span v-if="state">（{{ state.total }} 份）</span></button>
    </div>
    <Teleport to="body">
      <div v-if="open" class="intake-overlay" @click.self="closeDialog" @keydown="onDialogKeydown">
        <section id="driver-intake-dialog" ref="dialog" class="intake-content" role="dialog" aria-modal="true" aria-labelledby="driver-intake-title" aria-describedby="driver-intake-description">
          <header class="intake-header">
            <div><h2 id="driver-intake-title">选择司机上传资料 <span>{{ state?.total || 0 }} 份</span></h2>
              <p id="driver-intake-description">核对照片后可逐张采用，或一键采用整条记录</p></div>
            <button type="button" class="intake-close" aria-label="关闭司机资料" :disabled="busy" @click="closeDialog">×</button>
          </header>
          <form class="intake-toolbar" @submit.prevent="search">
            <div class="intake-search"><input ref="queryInput" v-model="query" aria-label="查询司机资料" placeholder="车牌 / 手机号 / 上报编号" />
              <button type="submit">查询</button>
              <button v-if="query" type="button" class="secondary" @click="query = ''; search()">清空</button></div>
            <label><input v-model="earlier" type="checkbox" @change="search" />查找更早资料</label>
          </form>
          <div class="intake-meta"><span>共 {{ state?.total || 0 }} 份 · 本页车牌一致 {{ matched }} 份</span><span>最终由人工选定</span></div>
          <div class="intake-status">
            <span v-if="state?.selection">已采用 {{ state.selection.photos.length }} 张照片 · 手机尾号 {{ state.selection.phone.slice(-4) }}</span>
            <span v-else>尚未采用照片</span>
            <span v-if="conflict" class="warn">已选资料与当前车牌不一致，请核对</span>
            <span v-if="!state?.enabled">接收未启用</span>
            <span v-else-if="state.sync?.last_error" class="warn">同步异常：{{ state.sync.last_error }}，已有资料保留</span>
            <span v-else-if="active">检测中持续更新 · 默认回看 8 分钟</span>
            <span v-else>开始检测后同步</span>
          </div>
          <p v-if="error || fetchError" class="intake-error warn" role="alert">{{ error || fetchError }}</p>
          <p v-if="retakeNotice" class="intake-retake-notice" role="status">{{ retakeNotice }}</p>
          <p v-if="!active" class="intake-notice">当前未在检测中，可查看资料；开始检测后才能采用。</p>
          <div class="intake-workspace">
            <div class="intake-list" aria-label="司机资料列表">
              <button v-for="item in state?.items || []" :key="item.uuid" type="button" class="intake-row"
                :class="{ selected: item.uuid === preview?.uuid, match: item.recommendation === 'match', current: item.usage === 'current' }"
                :aria-pressed="item.uuid === preview?.uuid" :disabled="busy" @click="inspect(item)">
                <span class="intake-row-title"><strong>{{ item.plate || '尚无识别车牌' }}</strong><span class="intake-badge" :class="item.recommendation">{{ recommend(item) }}</span></span>
                <span>手机尾号 {{ item.phone.slice(-4) }} <span v-if="item.usage !== 'available'" class="intake-usage">· {{ usage(item) }}</span></span>
                <small>{{ timestamp(item.received_at) }} · {{ item.photos.length }} 张照片</small>
                <small>行驶证：{{ ocrLabel(item.ocr_status) }}</small>
              </button>
              <div v-if="!state?.items.length" class="intake-empty" role="status"><strong>{{ loading ? '正在查询资料…' : '暂无符合条件的资料' }}</strong><p>可更换查询条件，或勾选“查找更早资料”。</p></div>
            </div>
            <section v-if="preview" class="intake-preview" aria-label="所选司机资料预览" :aria-busy="loadingPhotos">
              <div class="intake-preview-heading">
                <div class="intake-record-heading"><strong>{{ preview.plate || '车牌待人工核对' }}</strong><span>{{ preview.phone }}</span></div>
                <div class="intake-categories" aria-label="照片分类">
                  <button type="button" :aria-pressed="currentCategory === 'license'" :disabled="busy" @click="cycleCategory('license')">行驶证</button>
                  <button type="button" :aria-pressed="currentCategory === 'goods'" :disabled="busy" @click="cycleCategory('goods')">货物照</button>
                </div>
              </div>
              <div class="intake-preview-notices">
                <p v-if="preview.recommendation !== 'match'" class="intake-photo-notice">{{ preview.recommendation === 'mismatch' ? '资料车牌与当前车牌不一致，请核对照片。' : '尚未核对到车牌，请查看行驶证照片。' }}</p>
                <label v-if="preview.recommendation === 'mismatch'"><input v-model="allowMismatch" type="checkbox" :disabled="busy" />已核对照片，确认采用车牌不一致的资料</label>
              </div>
              <div class="intake-image-stage">
                <figure class="intake-current-image">
                  <a v-if="currentBlob" :href="currentBlob" target="_blank" rel="noopener" title="打开原图"><img :src="currentBlob" :alt="photoLabel(currentPhoto?.kind || '')" /></a>
                  <div v-else class="intake-loading" role="status">{{ loadingPhotos ? '正在读取照片…' : '照片暂不可用' }}
                    <button v-if="!loadingPhotos" type="button" class="secondary" @click="inspect(preview)">重新加载照片</button>
                  </div>
                  <figcaption v-if="currentPhoto">{{ photoLabel(currentPhoto.kind) }} <span>{{ preview.photos.findIndex(p => p.id === selectedPhotoId) + 1 }} / {{ preview.photos.length }}</span></figcaption>
                </figure>
                <div class="intake-photo-actions">
                  <button type="button" class="intake-retake" :disabled="busy || !currentPhoto"
                    title="提示司机重新拍摄当前类型的照片" @click="requestRetake">{{ retaking ? '发送中' : '重拍' }}</button>
                  <button type="button" class="intake-adopt" :class="{ adopted: currentPhoto?.adopted }" :aria-pressed="!!currentPhoto?.adopted"
                    :title="currentPhoto?.adopted ? '点击取消采用当前照片' : '采用当前照片'"
                    :disabled="busy || !active || !currentPhoto || (!currentPhoto.adopted && (!currentBlob || preview.usage === 'used'))"
                    @click="choose()">{{ currentPhoto?.adopted ? '已采用' : '采用' }}</button>
                </div>
              </div>
              <div class="intake-preview-actions">
                <div class="intake-thumbnails" aria-label="上传照片列表">
                  <button v-for="(photo, index) in preview.photos" :key="photo.id" type="button" :aria-label="photoLabel(photo.kind) + ' ' + (index + 1) + (photo.adopted ? '，已采用' : '')"
                    :aria-pressed="photo.id === selectedPhotoId" :disabled="busy" @click="selectedPhotoId = photo.id">
                    <img v-if="photos.find(p => p.id === photo.id)" :src="photos.find(p => p.id === photo.id)?.blob" alt="" />
                    <span>{{ photoLabel(photo.kind) }}</span><span v-if="photo.adopted" class="intake-adopted-badge">已采用</span>
                  </button>
                </div>
                <button type="button" class="intake-adopt-all" :disabled="busy || !active || loadingPhotos || !photos.length || photos.length !== preview.photos.length || preview.usage === 'used'" @click="choose(true)">{{ busy ? '正在处理…' : preview.usage === 'used' ? '历史资料已使用' : '一键采用' }}</button>
              </div>
            </section>
            <div v-else class="intake-preview-placeholder"><strong>请选择一份司机资料</strong><p>在左侧选择记录后，可查看行驶证和货物照片。</p><span>核对车牌、手机号和照片，避免关联错误资料。</span></div>
          </div>
          <footer class="intake-footer">
            <div class="intake-pagination">
              <button type="button" class="secondary" :disabled="offset === 0 || busy" @click="changePage(-1)">上一页</button>
              <span>第 {{ currentPage }} / {{ totalPages }} 页</span>
              <button type="button" class="secondary" :disabled="offset + 20 >= (state?.total || 0) || busy" @click="changePage(1)">下一页</button>
            </div>
            <div class="intake-footer-actions"><button type="button" class="secondary" :disabled="busy" @click="closeDialog">关闭</button></div>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.driver-intake-panel{position:relative;color:#4f5f63;font-size:12px;z-index:30}
.intake-summary{display:flex;align-items:center;justify-content:center}
.intake-status{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;margin:0 24px 10px;color:#74857f;font-size:12px}
.intake-summary>button{background:#e6f4f0;border:1px solid #86c7bb;border-radius:4px;color:#176f67;cursor:pointer;padding:6px 10px;font-weight:600;white-space:nowrap}
.intake-tile{width:100%;height:110px;min-width:0}
.intake-tile .intake-summary{height:100%}
.intake-tile .intake-summary>button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;width:100%;height:100%;min-width:0;padding:8px;border:2px dashed #86b8a9;border-radius:0;background:#f1f8f5;font:inherit;font-size:14px}
.intake-tile .intake-summary>button:hover{background:#e6f4ee;border-color:#438d76}
.intake-tile .intake-summary>button span{font-size:12px;color:#587d70}
.intake-overlay{position:fixed;inset:0;z-index:1500;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:rgba(21,40,38,.4);color:#405256;font:14px/1.5 "Microsoft YaHei","PingFang SC",sans-serif;text-align:left}
.intake-content{display:flex;flex-direction:column;width:min(1120px,100%);height:min(780px,calc(100dvh - 48px));min-height:0;background:#fff;border:1px solid #b8d5ce;border-radius:8px;box-shadow:0 16px 48px rgba(20,45,42,.25);overflow:hidden;box-sizing:border-box}
.intake-content *{box-sizing:border-box}
.intake-content button{min-height:40px;padding:8px 16px;border:1px solid #258c7e;border-radius:4px;background:#168270;color:#fff;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}
.intake-content button.secondary{background:#fff;border-color:#c4d7d2;color:#3f6560}
button:disabled{opacity:.5;cursor:default}
.intake-content :focus-visible,.intake-summary>button:focus-visible{outline:2px solid #168270;outline-offset:3px}
.intake-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 24px 14px;background:#f5faf8;border-bottom:1px solid #dbe8e4}
.intake-header h2{margin:0;color:#244c44;font-size:20px;font-weight:600}.intake-header h2 span{display:inline-block;margin-left:8px;padding:1px 9px;border-radius:12px;background:#e2f0eb;color:#2d7564;font-size:13px;vertical-align:middle}
.intake-header p{margin:4px 0 0;color:#74857f;font-size:13px}.intake-content .intake-close{flex-shrink:0;min-width:40px;padding:0;border:0;background:transparent;color:#637a72;font-size:26px;font-weight:400}
.intake-toolbar{display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding:16px 24px 10px}.intake-search{display:flex;align-items:center;gap:8px;flex:1;min-width:250px}
.intake-search input{width:100%;min-width:0;height:42px;padding:9px 12px;border:1px solid #b9ceca;border-radius:4px;background:#fff;color:#33484b;font:inherit}.intake-content label{display:flex;align-items:flex-start;gap:7px;cursor:pointer}.intake-content input[type=checkbox]{flex-shrink:0;width:17px;height:17px;margin:2px 0 0;accent-color:#168270}
.intake-meta{display:flex;justify-content:space-between;gap:12px;padding:0 24px 12px;color:#778780;font-size:12px}.warn{color:#b96520}.intake-error,.intake-notice{flex-shrink:0;margin:0 24px 10px;padding:8px 12px;background:#fff6eb;border:1px solid #efcfaa;border-radius:4px}
.intake-workspace{display:grid;grid-template-columns:minmax(280px,350px) minmax(0,1fr);flex:1;min-height:0;gap:16px;padding:0 24px 16px;overflow:hidden}.intake-list{min-width:0;min-height:0;overflow:auto;padding:1px 3px 1px 1px}
.intake-content .intake-row{display:flex;flex-direction:column;gap:6px;width:100%;margin-bottom:9px;padding:13px 14px;text-align:left;white-space:normal;background:#fff;border:1px solid #d2e0db;border-radius:5px;color:#405256;font-weight:400}.intake-row-title{display:flex;justify-content:space-between;align-items:center;gap:8px}.intake-row-title strong{font-size:16px}.intake-content .intake-row.match{border-color:#86bfad}.intake-content .intake-row.selected{background:#edf7f2;border:2px solid #258b72;padding:12px 13px}.intake-row small{color:#7a8982;font-size:12px}.intake-usage{color:#278468}.intake-badge{flex-shrink:0;border-radius:3px;padding:2px 6px;background:#f3f1e6;color:#8b763a;font-size:11px}.intake-badge.match{background:#e0f1e7;color:#2a805f}.intake-badge.mismatch{background:#fff0e6;color:#ae642c}
.intake-preview{display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid #d7e4de;border-radius:5px;overflow:hidden;background:#fbfdfc}
.intake-preview-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;padding:12px 16px;border-bottom:1px solid #e1eae5;background:#f5f9f6}
.intake-record-heading{display:flex;flex-direction:column;gap:3px;min-width:0}.intake-record-heading strong{font-size:17px;color:#34594c}.intake-record-heading span{font-size:13px;color:#637a72}
.intake-categories{display:flex;gap:8px}.intake-content .intake-categories button{min-height:36px;padding:6px 14px;background:#fff;border-color:#c4d7d2;color:#3f6560}.intake-content .intake-categories button[aria-pressed=true]{background:#e3f2eb;border-color:#258b72;color:#176d59}
.intake-preview-notices{flex-shrink:0;padding:0 14px}.intake-preview-notices:has(>* ){padding-top:10px}.intake-preview-notices label{font-size:12px;margin-bottom:8px}.intake-photo-notice{margin:0 0 8px;padding:6px 10px;background:#fff5e9;color:#95632d;border-radius:4px;font-size:12px}
.intake-image-stage{display:flex;align-items:center;gap:14px;flex:1;min-height:0;padding:12px 16px}.intake-current-image{display:flex;flex-direction:column;flex:1;align-self:stretch;min-width:0;min-height:0;margin:0}.intake-current-image a{display:flex;flex:1;min-height:0;overflow:hidden;align-items:center;justify-content:center;background:#edf2ef;border:1px solid #e0e8e2;border-radius:4px}.intake-current-image img{display:block;width:100%;height:100%;object-fit:contain}.intake-current-image figcaption{display:flex;justify-content:space-between;gap:8px;padding-top:6px;font-size:12px;color:#526e5e}.intake-current-image figcaption span{color:#89988e}.intake-loading{display:flex;flex:1;align-items:center;justify-content:center;flex-direction:column;gap:12px;color:#60816f}
.intake-photo-actions{display:flex;flex-direction:column;flex-shrink:0;gap:10px;width:76px}.intake-content .intake-photo-actions button{width:100%;height:42px;padding:8px 10px}.intake-content .intake-retake{background:#fff;border-color:#86c7bb;color:#176f67}.intake-content .intake-adopt.adopted{background:#e3f2eb;color:#176d59}
.intake-retake-notice{flex-shrink:0;margin:0 24px 10px;color:#176f67;font-size:13px}
.intake-preview-actions{display:flex;align-items:flex-end;gap:14px;flex-shrink:0;padding:12px 16px;background:#fff;border-top:1px solid #e0e9e2}.intake-thumbnails{display:flex;gap:8px;flex:1;min-width:0;overflow-x:auto;padding:2px 2px 5px}.intake-content .intake-thumbnails button{position:relative;flex:0 0 90px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:84px;padding:4px;background:#f4f7f5;border-color:#d2e0db;color:#526e5e;font-size:11px;font-weight:400}.intake-content .intake-thumbnails button[aria-pressed=true]{border:2px solid #258b72;padding:3px;background:#edf7f2}.intake-thumbnails img{display:block;width:76px;height:52px;object-fit:contain}.intake-adopted-badge{position:absolute;top:2px;right:2px;padding:0 3px;border-radius:2px;background:#168270;color:#fff;font-size:10px}.intake-adopt-all{flex-shrink:0}
.intake-preview-placeholder,.intake-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;color:#8a9990}.intake-preview-placeholder{min-width:0;border:1px dashed #cddcd3;border-radius:5px;background:#f9fcfa}.intake-preview-placeholder strong{color:#567060;font-size:17px}.intake-preview-placeholder p{margin:8px 0}.intake-preview-placeholder span,.intake-empty p{font-size:12px}.intake-empty strong{font-size:14px;font-weight:500}
.intake-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;padding:12px 24px;border-top:1px solid #e1eae5;background:#fff}.intake-pagination,.intake-footer-actions{display:flex;align-items:center;gap:10px}.intake-pagination span{font-size:12px;color:#75877b}.intake-content .intake-pagination button{min-height:36px;padding:5px 12px;font-size:13px}
@media(max-width:900px){.intake-workspace{grid-template-columns:minmax(210px,30%) minmax(0,1fr);gap:10px}.intake-preview-heading{padding:10px;gap:8px;flex-wrap:wrap}.intake-image-stage,.intake-preview-actions{padding:10px;gap:10px}.intake-content .intake-categories button{padding:5px 12px}.intake-photo-actions{width:64px}}
@media(max-height:800px) and (min-width:541px){
  .intake-overlay{padding:16px}
  .intake-content{height:calc(100dvh - 32px)}
  .intake-header{padding:10px 20px}
  .intake-header h2{font-size:18px}
  .intake-header p{display:none}
  .intake-toolbar{padding:10px 20px 6px}
  .intake-meta{padding:0 20px 6px}
  .intake-status{margin:0 20px 8px;gap:4px 10px}
  .intake-workspace{padding:0 20px 12px}
  .intake-footer{padding:8px 20px}
  .intake-preview-heading{padding:8px 12px}
  .intake-record-heading strong{font-size:15px}
  .intake-preview-notices:has(>*){padding-top:6px}
  .intake-photo-notice{padding:4px 8px;margin-bottom:4px}
  .intake-preview-notices label{margin-bottom:4px}
  .intake-image-stage,.intake-preview-actions{padding:8px 12px}
  .intake-content .intake-thumbnails button{min-height:70px}
  .intake-thumbnails img{height:40px}
}
@media(max-width:760px){.intake-overlay{padding:12px}.intake-content{height:calc(100dvh - 24px)}.intake-header{padding:14px 16px}.intake-toolbar{padding:12px 16px 8px;gap:10px}.intake-meta{padding:0 16px 10px}.intake-workspace{padding:0 16px 12px}.intake-footer{padding:10px 16px}.intake-error,.intake-notice{margin-left:16px;margin-right:16px}.intake-status{margin-left:16px;margin-right:16px}.intake-preview-actions{flex-wrap:wrap}.intake-adopt-all{margin-left:auto}}
@media(max-width:540px){.intake-overlay{padding:8px}.intake-content{height:calc(100dvh - 16px)}.intake-header h2{font-size:18px}.intake-workspace{display:flex;flex-direction:column;overflow:auto}.intake-list{flex-shrink:0;max-height:180px;overflow:auto}.intake-preview{flex-shrink:0;height:440px;min-height:440px}.intake-preview-placeholder{min-height:140px}.intake-footer{flex-wrap:wrap}.intake-footer-actions{margin-left:auto}.intake-search{min-width:0;flex-basis:100%}.intake-meta{flex-wrap:wrap;gap:3px}.intake-preview-actions{gap:8px}.intake-thumbnails{flex-basis:100%}.intake-image-stage{gap:8px}.intake-header p{font-size:12px}}
</style>
