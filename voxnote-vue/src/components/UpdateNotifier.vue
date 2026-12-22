<script setup>
/* 全局 · 自动检查更新（仅桌面端）：
 * - 启动 4 秒后自动检查一次；之后每 4 小时检查一次；窗口重新聚焦且距上次检查超过 30 分钟时补查一次
 * - 遵守设置页「自动检查更新」开关；会议中 / 会前预览 / 悬浮窗 / 登录页 / 设置页不弹窗打扰
 * - 发现新版本时弹窗：立即更新（带下载进度，完成后启动安装程序）/ 稍后 / 忽略此版本（本地记住，下个版本仍会提醒）
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { showToast } from 'fluidpill'
import { loadSettings } from '../data/settings'
import { API_BASE } from '../data/api'
import { findChangelog } from '../data/changelog'

const route = useRoute()
const desktop = typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.update)
const dialogOpen = ref(false)
const updateInfo = ref(null)
const currentVersion = ref('')
const installing = ref(false)
const updateProgress = ref(null)

const SKIP_KEY = 'voxnote-update-skipped-version'
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
const FOCUS_MIN_GAP_MS = 30 * 60 * 1000
const QUIET_ROUTES = ['float', 'room', 'prejoin', 'login', 'invite', 'settings']

let startTimer = null
let intervalTimer = null
let offProgress = null
let checking = false
let lastCheckAt = 0

function promptAllowed() {
  if (!desktop) return false
  if (QUIET_ROUTES.includes(route.name)) return false
  if (route.meta && route.meta.bare) return false
  /* 更新说明等其他弹窗正开着时先不叠加，等下次聚焦 / 定时检查再提示 */
  if (typeof document !== 'undefined' && document.querySelector('.fp-modal')) return false
  return true
}

/* 新版本若已写进内置更新说明，弹窗里直接展示详细更新内容；否则退回 update.json 的 notes */
const nextEntry = computed(() => (updateInfo.value ? findChangelog(updateInfo.value.version) : null))

function skippedVersion() {
  try {
    return localStorage.getItem(SKIP_KEY) || ''
  } catch (e) {
    return ''
  }
}

async function runCheck() {
  if (checking || dialogOpen.value || !promptAllowed()) return
  if (loadSettings().autoUpdate === false) return
  checking = true
  lastCheckAt = Date.now()
  try {
    const result = await window.voxnote.update.check(API_BASE)
    if (!result || !result.available) return
    if (result.version === skippedVersion()) return
    /* 检查耗时期间可能已切到设置页 / 会议页等安静页面，结束后再确认一次，避免在设置页上叠加弹窗 */
    if (!promptAllowed()) return
    if (!currentVersion.value) {
      try {
        const info = window.voxnote.getAppInfo ? await window.voxnote.getAppInfo() : null
        currentVersion.value = (info && info.version) || ''
      } catch (e) {
        /* 取不到当前版本号不影响提示新版本 */
      }
    }
    updateInfo.value = result
    updateProgress.value = null
    dialogOpen.value = true
  } catch (e) {
    /* 自动检查静默失败，不打扰用户；下次周期/聚焦再试 */
  } finally {
    checking = false
  }
}

/* 更新弹窗只允许点「稍后 / 忽略此版本」关闭：拦截点击遮罩和 Esc，
 * 避免切出窗口再点回来时误触遮罩把弹窗关掉（下载中尤其容易以为任务丢了） */
function keepOpen() {}

function later() {
  dialogOpen.value = false
}

/* 忽略此版本：记住版本号，之后不再为它弹窗；发布更新的版本时照常提醒 */
function skipVersion() {
  if (updateInfo.value) {
    try {
      localStorage.setItem(SKIP_KEY, String(updateInfo.value.version))
    } catch (e) {
      /* 隐私模式下写不进也不影响关闭弹窗 */
    }
  }
  dialogOpen.value = false
}

