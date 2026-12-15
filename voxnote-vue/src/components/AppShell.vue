<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { themeItems, themeModel } from '../composables/useAppTheme'
import { auth, displayName, logout } from '../data/auth'
import logoUrl from '../assets/logo.png'

const route = useRoute()
const router = useRouter()

const logoutOpen = ref(false)

const userName = computed(() => displayName())
const userInitial = computed(() => userName.value.charAt(0))

function signOut() {
  logoutOpen.value = true
}

function confirmSignOut() {
  logoutOpen.value = false
  logout()
  showToast({ message: '已退出登录', tone: 'info' })
  router.replace('/login')
}

const navItems = [
  { name: 'meetings', num: '01', label: '会议', icon: 'list', path: '/' },
  { name: 'timeline', num: '02', label: '时间轴校对', icon: 'audio-lines', path: '/timeline' },
  { name: 'export', num: '03', label: '导出', icon: 'download', path: '/export' }
]

const statusText = computed(() => {
  if (route.name === 'room') return '会议进行中'
  if (route.name === 'prejoin') return '会前预览'
  if (route.name === 'timeline') return '会议已结束'
  if (route.name === 'device') return '设备自检'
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
      <div class="brand-mark"><img :src="logoUrl" alt="声笺" /></div>
      <div class="brand-text">
        <strong>声笺</strong>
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
        </div>
        <button type="button" class="nav-logout" title="退出登录" @click="signOut">
          <Icon name="log-out" :size="15" />
        </button>
      </div>
    </div>
  </aside>

  <main class="main" :class="{ 'main-room': route.name === 'room' }">
    <RouterView />
  </main>

  <FpModal v-model:visible="logoutOpen" title="退出登录">
    <template #header>
      <h3 class="modal-title">退出登录？</h3>
    </template>
    <p class="modal-note">退出后需要重新输入账号密码才能进入工作台。</p>
    <template #footer>
      <FpButton variant="ghost" @click="logoutOpen = false">取消</FpButton>
      <FpButton variant="danger" @click="confirmSignOut">退出登录</FpButton>
    </template>
  </FpModal>
</template>
