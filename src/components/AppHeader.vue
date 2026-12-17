<script setup lang="ts">
/**
 * 顶栏 — 对齐 Qt frame + label_user 菜单
 * 点击用户名 → QMenu：修改密码 / 切换班组
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/useAuthStore'
import ChangePasswordDialog from '@/components/ChangePasswordDialog.vue'
import ChangeUsrDialog from '@/components/ChangeUsrDialog.vue'

export type ToolAnchor = {
  left: number
  top: number
  bottom: number
  right: number
}

const props = defineProps<{
  username?: string
  /** 对齐 Qt btn_webservice 在线图标 */
  aiOnline?: boolean
  /** 对齐 Qt btn_setting：全部设备在线用 s_connect */
  devicesOnline?: boolean
}>()

const emit = defineEmits<{
  toolClick: [key: string, anchor?: ToolAnchor]
}>()

const userMenuOpen = ref(false)
const showChangePassword = ref(false)
const showChangeUsr = ref(false)

function toggleUserMenu() {
  userMenuOpen.value = !userMenuOpen.value
}

function closeUserMenu() {
  userMenuOpen.value = false
}

function onChangePassword() {
  closeUserMenu()
  showChangePassword.value = true
}

function onChangeUsr() {
  closeUserMenu()
  showChangeUsr.value = true
}

const authStore = useAuthStore()
const router = useRouter()

function onLogout() {
  closeUserMenu()
  authStore.logout()
  router.push('/login')
}

function onDocClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (!target?.closest('.user-area')) {
    closeUserMenu()
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
})

function rectFromEl(el: EventTarget | null): ToolAnchor | undefined {
  if (!(el instanceof HTMLElement)) return undefined
  const r = el.getBoundingClientRect()
  const stage = el.closest('.screen-scaler-stage') as HTMLElement | null
  if (stage) {
    const bounds = stage.getBoundingClientRect()
    const scale = bounds.width / stage.offsetWidth
    return {
      left: (r.left - bounds.left) / scale,
      top: (r.top - bounds.top) / scale,
      right: (r.right - bounds.left) / scale,
      bottom: (r.bottom - bounds.top) / scale,
    }
  }
  return { left: r.left, top: r.top, bottom: r.bottom, right: r.right }
}

function handleToolClick(key: string, e?: MouseEvent) {
  switch (key) {
    case 'user':
    case 'history':
    case 'device':
    case 'stop':
    case 'plc':
    case 'ai':
      emit(
        'toolClick',
        key,
        key === 'plc' || key === 'ai' || key === 'device'
          ? rectFromEl(e?.currentTarget ?? null)
          : undefined,
      )
      break
    default:
      emit('toolClick', key)
  }
}

const tools = computed(() => {
  const aiOnline = props.aiOnline === true
  const devicesOnline = props.devicesOnline === true
  return [
    // 按图形的实际高度校准透明留白，与32px急停图标的视觉尺寸一致。
    { key: 'history', icon: '/assets/img/header-history.png', iconSize: 34, tip: '历史记录' },
    { key: 'plc', icon: '/assets/img/header-plc.png', iconSize: 38, tip: '开关控制' },
    {
      key: 'ai',
      icon: aiOnline ? '/assets/img/header-ai-online.png' : '/assets/img/header-ai-offline.png',
      iconSize: 34,
      tip: aiOnline ? 'AI智能体连接状态：在线' : 'AI智能体连接状态：离线',
    },
    {
      key: 'device',
      icon: devicesOnline ? '/assets/img/header-connected.png' : '/assets/img/s_disconnect.png',
      iconSize: devicesOnline ? 34 : 43,
      tip: devicesOnline ? '传感器连接状态：在线' : '传感器连接状态：离线或待反馈',
    },
    { key: 'user', icon: '/assets/img/header-user.png', iconSize: 34, tip: '用户管理' },
  ]
})
</script>

