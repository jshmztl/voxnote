<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { auth, avatarSrc, displayName, logout } from '../data/auth'
import { liveRoom } from '../data/liveRoom'
import { API } from '../data/api'
import { hasInstalledAsrModel, hasSeenStartupAsrPrompt, markStartupAsrPrompt } from '../data/asrSetup'
import { statusMeta } from '../utils/meeting'
import HelpCenter from './HelpCenter.vue'
import SettingsDrawer from './SettingsDrawer.vue'
import AsrSetupModal from './AsrSetupModal.vue'
import logoUrl from '../assets/logo-128.webp'

const route = useRoute()
const router = useRouter()

const logoutOpen = ref(false)
/* 帮助中心抽屉：不跳转路由，会中打开也不会打断会议 */
const helpOpen = ref(false)
/* 会中设置抽屉：在会议页上方打开，不跳路由、不卸载会议页 */
const settingsOpen = ref(false)

const inRoom = computed(() => route.name === 'room')
const inLiveMeeting = computed(() => inRoom.value && liveRoom.active)
const recentMeetings = ref([])
const recentMeetingsLoading = ref(false)
const recentMeetingsError = ref(false)
let recentMeetingsRequest = 0

async function loadRecentMeetings() {
  const requestId = ++recentMeetingsRequest
  recentMeetingsLoading.value = true
  recentMeetingsError.value = false
  try {
    const items = await API.fetchMeetings()
    if (requestId !== recentMeetingsRequest) return
    recentMeetings.value = Array.isArray(items) ? items.slice(0, 5) : []
  } catch (e) {
    if (requestId === recentMeetingsRequest) {
      recentMeetings.value = []
      recentMeetingsError.value = true
    }
  } finally {
    if (requestId === recentMeetingsRequest) recentMeetingsLoading.value = false
  }
}

function openQuickAction(action) {
  router.push({ name: 'meetings', query: { action } })
}

/* 首次打开软件：本机还没有语音识别模型时弹出引导，用户可选择会议中 / 会议后使用的模型并一键下载 */
const asrSetupOpen = ref(false)
let startupAsrTimer = null

onMounted(() => {
  loadRecentMeetings()
  if (typeof window === 'undefined' || !window.voxnote || !window.voxnote.captions) return
  if (hasSeenStartupAsrPrompt()) return
  startupAsrTimer = setTimeout(async () => {
    /* 若已直接进入会前预览 / 会议页，由会议页的首次参会引导负责，避免两个弹窗叠在一起 */
    if (route.name === 'room' || route.name === 'prejoin' || inLiveMeeting.value) return
    if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.modelStatus) return
    try {
      const status = await window.voxnote.captions.modelStatus()
      markStartupAsrPrompt()
      if (!hasInstalledAsrModel(status)) asrSetupOpen.value = true
    } catch (e) {
      /* 查询失败时不标记，下次启动再提醒 */
    }
  }, 700)
})

onBeforeUnmount(() => {
  if (startupAsrTimer) clearTimeout(startupAsrTimer)
  startupAsrTimer = null
})

/* 只要路由不再是会议页，就收起会中设置抽屉 */
watch(
  () => route.name,
  (name) => {
    if (name !== 'room') settingsOpen.value = false
    if (['meetings', 'meeting-detail', 'prejoin'].includes(name)) loadRecentMeetings()
  }
)

/* 会中离开确认：路由守卫拦下离开 /room 的导航后写入 liveRoom.pendingNav，这里弹确认框 */
const leaveNavOpen = computed({
  get: () => Boolean(liveRoom.pendingNav),
  set: (value) => {
    if (!value) liveRoom.pendingNav = ''
  }
})
const leavingNav = ref(false)
const leaveNavNote = computed(() =>
  liveRoom.isHost
    ? '离开本页将退出当前会议，录音会先保存；主持人离开超过 120 秒会议会自动结束。需要立即结束会议，请留在会议页使用「结束」按钮。'
    : '离开本页将退出当前会议，录音会先保存，会议继续进行，可用会议号或邀请链接重新加入。'
)

function cancelNavLeave() {
  liveRoom.pendingNav = ''
}

async function confirmNavLeave() {
  if (leavingNav.value) return
  const target = liveRoom.pendingNav || '/'
  liveRoom.pendingNav = ''
  const handler = liveRoom.leaveHandler
  if (!handler) {
    router.push(target)
    return
  }
  leavingNav.value = true
  try {
    await handler(target)
  } finally {
    leavingNav.value = false
  }
}

const userName = computed(() => displayName())
const userInitial = computed(() => userName.value.charAt(0))
const userAvatar = computed(() => avatarSrc())

