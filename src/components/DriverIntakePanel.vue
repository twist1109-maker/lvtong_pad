<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ApiError, request } from '@/api/request'
import { appConfig } from '@/config/env'
import type { SessionSnapshot } from '@/services/inspectionSessionSync'

type Photo = { id: string; kind: string; url: string }
type Item = { uuid: string; phone: string; plate: string; received_at: number; ocr_status: string;
  recommendation: 'match' | 'pending' | 'mismatch'; usage: string; photos: Photo[] }
type State = { items: Item[]; total: number; sessionId: string; revision: number; phase: string;
  selection: { uuid: string; plate: string; phone: string } | null; enabled: boolean; station_id: string;
  plate: string; sync: { last_error: string; last_success: number | null } | null }
const props = defineProps<{ session: SessionSnapshot | null; beforeChange: () => Promise<void> }>()
const emit = defineEmits<{ changed: [snapshot: SessionSnapshot] }>()
const state = ref<State | null>(null)
const open = ref(false), earlier = ref(false), query = ref(''), offset = ref(0)
const preview = ref<Item | null>(null), error = ref(''), busy = ref(false)
const replaceExisting = ref(false), allowMismatch = ref(false)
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
const conflict = computed(() => !!(state.value?.selection?.plate && state.value.plate &&
  state.value.selection.plate.replace(/\s/g, '').toUpperCase() !== state.value.plate.replace(/\s/g, '').toUpperCase()))
const usage = (item: Item) => item.usage === 'current' ? '本次已选' : item.usage === 'used' ? '历史已使用' : '未关联'
const recommend = (item: Item) => ({ match: '车牌一致', pending: '待核对', mismatch: '车牌不一致' }[item.recommendation])
const ocrLabel = (status: string) => ({ pending: '等待识别', running: '识别中', done: '识别完成', failed: '识别失败，可人工核对' }[status] || '状态未知')
const timestamp = (seconds: number) => new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false })

async function refresh() {
  if (disposed) return
  if (loading.value) { refreshPending = true; return }
  loading.value = true
  const epoch = generation, sid = props.session?.sessionId
  try {
    const params = new URLSearchParams({ q: query.value, earlier: earlier.value ? '1' : '0', offset: String(offset.value), limit: '20' })
    const result = await request<State>('/driver-intake/candidates?' + params)
    if (disposed || epoch !== generation || sid !== props.session?.sessionId || result.data.sessionId !== sid) return
    state.value = result.data
    // Keep the open preview in place; late OCR updates may change its label only.
    const updated = result.data.items.find(i => i.uuid === preview.value?.uuid)
    if (updated && preview.value) preview.value = updated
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
  error.value = ''
  loadingPhotos.value = true
  const controller = photoController = new AbortController()
  replaceExisting.value = false; allowMismatch.value = false
  const epoch = photoGeneration
  try {
    const token = localStorage.getItem('lvtong_token') || sessionStorage.getItem('lvtong_token') || ''
    for (const photo of item.photos) {
      const path = photo.url.replace(/^\/api/, '')
      const response = await fetch(appConfig.apiBaseUrl + path, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) })
      if (!response.ok) throw new Error('照片读取失败，请重试预览')
      const blob = URL.createObjectURL(await response.blob())
      if (disposed || epoch !== photoGeneration) { URL.revokeObjectURL(blob); return }
      photos.value.push({ id: photo.id, kind: photo.kind, blob })
    }
  } catch (e) { if (epoch === photoGeneration) error.value = String(e instanceof Error ? e.message : e) }
  finally { if (epoch === photoGeneration) loadingPhotos.value = false }
}
async function choose(id: string | null) {
  if (!state.value || !active.value || busy.value) return
  if (id && (loadingPhotos.value || !photos.value.length || photos.value.length !== preview.value?.photos.length)) { error.value = '请先确认全部照片可以正常查看'; return }
  const sid = state.value.sessionId, revision = state.value.revision
  busy.value = true; error.value = ''
  try {
    await props.beforeChange()
    if (sid !== props.session?.sessionId) throw new Error('已切换检测，请重新选择')
    const result = await request<SessionSnapshot>('/driver-intake/selection', { method: 'POST',
      body: JSON.stringify({ uuid: id, sessionId: sid, revision, replace: replaceExisting.value, allowMismatch: allowMismatch.value }), timeout: 60000 })
    if (sid !== props.session?.sessionId) return
    emit('changed', result.data)
    preview.value = null; clearPhotos()
    if (id) open.value = false
    await refresh()
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      await refresh()
      error.value = e.message + '；请核对后再次操作。'
    } else error.value = e instanceof Error ? e.message : '关联失败'
  } finally { busy.value = false }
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
    preview.value = null; clearPhotos(); error.value = ''
    await nextTick()
    if (!disposed) trigger.value?.focus()
  }
})
watch(() => props.session?.sessionId, () => {
  open.value = false
  generation++; preview.value = null; clearPhotos(); state.value = null; offset.value = 0
  query.value = ''; earlier.value = false; error.value = ''; fetchError.value = ''
})
onMounted(() => { void poll() })
onUnmounted(() => { disposed = true; clearTimeout(timer); clearPhotos() })
</script>

