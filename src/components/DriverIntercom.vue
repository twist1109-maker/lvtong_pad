<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { request } from '@/api/request'
import { loadDriverRtc } from '@/services/driverRtc'

type Call = { id: string; phase: 'ringing' | 'preparing' | 'connecting' | 'active' | 'failed' | 'ending'; mine: boolean; deviceJoined?: boolean }
type Status = { enabled: boolean; mqttReady: boolean; rtcReady: boolean; configurationError: string; connectionError: string; deviceOnline: boolean | null; call: Call | null }
type Credentials = { callId: string; appId: string; roomId: string; padUid: number; padToken: string }
type Sdk = Awaited<ReturnType<typeof loadDriverRtc>>

const status = ref<Status | null>(null)
const busy = ref(false)
const muted = ref(false)
const ending = ref(false)
const error = ref('')
const modal = ref<HTMLDialogElement | null>(null)
const shown = computed(() => !!(error.value || status.value?.call?.mine || status.value?.call?.phase === 'ringing'))
const active = computed(() => status.value?.call?.phase === 'active')
let client: ReturnType<Sdk['createClient']> | undefined
let mic: Awaited<ReturnType<Sdk['createMicrophoneAudioTrack']>> | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let callId = ''
let stopped = false
let mediaReady = false
let commandSent = false
let markingActive = false
let epoch = 0

watch(shown, (open) => {
  if (open && !modal.value?.open) modal.value?.showModal()
  if (!open && modal.value?.open) modal.value.close()
})

function post<T>(action: string, id?: string) {
  const timeout = action === 'dial' || action === 'answer' ? 30000 : 12000
  return request<T>('/driver-intercom', { method: 'POST', timeout, body: JSON.stringify({ action, callId: id }) })
}

function closeMedia() {
  const previous = client
  client = undefined
  mic?.close()
  mic = undefined
  muted.value = false
  mediaReady = false
  commandSent = false
  markingActive = false
  void previous?.leave().catch(() => {})
}

async function end() {
  if (ending.value) return
  ending.value = true
  epoch++
  const id = callId || status.value?.call?.id
  callId = ''
  busy.value = true
  try {
    closeMedia()
    if (id) status.value = (await post<Status>('end', id)).data
  } catch (e) {
    if (!stopped) error.value = e instanceof Error ? e.message : '结束通话失败'
  } finally {
    busy.value = false
    ending.value = false
  }
}

async function markActive(id: string) {
  if (callId !== id || !mediaReady || !commandSent || !status.value?.call?.deviceJoined || markingActive) return
  markingActive = true
  try {
    const response = await post<Status>('active', id)
    if (callId === id) status.value = response.data
  } catch (e) {
    if (callId !== id) return
    await end()
    error.value = e instanceof Error ? e.message : '接通确认失败'
  }
}

async function begin() {
  if (busy.value || ending.value) return
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    error.value = '请使用现场 HTTPS 入口，以便开启麦克风。'
    return
  }
  busy.value = true
  const generation = ++epoch
  error.value = ''
  const incoming = status.value?.call?.phase === 'ringing' ? status.value.call.id : undefined
  try {
    const sdk = await loadDriverRtc()
    if (stopped || generation !== epoch) return
    const { data: rtc } = await post<Credentials>(incoming ? 'answer' : 'dial', incoming)
    if (stopped || generation !== epoch) { await post('end', rtc.callId).catch(() => {}); return }
    callId = rtc.callId
    if (stopped) { await end(); return }
    if (status.value) status.value.call = { id: callId, phase: 'preparing', mine: true }
    const connection = sdk.createClient({ mode: 'rtc', codec: 'vp8' })
    client = connection
    const current = () => !stopped && callId === rtc.callId && connection === client
    connection.on('user-published', async (user, type) => {
      if (type !== 'audio' || !current()) return
      try {
        await connection.subscribe(user, 'audio')
        if (!current()) return
        user.audioTrack?.play()
        mediaReady = true
        await markActive(rtc.callId)
      } catch {
        if (!current()) return
        await end()
        error.value = '接收主板音频失败'
      }
    })
    connection.on('user-left', () => { if (current() && active.value) void end() })
    connection.on('connection-state-change', state => {
      if (state === 'DISCONNECTED' && current()) {
        void end()
        error.value = '语音连接已断开，请重新呼叫'
      }
    })
    connection.on('token-privilege-did-expire', () => {
      if (current()) { void end(); error.value = '通话凭证已到期，请重新呼叫' }
    })
    await connection.join(rtc.appId, rtc.roomId, rtc.padToken, rtc.padUid)
    if (!current()) { await connection.leave(); return }
    const track = await sdk.createMicrophoneAudioTrack()
    if (!current()) { track.close(); return }
    mic = track
    await connection.publish(track)
    if (!current()) return
    const response = await post<Status>('connect', rtc.callId)
    if (!current()) return
    status.value = response.data
    commandSent = true
    await markActive(rtc.callId)
  } catch (e) {
    if (stopped || generation !== epoch) return
    if (callId) await end()
    if (!stopped) error.value = e instanceof Error ? e.message : '主板对讲连接失败'
  } finally {
    if (generation === epoch) busy.value = false
  }
}

