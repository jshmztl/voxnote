<script setup>
/* 全局 · 版本更新说明自动弹窗：
 * - 记录上次已展示的版本号（localStorage），版本变化（或首次启用该功能）时自动弹出当前版本更新内容
 * - 每个版本只弹一次；悬浮窗、会中、会前预览、登录 / 邀请页、设置页不打扰，等回到允许的页面再弹
 * - 网页版没有版本接口时，用更新说明里最新的版本号兜底 */
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ChangelogDialog from './ChangelogDialog.vue'
import { LATEST_CHANGELOG_VERSION, findChangelog } from '../data/changelog'

const route = useRoute()
const visible = ref(false)
const version = ref('')

const SEEN_KEY = 'voxnote-seen-version'
const QUIET_ROUTES = ['float', 'room', 'prejoin', 'login', 'invite', 'settings']
let pending = false

function canPrompt() {
  if (route.name === 'float') return false
  if (route.meta && route.meta.bare) return false
  if (QUIET_ROUTES.includes(route.name)) return false
  return true
}

function readSeen() {
  try {
    return localStorage.getItem(SEEN_KEY) || ''
  } catch (e) {
    return ''
  }
}

function markSeen(value) {
  try {
    localStorage.setItem(SEEN_KEY, value)
  } catch (e) {
    /* 隐私模式下写不进也不影响弹窗展示 */
  }
}

async function resolveVersion() {
  if (window.voxnote && window.voxnote.getAppInfo) {
    try {
      const info = await window.voxnote.getAppInfo()
      if (info && info.version) return String(info.version)
    } catch (e) {
      /* 取不到版本号时退回更新说明里的最新版本 */
    }
  }
  return LATEST_CHANGELOG_VERSION
}

function maybeOpen() {
  if (!pending || !canPrompt()) return
  pending = false
  visible.value = true
  markSeen(version.value)
}

onMounted(async () => {
  /* 悬浮窗是独立轻量窗口，不在里面弹更新说明 */
  if (route.name === 'float') return
  version.value = await resolveVersion()
  /* 当前版本不在更新说明里（例如过旧版本）时不自动弹窗 */
  if (!findChangelog(version.value)) return
  if (readSeen() === version.value) return
  pending = true
  maybeOpen()
})

watch(
  () => route.name,
  () => maybeOpen()
)
</script>

<template>
  <ChangelogDialog v-model:visible="visible" :current-version="version" />
</template>