<template>
  <section class="driver-intake-panel" aria-label="司机上传资料">
    <div class="intake-summary">
      <button ref="trigger" type="button" aria-haspopup="dialog" :aria-expanded="open" aria-controls="driver-intake-dialog" @click="open = true">司机上传资料 <span v-if="state">（{{ state.total }} 份）</span></button>
      <span v-if="state?.selection">已关联：{{ state.selection.plate || '车牌待核对' }} / 手机尾号 {{ state.selection.phone.slice(-4) }}</span>
      <span v-else>尚未关联资料</span>
      <span v-if="conflict" class="warn">已选资料与当前车牌不一致，请核对</span>
      <span v-if="!state?.enabled">接收未启用</span>
      <span v-else-if="state.sync?.last_error" class="warn">同步异常：{{ state.sync.last_error }}，已有资料保留</span>
      <span v-else-if="active">检测中持续更新 · 默认回看 8 分钟</span>
      <span v-else>开始检测后同步</span>
    </div>
    <Teleport to="body">
      <div v-if="open" class="intake-overlay" @click.self="closeDialog" @keydown="onDialogKeydown">
        <section id="driver-intake-dialog" ref="dialog" class="intake-content" role="dialog" aria-modal="true" aria-labelledby="driver-intake-title" aria-describedby="driver-intake-description">
          <header class="intake-header">
            <div><h2 id="driver-intake-title">选择司机上传资料 <span>{{ state?.total || 0 }} 份</span></h2>
              <p id="driver-intake-description">先选择资料并核对照片，再用于本次检测</p></div>
            <button type="button" class="intake-close" aria-label="关闭司机资料" :disabled="busy" @click="closeDialog">×</button>
          </header>
          <form class="intake-toolbar" @submit.prevent="search">
            <div class="intake-search"><input ref="queryInput" v-model="query" aria-label="查询司机资料" placeholder="车牌 / 手机号 / 上报编号" />
              <button type="submit">查询</button>
              <button v-if="query" type="button" class="secondary" @click="query = ''; search()">清空</button></div>
            <label><input v-model="earlier" type="checkbox" @change="search" />查找更早资料</label>
          </form>
          <div class="intake-meta"><span>共 {{ state?.total || 0 }} 份 · 本页车牌一致 {{ matched }} 份</span><span>最终由人工选定</span></div>
          <p v-if="error || fetchError" class="intake-error warn" role="alert">{{ error || fetchError }}</p>
          <p v-if="!active" class="intake-notice">当前未在检测中，可查看资料；开始检测后才能关联。</p>
          <div class="intake-workspace">
            <div class="intake-list" aria-label="司机资料列表">
              <button v-for="item in state?.items || []" :key="item.uuid" type="button" class="intake-row"
                :class="{ selected: item.uuid === preview?.uuid, match: item.recommendation === 'match', current: item.usage === 'current' }"
                :aria-pressed="item.uuid === preview?.uuid" :disabled="busy" @click="inspect(item)">
                <span class="intake-row-title"><strong>{{ item.plate || '尚无识别车牌' }}</strong><span class="intake-badge" :class="item.recommendation">{{ recommend(item) }}</span></span>
                <span>手机尾号 {{ item.phone.slice(-4) }} <span v-if="item.usage !== 'unused'" class="intake-usage">· {{ usage(item) }}</span></span>
                <small>{{ timestamp(item.received_at) }} · {{ item.photos.length }} 张照片</small>
                <small>行驶证：{{ ocrLabel(item.ocr_status) }}</small>
              </button>
              <div v-if="!state?.items.length" class="intake-empty" role="status"><strong>{{ loading ? '正在查询资料…' : '暂无符合条件的资料' }}</strong><p>可更换查询条件，或勾选“查找更早资料”。</p></div>
            </div>
            <section v-if="preview" class="intake-preview" aria-label="所选司机资料预览" :aria-busy="loadingPhotos">
              <div class="intake-preview-heading"><strong>{{ preview.plate || '车牌待人工核对' }}</strong><span>{{ preview.phone }}</span><small>上报编号 {{ preview.uuid }}</small></div>
              <div class="intake-preview-scroll">
                <p v-if="preview.recommendation !== 'match'" class="intake-photo-notice">{{ preview.recommendation === 'mismatch' ? '资料车牌与当前车牌不一致，请仔细核对后确认。' : '尚未核对到车牌，请查看行驶证照片并人工确认。' }}</p>
                <p v-if="loadingPhotos" class="intake-loading" role="status">正在读取照片（{{ photos.length }} / {{ preview.photos.length }}）…</p>
                <div class="intake-images"><figure v-for="photo in photos" :key="photo.id">
                  <a :href="photo.blob" target="_blank" rel="noopener" title="打开原图"><img :src="photo.blob" :alt="photo.kind === 'license_main' ? '主车行驶证' : photo.kind === 'license_trailer' ? '挂车行驶证' : '货物照'" /></a>
                  <figcaption>{{ photo.kind === 'license_main' ? '主车行驶证' : photo.kind === 'license_trailer' ? '挂车行驶证' : '货物照' }} <span>点击查看原图</span></figcaption>
                </figure></div>
                <button v-if="!loadingPhotos && photos.length !== preview.photos.length" type="button" class="secondary" @click="inspect(preview)">重新加载照片</button>
                <p v-if="!preview.photos.length" class="warn">这份资料没有可用照片，暂不能关联。</p>
              </div>
              <div class="intake-preview-actions">
                <label><input v-model="replaceExisting" type="checkbox" :disabled="busy" />确认替换当前手机号、行驶证和货物照（保留其他检测内容）</label>
                <label v-if="preview.recommendation === 'mismatch'"><input v-model="allowMismatch" type="checkbox" :disabled="busy" />已核对照片，确认采用车牌不一致的资料</label>
                <button type="button" :disabled="busy || !active || loadingPhotos || !photos.length || photos.length !== preview.photos.length || preview.usage === 'used'" @click="choose(preview.uuid)">{{ busy ? '正在处理…' : preview.usage === 'used' ? '历史资料已使用' : '用于本次检测' }}</button>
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
            <div class="intake-footer-actions"><button v-if="state?.selection" type="button" class="secondary" :disabled="busy || !active" @click="choose(null)">解除关联</button><button type="button" class="secondary" :disabled="busy" @click="closeDialog">关闭</button></div>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.driver-intake-panel{position:relative;width:100%;max-width:760px;color:#4f5f63;font-size:12px;z-index:30}
.intake-summary{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;min-height:38px;padding:3px 8px;border:1px solid #d3e4df;border-radius:4px;background:#f7fbfa;box-sizing:border-box}
.intake-summary>button{background:#e6f4f0;border:1px solid #86c7bb;border-radius:4px;color:#176f67;cursor:pointer;padding:6px 10px;font-weight:600;white-space:nowrap}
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
.intake-preview{display:flex;flex-direction:column;min-width:0;min-height:0;border:1px solid #d7e4de;border-radius:5px;overflow:hidden;background:#fbfdfc}.intake-preview-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap;flex-shrink:0;padding:13px 16px;border-bottom:1px solid #e1eae5;background:#f5f9f6}.intake-preview-heading>strong{font-size:17px;color:#34594c}.intake-preview-heading>small{flex-basis:100%;color:#829087;font-size:11px;overflow-wrap:anywhere}.intake-preview-scroll{flex:1;min-height:0;overflow:auto;padding:12px 16px}.intake-photo-notice{margin:0 0 12px;padding:8px 10px;background:#fff5e9;color:#95632d;border-radius:4px;font-size:13px}.intake-loading{margin:0 0 10px;color:#60816f}
.intake-images{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.intake-images figure{margin:0;min-width:0}.intake-images a{display:block;border:1px solid #e0e8e2;border-radius:4px;background:#eef3f0;overflow:hidden}.intake-images img{display:block;width:100%;height:180px;object-fit:contain}.intake-images figcaption{display:flex;justify-content:space-between;gap:5px;padding-top:5px;font-size:12px;color:#526e5e}.intake-images figcaption span{font-size:11px;color:#89988e}
.intake-preview-actions{display:flex;flex-direction:column;gap:10px;flex-shrink:0;padding:12px 16px;background:#fff;border-top:1px solid #e0e9e2}.intake-preview-actions label{font-size:12px;line-height:1.5}.intake-preview-actions>button{align-self:flex-end;min-width:150px}
.intake-preview-placeholder,.intake-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;color:#8a9990}.intake-preview-placeholder{min-width:0;border:1px dashed #cddcd3;border-radius:5px;background:#f9fcfa}.intake-preview-placeholder strong{color:#567060;font-size:17px}.intake-preview-placeholder p{margin:8px 0}.intake-preview-placeholder span,.intake-empty p{font-size:12px}.intake-empty strong{font-size:14px;font-weight:500}
.intake-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;padding:12px 24px;border-top:1px solid #e1eae5;background:#fff}.intake-pagination,.intake-footer-actions{display:flex;align-items:center;gap:10px}.intake-pagination span{font-size:12px;color:#75877b}.intake-content .intake-pagination button{min-height:36px;padding:5px 12px;font-size:13px}
@media(max-width:760px){.intake-overlay{padding:12px}.intake-content{height:calc(100dvh - 24px)}.intake-header{padding:14px 16px}.intake-toolbar{padding:12px 16px 8px;gap:10px}.intake-meta{padding:0 16px 10px}.intake-workspace{grid-template-columns:minmax(210px,42%) minmax(0,1fr);gap:10px;padding:0 16px 12px}.intake-preview-scroll,.intake-preview-heading,.intake-preview-actions{padding:10px}.intake-images{grid-template-columns:1fr}.intake-footer{padding:10px 16px}.intake-error,.intake-notice{margin-left:16px;margin-right:16px}}
@media(max-width:540px){.intake-overlay{padding:8px}.intake-content{height:calc(100dvh - 16px)}.intake-header h2{font-size:18px}.intake-workspace{display:flex;flex-direction:column;overflow:auto}.intake-list{flex-shrink:0;max-height:210px;overflow:auto}.intake-preview{flex-shrink:0;min-height:320px;overflow:visible}.intake-preview-scroll{overflow:visible}.intake-images{grid-template-columns:repeat(2,minmax(0,1fr))}.intake-images img{height:140px}.intake-preview-placeholder{min-height:140px}.intake-footer{flex-wrap:wrap}.intake-footer-actions{margin-left:auto}.intake-search{min-width:0;flex-basis:100%}.intake-meta{flex-wrap:wrap;gap:3px}}
</style>