async function poll() {
  const observedId = callId
  try {
    const { data } = await request<Status>('/driver-intercom', { timeout: 6500 })
    if (stopped || observedId !== callId) return
    if (busy.value && !callId) return
    status.value = data
    if (data.call?.mine && data.call.deviceJoined && data.call.phase === 'connecting') await markActive(data.call.id)
    if (callId && (data.call?.id !== callId || data.call.phase === 'failed' || !data.mqttReady)) {
      const phase = data.call?.phase
      await end()
      error.value = phase === 'failed' ? '主板拒绝接通' : data.mqttReady ? '主板通话已结束或超时' : '主板 MQTT 已断开'
    }
  } catch {
    if (callId && observedId === callId && !stopped) {
      await end()
      error.value = '与对讲服务的连接已中断'
    }
  } finally {
    if (!stopped) timer = setTimeout(poll, status.value?.enabled ? 1800 : 10000)
  }
}

async function toggleMute() {
  if (!mic) return
  try {
    await mic.setMuted(!muted.value)
    muted.value = !muted.value
  } catch { error.value = '麦克风静音切换失败' }
}

onMounted(() => { void poll() })
onUnmounted(() => {
  stopped = true
  clearTimeout(timer)
  if (callId) void end()
})
</script>

<template>
  <button v-if="status?.enabled" type="button" class="call-button"
    :title="status.configurationError || status.connectionError || (status.deviceOnline === false ? '主板心跳超时' : '呼叫司机')"
    :disabled="busy || !status.mqttReady || !status.rtcReady || !!status.call" @click="begin">
    {{ !status.rtcReady ? '对讲待配置' : !status.mqttReady ? '对讲离线' : '呼叫司机' }}
  </button>
  <Teleport to="body">
    <dialog ref="modal" aria-label="主板对讲" @cancel.prevent>
      <strong>{{ status?.call?.phase === 'ringing' ? '司机请求通话' : '主板对讲' }}</strong>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="status?.call?.mine" role="status">{{ active ? '通话中' : '正在连接…' }}</p>
      <div class="actions">
        <button v-if="error && !status?.call?.mine && status?.call?.phase !== 'ringing'" type="button" @click="error = ''">关闭</button>
        <template v-else-if="status?.call?.phase === 'ringing'">
          <button type="button" :disabled="busy || !status?.rtcReady || !status?.mqttReady" @click="begin">接听</button>
          <button type="button" :disabled="busy" @click="end">拒接</button>
        </template>
        <template v-else>
          <button v-if="active" type="button" :disabled="ending" @click="toggleMute">{{ muted ? '开启麦克风' : '静音' }}</button>
          <button type="button" :disabled="ending" @click="end">挂断</button>
        </template>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.call-button { border: 1px solid #90b5a7; border-radius: 5px; background: transparent; color: #326c5b;
  padding: 4px 7px; font-size: 13px; white-space: nowrap; cursor: pointer; }
button:disabled { opacity: .55; cursor: default; }
dialog { width: min(320px, 86vw); border: 1px solid #90b5a7; border-radius: 8px; padding: 18px; }
dialog::backdrop { background: #14282055; }
.actions { display: flex; gap: 8px; justify-content: end; margin-top: 16px; }
.actions button { padding: 5px 12px; cursor: pointer; }
[role='alert'] { color: #a12424; }
</style>
