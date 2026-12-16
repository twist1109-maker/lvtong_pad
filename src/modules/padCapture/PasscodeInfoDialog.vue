<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { PasscodeInfo } from './passcode'
import { formatPasscodeAmount, getMediaTypeStr, getTransPayTypeStr, getVehicleSignStr } from '@/modules/history/utils/passCodeDisplay'

const props = defineProps<{ info: PasscodeInfo; image: string }>()
const emit = defineEmits<{ close: []; scan: [] }>()
const dialog = ref<HTMLElement | null>(null)
const imageFailed = ref(false)
let previousFocus: HTMLElement | null = null
const display = (value: string | number | null | undefined, unit = '') =>
  value == null || String(value).trim() === '' ? '—' : `${value}${unit}`
const fields = computed(() => {
  const p = props.info
  return [
    ['车牌号码', p.vehicleDisplayId],
    ['出口时间', p.exTime],
    ['入口站号', p.enStationId],
    ['出口站号', p.exStationId],
    ['入口重量', display(p.enWeight, ' kg')],
    ['出口重量', display(p.exWeight, ' kg')],
    ['通行介质', `${getMediaTypeStr(p.mediaTypeId)}（${p.mediaTypeId}）`],
    ['支付方式', `${getTransPayTypeStr(p.transPayTypeId)}（${p.transPayTypeId}）`],
    ['应收金额', display(formatPasscodeAmount(p.fee), ' 元')],
    ['实收金额', display(formatPasscodeAmount(p.payFee), ' 元')],
    ['车辆标识', `${getVehicleSignStr(p.vehicleSignId)}（0x${p.vehicleSignId.toString(16).toUpperCase()}）`],
    ['省界次数', p.provinceCount],
    ['交易流水号', p.transactionId],
    ['通行标识', p.passId],
  ].map(([label, value]) => ({ label, value: display(value) }))
})
watch(() => props.image, () => { imageFailed.value = false })
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); emit('close'); return }
  if (event.key !== 'Tab') return
  const buttons = [...(dialog.value?.querySelectorAll<HTMLButtonElement>('button') || [])]
  const first = buttons[0], last = buttons[buttons.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
}
onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.querySelector<HTMLButtonElement>('button')?.focus()
})
onUnmounted(() => { if (previousFocus?.isConnected) previousFocus.focus() })
</script>

<template>
  <Teleport to="body">
    <div class="passcode-info-overlay" @click.self="emit('close')">
      <section ref="dialog" class="passcode-info-dialog" role="dialog" aria-modal="true" aria-label="通行码信息" @keydown="onKeydown">
        <header><h2>通行码信息</h2><button type="button" class="close" aria-label="关闭通行码信息" @click="emit('close')">×</button></header>
        <div class="passcode-info-body">
          <figure>
            <img v-if="image && !imageFailed" :src="image" alt="通行码二维码" @error="imageFailed = true" />
            <p v-else class="image-empty">{{ imageFailed ? '二维码图片读取失败' : '暂无二维码图片' }}</p>
            <figcaption>{{ info.vehicleDisplayId }}</figcaption>
          </figure>
          <dl><div v-for="field in fields" :key="field.label"><dt>{{ field.label }}</dt><dd>{{ field.value }}</dd></div></dl>
        </div>
        <footer>
          <button type="button" @click="emit('scan')">重新扫码</button>
          <button type="button" class="primary" @click="emit('close')">关闭</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.passcode-info-overlay { position: fixed; inset: 0; z-index: 1500; display: flex; align-items: center; justify-content: center; padding: 24px; background: #15282666; }
.passcode-info-dialog { display: flex; flex-direction: column; width: 960px; max-width: 100%; max-height: calc(100dvh - 48px); overflow: hidden; border: 1px solid #b8d5ce; border-radius: 8px; background: #fff; color: #344d43; box-shadow: 0 16px 48px #142d422e; font: 14px/1.5 "Microsoft YaHei", "PingFang SC", sans-serif; }
header, footer { flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 14px 20px; background: #f5faf8; }
header { justify-content: space-between; border-bottom: 1px solid #dbe8e4; }
h2 { margin: 0; font-size: 20px; }
button { min-height: 40px; padding: 8px 18px; border: 1px solid #86b8a9; border-radius: 5px; background: #fff; color: #176f57; font: inherit; cursor: pointer; }
button:hover { background: #e6f4ee; }
button:focus-visible { outline: 2px solid #168270; outline-offset: 2px; }
.close { width: 40px; padding: 0; border: 0; background: transparent; color: #637a72; font-size: 26px; }
.passcode-info-body { display: grid; grid-template-columns: 224px minmax(0, 1fr); gap: 24px; min-height: 0; overflow: auto; padding: 24px; }
figure { margin: 0; text-align: center; }
figure img, .image-empty { display: block; width: 224px; height: 224px; max-width: 100%; margin: 0 auto; object-fit: contain; background: #fff; }
.image-empty { display: flex; align-items: center; justify-content: center; border: 1px dashed #bdcfc4; color: #7a8b81; }
figcaption { margin-top: 12px; font-size: 18px; font-weight: 600; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 20px; margin: 0; }
dl > div { min-width: 0; }
dt { margin-bottom: 4px; color: #74857f; font-size: 12px; }
dd { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
footer { justify-content: flex-end; border-top: 1px solid #dbe8e4; }
.primary { border-color: #168270; background: #168270; color: #fff; }
.primary:hover { background: #116955; }
@media (max-width: 760px) { .passcode-info-body { grid-template-columns: minmax(0, 1fr); gap: 20px; padding: 16px; } figure img, .image-empty { width: 180px; height: 180px; } }
</style>
