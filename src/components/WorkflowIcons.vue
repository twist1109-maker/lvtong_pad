<script setup lang="ts">
import { computed } from 'vue'
import type { XrayMachinePhase } from '@/utils/plcXrayStatus'
import { XRAY_PHASE_ICONS } from '@/utils/plcXrayStatus'
import PromptVoiceButton from '@/components/PromptVoiceButton.vue'

export type WorkflowStepKey = 'book' | 'gate' | 'xray' | 'camera' | 'audit'

interface WorkflowItem {
  key: WorkflowStepKey
  label: string
  icon: string
  wide?: boolean
  title?: string
}

const props = withDefaults(
  defineProps<{
    bookingActive?: boolean
    /** 待受理：预约图标闪烁 */
    bookingPending?: boolean
    /** 栏杆在线 — 对齐 GateUIController */
    gateOnline?: boolean
    /** 栏杆抬起 */
    gateOpen?: boolean
    gatePending?: boolean
    gateMessage?: string
    /** 光机三态：空闲 / 预热 / 工作 */
    xrayPhase?: XrayMachinePhase
    xrayDisabled?: boolean
  }>(),
  {
    bookingActive: false,
    bookingPending: false,
    gateOnline: false,
    gateOpen: false,
    xrayPhase: 'idle',
    xrayDisabled: false,
  },
)

const emit = defineEmits<{
  click: [key: WorkflowStepKey]
}>()

const gateIcon = computed(() => {
  if (!props.gateOnline) return '/assets/img/a_zj.png'
  return props.gateOpen
    ? '/assets/img/a_zj_online_up.png'
    : '/assets/img/a_zj_online.png'
})

const gateTitle = computed(() => {
  if (props.gateMessage) return props.gateMessage
  if (!props.gateOnline) return '栏杆机未连接'
  return props.gateOpen
    ? '栏杆机状态：开启\n点击切换开关状态'
    : '栏杆机状态：关闭\n点击切换开关状态'
})

const xrayIcon = computed(
  () => XRAY_PHASE_ICONS[props.xrayPhase] ?? XRAY_PHASE_ICONS.idle,
)

const items = computed<WorkflowItem[]>(() => [
  { key: 'book', label: '预约', icon: '/assets/img/a_lc_online.png', wide: true },
  {
    key: 'gate',
    label: '闸机',
    icon: gateIcon.value,
    wide: true,
    title: gateTitle.value,
  },
  { key: 'xray', label: '光机', icon: xrayIcon.value, title: props.xrayDisabled ? '车辆检测流程中，提交或重置后可检测辐射值' : '辐射值检测' },
  { key: 'camera', label: '周界', icon: '/assets/img/a_xj_offline.png', title: '查看周界左、周界右摄像头' },
  { key: 'audit', label: '广播', icon: '/assets/img/a_sh.png' },
])

</script>

<template>
  <div class="workflow-icons">
    <div class="workflow-row">
      <template v-for="item in items" :key="item.key">
      <PromptVoiceButton v-if="item.key === 'audit'" />
      <button
        v-else
        :disabled="(item.key === 'gate' && gatePending) || (item.key === 'xray' && xrayDisabled)"
        :aria-busy="item.key === 'gate' && gatePending"
        type="button"
        class="wf-btn"
        :aria-label="item.key === 'xray' ? '光机' : undefined"
        :class="{
          'is-book-pending': item.key === 'book' && bookingPending,
        }"
        :title="
          item.key === 'book' && bookingActive
            ? '检测进行中，请提交或重置后再预约'
            : item.title || item.label
        "
        @click="emit('click', item.key)"
      >
        <img
          :src="item.icon"
          :alt="item.label"
          class="wf-icon"
          :class="{ wide: item.wide, 'is-gate': item.key === 'gate', blink: item.key === 'book' && bookingPending }"
        />
        <span
          class="wf-label"
          :class="{
            'is-gate': item.key === 'gate',
            active: item.key === 'book' && bookingActive,
            pending: item.key === 'book' && bookingPending,
          }"
        >
          {{ item.key === 'gate' && gatePending ? '等待反馈' : item.key === 'gate' && gateMessage ? '状态未确认' : item.label }}
        </span>
      </button>
      </template>
    </div>
  </div>
</template>

<style scoped lang="scss">
/* 吃满虚线以上空间，图标等比放大后垂直居中 */
.workflow-icons {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: center;
  padding: 4px 0 2px;
}

.workflow-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: start;
  gap: 12px;
  width: 100%;
  padding: 0 12px;
}

.workflow-row :deep(.prompt-trigger span) { line-height: 20px; }
.workflow-row :deep(.prompt-trigger:focus-visible) { outline: 2px solid #438d77; outline-offset: 3px; border-radius: 6px; }

.wf-btn {
  width: 100%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  min-width: 0;

  &:hover {
    opacity: 0.9;
  }
  &:focus-visible { outline: 2px solid #438d77; outline-offset: 3px; border-radius: 6px; }

  &:disabled {
    opacity: 1;
    cursor: not-allowed;
  }
}

/* 相对原 Qt 再放大一档，对齐目标图饱满观感 */
.wf-icon {
  width: 52px;
  height: 52px;
  object-fit: contain;

  &.wide {
    width: 104px;
    height: 52px;
  }
  /* 图内栏杆立柱偏左，将立柱对准按钮及文字中心。 */
  &.is-gate { transform: translateX(17px); }

  &.blink {
    animation: book-blink 1s ease-in-out infinite;
  }
}

.wf-label {
  font-size: 14px;
  line-height: 20px;
  font-weight: bold;
  color: #333;
  white-space: nowrap;

  &.active {
    color: #059669;
  }

  &.pending {
    color: #d97706;
  }
}

@keyframes book-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.25;
  }
}
</style>
