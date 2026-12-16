<script setup lang="ts">
import { computed } from 'vue'
import type { PlcSignalLights, PlcXrayBits } from '@/utils/plcXrayStatus'
import { xrayDtImg160, xrayDtImg200 } from '@/utils/plcXrayStatus'

const emit = defineEmits<{
  talkClick: []
  dmTempClick: []
}>()

const props = withDefaults(
  defineProps<{
    kv200?: string
    ma200?: string
    temp200?: string
    kv160?: string
    ma160?: string
    temp160?: string
    xrayBits?: PlcXrayBits
    signalLights?: PlcSignalLights
    talkDisabled?: boolean
  }>(),
  {
    kv200: '-',
    ma200: '-',
    temp200: '-',
    kv160: '-',
    ma160: '-',
    temp160: '-',
    talkDisabled: false,
    xrayBits: () => ({
      source200: false,
      source160: false,
      gate200: false,
      gate160: false,
    }),
    signalLights: () => ({
      red: false,
      yellow: false,
      green: false,
      fillLight: false,
    }),
  },
)

const img200 = computed(() => xrayDtImg200(props.xrayBits))
const img160 = computed(() => xrayDtImg160(props.xrayBits))

const PLC_GRAY = '/assets/img/a_plc_gray.png'
const redIcon = computed(() =>
  props.signalLights.red ? '/assets/img/a_plc_red.png' : PLC_GRAY,
)
const yellowIcon = computed(() =>
  props.signalLights.yellow ? '/assets/img/a_plc_yellow.png' : PLC_GRAY,
)
const greenIcon = computed(() =>
  props.signalLights.green ? '/assets/img/a_plc_green.png' : PLC_GRAY,
)
const fillLightIcon = computed(() =>
  props.signalLights.fillLight
    ? '/assets/img/a_plc_greatlight.png'
    : '/assets/img/a_plc_greatlight_gray.png',
)
</script>

<template>
  <div class="hardware-bar">
    <div class="section xray-section" role="group" aria-label="上光机参数">
      <img :src="img200" class="xray-stack-icon" alt="X光200" />
      <span class="stat">
        <img src="/assets/img/a_v.png" class="stat-icon" alt="" />
        {{ kv200 }}kV
      </span>
      <span class="stat">
        <img src="/assets/img/a_a.png" class="stat-icon" alt="" />
        {{ ma200 }}mA
      </span>
      <span class="stat">
        <img src="/assets/img/a_o.png" class="stat-icon" alt="" />
        {{ temp200 }}℃
      </span>
    </div>

    <div class="section center-section">
      <button type="button" class="icon-btn" title="DM温度监测" aria-label="DM温度监测" @click="emit('dmTempClick')">
        <img src="/assets/img/tempature_green.png" class="mini-icon" alt="" />
      </button>
      <button
        type="button"
        class="icon-btn"
        aria-label="对讲"
        :title="talkDisabled ? '请在预约窗口中进行对讲' : '实时可视对讲'"
        :disabled="talkDisabled"
        @click="emit('talkClick')"
      >
        <img
          :src="talkDisabled ? '/assets/img/a_camera_talk_gray.png' : '/assets/img/a_camera_talk.png'"
          class="mini-icon"
          alt=""
        />
      </button>
      <div class="signal-lights" role="group" aria-label="信号灯状态">
        <img :src="redIcon" class="plc-icon" :class="{ on: signalLights.red }" title="红灯" :alt="signalLights.red ? '红灯亮' : '红灯灭'" />
        <img
          :src="yellowIcon"
          class="plc-icon"
          :class="{ on: signalLights.yellow }"
          title="黄灯"
          :alt="signalLights.yellow ? '黄灯亮' : '黄灯灭'"
        />
        <img
          :src="greenIcon"
          class="plc-icon"
          :class="{ on: signalLights.green }"
          title="绿灯"
          :alt="signalLights.green ? '绿灯亮' : '绿灯灭'"
        />
      </div>
      <img :src="fillLightIcon" class="plc-icon" title="补光灯" :alt="signalLights.fillLight ? '补光灯亮' : '补光灯灭'" />
    </div>

    <div class="section xray-section" role="group" aria-label="下光机参数">
      <img :src="img160" class="xray-stack-icon" alt="X光160" />
      <span class="stat">
        <img src="/assets/img/a_v.png" class="stat-icon" alt="" />
        {{ kv160 }}kV
      </span>
      <span class="stat">
        <img src="/assets/img/a_a.png" class="stat-icon" alt="" />
        {{ ma160 }}mA
      </span>
      <span class="stat">
        <img src="/assets/img/a_o.png" class="stat-icon" alt="" />
        {{ temp160 }}℃
      </span>
    </div>
  </div>
</template>

<style scoped lang="scss">
.hardware-bar {
  --xray-section-width: 332px;
  display: grid;
  grid-template-columns: var(--xray-section-width) minmax(0, 1fr) var(--xray-section-width);
  column-gap: 16px;
  align-items: center;
  width: 100%;
  padding: 4px 12px;
  min-height: 40px;
  border-top: none;
  background: #fff;
  flex: 0 0 auto;
  margin-top: 0;
  margin-bottom: 0;
}

.section {
  display: flex;
  align-items: center;
  min-width: 0;
}

.center-section {
  justify-content: center;
  gap: 16px;
}

.xray-section {
  display: grid;
  grid-template-columns: 36px 76px 88px 84px;
  column-gap: 16px;
}

.signal-lights {
  display: flex;
  align-items: center;
  gap: 4px;
}

.xray-stack-icon {
  width: 36px;
  height: auto;
  max-height: 32px;
  object-fit: contain;
  flex-shrink: 0;
}

.stat {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: bold;
  color: #666;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.stat-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.icon-btn {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
  border-radius: 4px;
  &:hover:enabled { background: #edf7f2; }
  &:focus-visible { outline: 2px solid #438d77; outline-offset: 2px; }
  &:disabled { cursor: not-allowed; }
}

.mini-icon {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.plc-icon {
  width: 20px;
  height: 20px;
  object-fit: contain;
  flex-shrink: 0;
}
</style>