async function installNow() {
  if (!updateInfo.value || installing.value) return
  installing.value = true
  updateProgress.value = { phase: 'probing', message: '正在选择最快的下载源…' }
  try {
    await window.voxnote.update.install(updateInfo.value.url)
    showToast({ message: '安装包已下载并校验通过，正在启动安装程序…', tone: 'success' })
  } catch (e) {
    updateProgress.value = null
    showToast({ message: `下载安装包失败：${e.message}`, tone: 'error' })
  } finally {
    installing.value = false
  }
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

function formatSpeed(bytesPerSec) {
  const n = Number(bytesPerSec) || 0
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB/s`
  return `${Math.max(1, Math.round(n / 1024))} KB/s`
}

const updatePercent = computed(() => {
  const p = updateProgress.value
  if (!p) return 0
  if (typeof p.percent === 'number' && Number.isFinite(p.percent)) return Math.max(0, Math.min(100, p.percent))
  if (p.phase === 'verifying' || p.phase === 'launching') return 100
  return 0
})

const updateStatusText = computed(() => {
  const p = updateProgress.value
  if (!p) return ''
  if (p.phase === 'probing') return '正在探测最快的下载源…'
  if (p.phase === 'connecting') return `正在连接 ${p.source || '下载源'}${p.attempts > 1 ? `（${p.attempt}/${p.attempts}）` : ''}…`
  if (p.phase === 'downloading') {
    const parts = []
    if (typeof p.percent === 'number') parts.push(`${p.percent.toFixed(1)}%`)
    const size = p.loaded ? `${formatBytes(p.loaded)}${p.totalBytes ? ` / ${formatBytes(p.totalBytes)}` : ''}` : ''
    if (size) parts.push(size)
    if (p.speed) parts.push(formatSpeed(p.speed))
    return `正在从 ${p.source || '下载源'} 下载：${parts.join(' · ')}`
  }
  if (p.phase === 'verifying') return '下载完成，正在校验安装包（SHA-256）…'
  if (p.phase === 'retry') return p.message || '正在切换下载源…'
  if (p.phase === 'launching') return '下载完成，正在启动安装程序…'
  if (p.phase === 'failed') return `下载失败：${p.message || ''}`
  return p.message || ''
})

function onFocus() {
  if (Date.now() - lastCheckAt >= FOCUS_MIN_GAP_MS) runCheck()
}

onMounted(() => {
  /* 悬浮窗是独立轻量窗口，不参与自动检查；网页版没有 update 接口 */
  if (!desktop || route.name === 'float') return
  if (window.voxnote.update.onProgress) {
    offProgress = window.voxnote.update.onProgress((payload) => {
      if (payload) updateProgress.value = payload
    })
  }
  startTimer = setTimeout(runCheck, 4000)
  intervalTimer = setInterval(runCheck, CHECK_INTERVAL_MS)
  window.addEventListener('focus', onFocus)
})

onBeforeUnmount(() => {
  if (startTimer) clearTimeout(startTimer)
  if (intervalTimer) clearInterval(intervalTimer)
  startTimer = null
  intervalTimer = null
  window.removeEventListener('focus', onFocus)
  if (offProgress) offProgress()
  offProgress = null
})
</script>

<template>
  <FpModal
    v-if="desktop && updateInfo"
    v-model:visible="dialogOpen"
    title="发现新版本"
    :before-close="keepOpen"
  >
    <template #header>
      <h3 class="modal-title">发现新版本 v{{ updateInfo.version }}</h3>
    </template>
    <p class="modal-note">
      当前版本 v{{ currentVersion || '—' }}，新版本 v{{ updateInfo.version }} 已发布。
      <template v-if="!nextEntry && updateInfo.notes">{{ updateInfo.notes }}</template>
    </p>
    <div v-if="nextEntry" class="update-notify-changes">
      <p class="unc-title">{{ nextEntry.title }}</p>
      <div v-for="group in nextEntry.groups" :key="group.label" class="unc-group">
        <span class="unc-label" :class="group.tone || 'improve'">{{ group.label }}</span>
        <ul class="unc-items">
          <li v-for="item in group.items" :key="item">{{ item }}</li>
        </ul>
      </div>
      <p class="unc-tip">更新后首次打开会自动展示本次更新说明，历史记录可在「设置 → 关于 → 更新说明」查看。</p>
    </div>
    <div v-if="installing && updateProgress" class="update-notify-progress">
      <div class="update-progress-track">
        <div class="update-progress-bar" :style="{ width: `${updatePercent}%` }"></div>
      </div>
      <div class="update-progress-text">{{ updateStatusText }}</div>
    </div>
    <template #footer>
      <FpButton variant="ghost" :disabled="installing" @click="skipVersion">忽略此版本</FpButton>
      <FpButton variant="ghost" :disabled="installing" @click="later">稍后</FpButton>
      <FpButton variant="primary" :loading="installing" :disabled="installing" @click="installNow">
        {{ installing ? (updatePercent > 0 ? `下载中 ${updatePercent.toFixed(0)}%` : '准备下载…') : `立即更新到 ${updateInfo.version}` }}
      </FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.update-notify-changes {
  margin: 10px 0 2px;
  padding: 10px 12px;
  max-height: 240px;
  overflow-y: auto;
  border-radius: 12px;
  background: var(--surface-3);
  border: 1px solid var(--color-border);
}
.unc-title {
  margin: 0 0 6px;
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
}
.unc-group {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 5px;
}
.unc-label {
  flex: none;
  padding: 0 6px;
  border-radius: 6px;
  font-size: var(--text-2xs);
  font-weight: 650;
  line-height: var(--leading-loose);
}
.unc-label.new { color: #1b8a4b; background: rgba(52, 199, 89, 0.14); }
.unc-label.improve { color: var(--color-accent, #0a74d8); background: var(--color-accent-soft, rgba(10, 132, 255, 0.13)); }
.unc-label.fix { color: #b86a00; background: rgba(255, 149, 0, 0.15); }
.unc-items {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.unc-items li {
  position: relative;
  padding-left: 10px;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--color-text-secondary);
  word-break: break-word;
}
.unc-items li::before {
  content: "";
  position: absolute;
  left: 1px;
  top: 0.62em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
  opacity: 0.7;
}
.unc-tip {
  margin: 8px 0 0;
  font-size: var(--text-xs);
  line-height: 1.55;
  color: var(--color-text-tertiary);
}
.update-notify-progress {
  margin: 12px 0 4px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(127, 127, 127, 0.08);
}
.update-progress-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.2);
  overflow: hidden;
}
.update-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #0a84ff, #5ac8fa);
  transition: width 0.2s ease;
}
.update-progress-text {
  margin-top: 8px;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary, #666);
  word-break: break-word;
}
</style>
