<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { auth, displayName, logout } from '../data/auth'
import HelpCenter from './HelpCenter.vue'
import logoUrl from '../assets/logo.png'

const route = useRoute()
const router = useRouter()

const logoutOpen = ref(false)
/* 帮助中心抽屉：不跳转路由，会中打开也不会打断会议 */
const helpOpen = ref(false)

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
  { name: 'meetings', label: '会议', icon: 'list', path: '/' }
]

const statusText = computed(() => {
  if (route.name === 'room') return '会议进行中'
  if (route.name === 'prejoin') return '会前预览'
  if (route.name === 'timeline') return '时间轴校对'
  if (route.name === 'export') return '字幕导出'
  if (route.name === 'device') return '设备检测'
  if (route.name === 'meeting-detail') return '会议详情'
  return '未在会议中'
})
const isLive = computed(() => route.name === 'room')

function isActive(item) {
  if (item.name === 'meetings') {
    return ['meetings', 'meeting-detail', 'timeline', 'export'].includes(route.name)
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

    <nav class="nav-list">
      <RouterLink
        v-for="item in navItems"
        :key="item.name"
        :to="item.path"
        class="nav-item"
        :class="{ active: isActive(item) }"
      >
        <span class="ico-slot"><Icon :name="item.icon" :size="18" /></span>
        <span>{{ item.label }}</span>
      </RouterLink>
    </nav>

    <div class="nav-foot">
      <button
        type="button"
        class="nav-util nav-util-btn"
        :class="{ active: helpOpen }"
        title="帮助与特性"
        aria-haspopup="dialog"
        @click="helpOpen = true"
      >
        <span class="ico-slot"><Icon name="circle-help" :size="16" /></span>
        <span>帮助</span>
      </button>
      <RouterLink
        to="/settings"
        class="nav-util"
        :class="{ active: route.name === 'settings' }"
      >
        <span class="ico-slot"><Icon name="settings" :size="16" /></span>
        <span>设置</span>
      </RouterLink>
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

  <HelpCenter v-model:visible="helpOpen" />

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
