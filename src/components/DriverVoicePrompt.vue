<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { request } from '@/api/request'

type Prompt = { id: number; text: string }
const options = ref<Prompt[]>([])
const busy = ref(false)
const error = ref('')
const text = ref('')
const notice = ref('')
const trigger = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLDivElement | null>(null)
const menuOpen = ref(false)
const menuStyle = ref<Record<string, string>>({})

function positionMenu() {
  if (!trigger.value) return
  const anchor = trigger.value.getBoundingClientRect()
  const width = Math.min(240, window.innerWidth - 16)
  const below = window.innerHeight - anchor.bottom - 12
  const above = anchor.top - 12
  const openAbove = below < 280 && above > below
  menuStyle.value = {
    left: `${Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8))}px`,
    width: `${width}px`,
    maxHeight: `${Math.max(40, openAbove ? above : below)}px`,
    ...(openAbove ? { bottom: `${window.innerHeight - anchor.top + 4}px`, top: 'auto' }
      : { top: `${anchor.bottom + 4}px`, bottom: 'auto' }),
  }
}

function toggleMenu() {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) positionMenu()
}

function dismissMenu(event: PointerEvent) {
  const target = event.target
  if (target instanceof Node && !trigger.value?.contains(target) && !menu.value?.contains(target)) menuOpen.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menuOpen.value) {
    menuOpen.value = false
    trigger.value?.focus()
  }
}

onMounted(async () => {
  window.addEventListener('resize', positionMenu)
  window.addEventListener('scroll', positionMenu, true)
  document.addEventListener('pointerdown', dismissMenu)
  document.addEventListener('keydown', onKeydown)
  try {
    const { data } = await request<Prompt[]>('/driver-intake/voice-prompts')
    options.value = data || []
  } catch (e) {
    console.warn('读取主板语音提示列表失败', e)
  }
})
onUnmounted(() => {
  window.removeEventListener('resize', positionMenu)
  window.removeEventListener('scroll', positionMenu, true)
  document.removeEventListener('pointerdown', dismissMenu)
  document.removeEventListener('keydown', onKeydown)
})

async function play(payload: { id: number } | { text: string }) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await request('/driver-intake/voice-prompts', { method: 'POST', body: JSON.stringify(payload) })
    notice.value = '播报文字已发送'
  } catch (e) {
    error.value = e instanceof Error ? e.message : '语音提示发送失败'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <template v-if="options.length">
    <button ref="trigger" type="button" class="voice-prompt" :aria-expanded="menuOpen"
      aria-controls="driver-voice-options" @click="toggleMenu">语音提示</button>
    <Teleport to="body">
      <div v-if="menuOpen" id="driver-voice-options" ref="menu" class="voice-options" :style="menuStyle">
        <button v-for="option in options" :key="option.id" type="button" :disabled="busy" @click="play({ id: option.id })">
          {{ option.text }}
        </button>
        <form @submit.prevent="play({ text: text.trim() })">
          <label for="driver-voice-text">播报文字</label>
          <textarea id="driver-voice-text" v-model="text" rows="3" maxlength="500" :disabled="busy" placeholder="输入要播报的完整文字" />
          <button type="submit" :disabled="busy || !text.trim()">{{ busy ? '正在发送…' : '播报' }}</button>
        </form>
        <span v-if="error" role="alert">{{ error }}</span>
        <span v-if="notice" class="notice" role="status">{{ notice }}</span>
      </div>
    </Teleport>
  </template>
</template>

<style scoped>
.voice-prompt { color: #326c5b; font-size: 13px; background: transparent; cursor: pointer; white-space: nowrap;
  padding: 4px 7px; border: 1px solid #90b5a7; border-radius: 5px; }
.voice-options { position: fixed; z-index: 12000; display: grid; inset: auto; margin: 0; padding: 4px; overflow: auto; box-sizing: border-box;
  color: #326c5b; font-family: inherit; font-size: 13px; line-height: 1.5;
  background: white; border: 1px solid #90b5a7; border-radius: 5px; }
button { padding: 7px 9px; border: 0; background: white; text-align: start; cursor: pointer; }
button:hover, button:focus-visible { background: #e1f1e9; }
span { padding: 4px; color: #a12424; }
form { display: grid; gap: 6px; padding: 8px; border-top: 1px solid #dbe8e4; }
textarea { box-sizing: border-box; width: 100%; resize: vertical; font: inherit; border: 1px solid #90b5a7; border-radius: 4px; padding: 6px; }
form button { border: 1px solid #90b5a7; border-radius: 4px; text-align: center; }
.notice { color: #326c5b; }
</style>