<template>
  <header class="app-header">
    <img class="logo" src="/assets/img/logo.png" alt="logo" />
    <h1 class="title">高速公路绿通智能快检系统</h1>

    <div class="header-center">
      <slot name="header-center" />
    </div>

    <div class="toolbar-frame">
      <button class="tool-btn stop-btn" title="急停" @click="emit('toolClick', 'stop')">
        <img src="/assets/img/a_stop.png" alt="急停" />
      </button>

      <button
        v-for="t in tools"
        :key="t.key"
        class="tool-btn"
        :title="t.tip"
        @click="handleToolClick(t.key, $event)"
      >
        <img :src="t.icon" :alt="t.tip" :style="{ width: `${t.iconSize}px`, height: `${t.iconSize}px` }" />
      </button>

      <!-- 对齐 Qt label_user：虚线框 + 下拉菜单 -->
      <div class="user-area" @click.stop="toggleUserMenu">
        <span class="user-name">{{ username || '系统管理员' }}</span>
        <div v-if="userMenuOpen" class="user-menu" @click.stop>
          <button type="button" class="user-menu-item" @click="onChangePassword">
            修改密码
          </button>
          <button type="button" class="user-menu-item" @click="onChangeUsr">
            切换班组
          </button>
          <button type="button" class="user-menu-item user-menu-logout" @click="onLogout">
            退出登录
          </button>
        </div>
      </div>
    </div>
  </header>

  <ChangePasswordDialog
    v-if="showChangePassword"
    @close="showChangePassword = false"
  />
  <ChangeUsrDialog
    v-if="showChangeUsr"
    @close="showChangeUsr = false"
  />
</template>

<style scoped lang="scss">
.app-header {
  display: flex;
  align-items: center;
  height: 60px;
  padding: 0 18px;
  background: #fff;
  border-bottom: 2px solid #5fbb9e;
  flex-shrink: 0;
  gap: 12px;
}

.logo {
  height: 36px;
  width: 36px;
  flex: 0 0 auto;
  object-fit: contain;
}

.title {
  font-size: 30px;
  line-height: 36px;
  font-weight: bold;
  color: #1a1a1a;
  white-space: nowrap;
  margin: 0;
  flex: 0 0 auto;
}

.header-center {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.toolbar-frame {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-shrink: 0;
}

.tool-btn {
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  padding: 2px;
  border: none;
  background: transparent;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;

  img {
    width: 32px;
    height: 32px;
    object-fit: contain;
  }
  &:hover {
    background: #f0f0f0;
  }
  &:focus-visible {
    outline: 2px solid #326c5b;
    outline-offset: 2px;
  }
}

.stop-btn { margin-right: 8px; }

.stop-btn img {
  width: 32px;
  height: 32px;
}

/* 对齐 Qt label_user stylesheet */
.user-area {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 12px;
  margin-left: 4px;
  cursor: pointer;
  border-left: 1px dashed #cccccc;
  border-right: 1px dashed #cccccc;
  user-select: none;

  .user-name {
    font-size: 12px;
    color: #999;
    font-weight: bold;
    white-space: nowrap;
  }
}

/* 对齐 Windows/Qt QMenu 外观 */
.user-menu {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 0;
  min-width: 120px;
  background: #f2f2f2;
  border: 1px solid #a0a0a0;
  box-shadow: 2px 2px 6px rgba(0, 0, 0, 0.18);
  z-index: 200;
  padding: 2px 0 2px 28px;
  /* 左侧浅灰条 — 对齐 Qt 菜单图标区 */
  background-image: linear-gradient(90deg, #e8e8e8 0, #e8e8e8 26px, #f2f2f2 26px);
}

.user-menu-item {
  display: block;
  width: 100%;
  padding: 6px 28px 6px 8px;
  border: none;
  background: transparent;
  cursor: pointer;
  font-size: 13px;
  color: #222;
  text-align: left;
  white-space: nowrap;

  &:hover {
    background: #316ac5;
    color: #fff;
  }
}
</style>