function signOut() {
  /* 会中不允许直接退出登录，避免把进行中的会议一起带走 */
  if (inLiveMeeting.value) {
    showToast({ message: '会议进行中，请先离开或结束会议', tone: 'warning' })
    return
  }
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
  if (route.name === 'timeline') return '后期工作台'
  if (route.name === 'export') return '字幕导出'
  if (route.name === 'device') return '设备检测'
  if (route.name === 'meeting-detail') return '会议详情'
  if (route.name === 'profile') return '个人资料'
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

    <div v-if="!inRoom" class="nav-workspace">
      <section class="nav-quick">
        <div class="nav-section-head">快捷操作</div>
        <button type="button" class="nav-quick-action primary" title="发起会议" aria-label="发起会议" @click="openQuickAction('start')">
          <span class="nav-quick-icon"><Icon name="video" :size="15" /></span>
          <span>发起会议</span>
        </button>
        <button type="button" class="nav-quick-action" title="加入会议" aria-label="加入会议" @click="openQuickAction('join')">
          <span class="nav-quick-icon"><Icon name="link" :size="15" /></span>
          <span>加入会议</span>
        </button>
      </section>

      <section class="nav-recent">
        <div class="nav-section-head">
          <span>最近会议</span>
          <RouterLink to="/" title="查看全部会议">全部</RouterLink>
        </div>
        <div v-if="recentMeetingsLoading && !recentMeetings.length" class="nav-recent-empty">正在加载…</div>
        <div v-else-if="recentMeetingsError" class="nav-recent-empty">暂时无法读取会议</div>
        <div v-else-if="!recentMeetings.length" class="nav-recent-empty">还没有会议记录</div>
        <RouterLink
          v-for="item in recentMeetings"
          :key="item.id"
          :to="`/meetings/${item.id}`"
          class="nav-recent-item"
          :class="{ active: route.params.id === item.id }"
          :title="`${item.title} · ${statusMeta(item.status).label}`"
          :aria-current="route.params.id === item.id ? 'page' : undefined"
        >
          <span class="nav-recent-dot" :class="`type-${statusMeta(item.status).type || 'default'}`" />
          <span class="nav-recent-copy">
            <strong>{{ item.title }}</strong>
            <small>{{ statusMeta(item.status).label }}</small>
          </span>
        </RouterLink>
      </section>
    </div>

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
        v-if="!inRoom"
        to="/settings"
        class="nav-util"
        :class="{ active: route.name === 'settings' }"
      >
        <span class="ico-slot"><Icon name="settings" :size="16" /></span>
        <span>设置</span>
      </RouterLink>
      <button
        v-else
        type="button"
        class="nav-util nav-util-btn"
        :class="{ active: settingsOpen }"
        title="设置（不打断会议）"
        aria-haspopup="dialog"
        @click="settingsOpen = true"
      >
        <span class="ico-slot"><Icon name="settings" :size="16" /></span>
        <span>设置</span>
      </button>
      <div class="nav-status" :class="{ live: isLive }">
        <span class="dot" />{{ statusText }}
      </div>
      <div class="nav-user" :class="{ active: route.name === 'profile' }">
        <RouterLink
          v-if="!inRoom"
          to="/profile"
          class="nav-profile"
          title="个人资料与账号设置"
          aria-label="打开个人资料设置"
        >
          <FpAvatar class="nav-avatar" size="sm" :src="userAvatar" :text="userInitial" />
          <div class="nav-user-meta">
            <strong>{{ userName }}</strong>
            <span class="nav-profile-hint">个人资料</span>
          </div>
          <Icon class="nav-profile-arrow" name="chevron-right" :size="14" />
        </RouterLink>
        <div v-else class="nav-profile is-static" title="会议进行中暂不可修改个人资料">
          <FpAvatar class="nav-avatar" size="sm" :src="userAvatar" :text="userInitial" />
          <div class="nav-user-meta">
            <strong>{{ userName }}</strong>
            <span class="nav-profile-hint">会议进行中</span>
          </div>
        </div>
        <button type="button" class="nav-logout" title="退出登录" aria-label="退出登录" @click="signOut">
          <Icon name="log-out" :size="15" />
        </button>
      </div>
    </div>
  </aside>

  <main class="main" :class="{ 'main-room': route.name === 'room' }">
    <div class="main-inner">
      <RouterView />
    </div>
  </main>

  <HelpCenter v-model:visible="helpOpen" />
  <SettingsDrawer v-model:visible="settingsOpen" />
  <AsrSetupModal v-model:visible="asrSetupOpen" context="startup" />

  <FpModal v-model:visible="leaveNavOpen" title="离开会议">
    <template #header>
      <h3 class="modal-title">会议进行中</h3>
    </template>
    <p class="modal-note">{{ leaveNavNote }}</p>
    <template #footer>
      <FpButton variant="ghost" @click="cancelNavLeave">留在会议</FpButton>
      <FpButton variant="danger" :loading="leavingNav" @click="confirmNavLeave">离开会议</FpButton>
    </template>
  </FpModal>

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
