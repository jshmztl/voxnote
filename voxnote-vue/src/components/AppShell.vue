<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { themeItems, themeModel } from '../composables/useAppTheme'
import { auth, displayName, logout } from '../data/auth'

const route = useRoute()
const router = useRouter()

const userName = computed(() => displayName())
const userInitial = computed(() => userName.value.charAt(0))
const userRole = computed(() => (route.name === 'room' ? '主持人 · 会议中' : '主持人'))

function signOut() {
  logout()
  showToast({ message: '已退出登录', tone: 'info' })
  router.replace('/login')
}

const navItems = [
  { name: 'meetings', num: '01', label: '会议', icon: 'list', path: '/' },
  { name: 'device', num: '02', label: '设备检测', icon: 'mic', path: '/device' },
  { name: 'room', num: '03', label: '会议室', icon: 'users', path: '/room' },
  { name: 'timeline', num: '04', label: '时间轴校对', icon: 'audio-lines', path: '/timeline' },
  { name: 'export', num: '05', label: '导出', icon: 'download', path: '/export' }
]

const statusText = computed(() => {
  if (route.name === 'room') return '会议进行中'
  if (route.name === 'timeline') return '会议已结束'
  if (route.name === 'device') return '会前准备'
  if (route.name === 'meeting-detail') return '会议详情'
  return '未在会议中'
})
const isLive = computed(() => route.name === 'room')

function isActive(item) {
  if (item.name === 'meetings') {
    return route.name === 'meetings' || route.name === 'meeting-detail'
  }
  return route.name === item.name
}
</script>

<template>
  <aside class="nav">
    <div class="brand">
      <div class="brand-mark"><Icon name="audio-lines" :size="20" /></div>
      <div class="brand-text">
        <strong>声笺</strong>
        <span>VOXNOTE · 语音会议室</span>
      </div>
    </div>

    <div class="nav-label">流程</div>
    <nav class="nav-list">
      <RouterLink
        v-for="item in navItems"
        :key="item.name"
        :to="item.path"
        class="nav-item"
        :class="{ active: isActive(item) }"
      >
        <i class="nav-num">{{ item.num }}</i>
        <span class="ico-slot"><Icon :name="item.icon" :size="18" /></span>
        <span>{{ item.label }}</span>
      </RouterLink>
    </nav>

    <div class="nav-foot">
      <RouterLink
        to="/settings"
        class="nav-util"
        :class="{ active: route.name === 'settings' }"
      >
        <span class="ico-slot"><Icon name="settings" :size="16" /></span>
        <span>设置</span>
      </RouterLink>
      <FpSegmented v-model="themeModel" :items="themeItems" size="sm" block />
      <div class="nav-status" :class="{ live: isLive }">
        <span class="dot" />{{ statusText }}
      </div>
      <div class="nav-user">
        <div class="avatar sm" style="--c: #007AFF">{{ userInitial }}</div>
        <div class="nav-user-meta">
          <strong>{{ userName }}</strong>
          <span>{{ userRole }}</span>
        </div>
        <button type="button" class="nav-logout" title="退出登录" @click="signOut">
          <Icon name="log-out" :size="15" />
        </button>
      </div>
    </div>
  </aside>

  <main class="main">
    <RouterView />
  </main>
</template>
