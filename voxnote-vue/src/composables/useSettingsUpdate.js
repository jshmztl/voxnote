import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { showToast } from 'fluidpill'
import { LATEST_CHANGELOG_VERSION } from '../data/changelog'
import { API_BASE } from '../data/api'
import { exportDiagnostics as exportDiagnosticLog } from '../data/diagnostics'
import { formatBytes, formatSpeed } from '../utils/format'

/* 关于与更新：版本号、检查更新、安装包下载进度与诊断日志导出 */
export function useSettingsUpdate() {
  /* 桌面端版本号：检查更新用真实值，网页版没有这个接口 */
  const appInfo = ref(null)
  /* 关于卡片与更新说明里显示的版本号：网页版退回更新说明里的最新版本 */
  const displayVersion = computed(() => {
    const info = appInfo.value
    return (info && info.version) || LATEST_CHANGELOG_VERSION
  })

  /* 检查更新：桌面端并发读取 GitHub / Cloudflare 代理 / 自建服务的 update.json，有新版可下载安装；网页版随服务端发布 */
  const updateInfo = ref(null)
  const installing = ref(false)
  const updateChecking = ref(false)
  /* 检查更新进度：主进程通过 update:check-progress 推送 { source, ok, done, total } */
  const updateCheckProgress = ref(null)
  /* 安装包下载进度：主进程通过 update:progress 推送 { phase, loaded, totalBytes, percent, speed, source, message } */
  const updateProgress = ref(null)
  let offUpdateProgress = null
  let offUpdateCheckProgress = null

  const UPDATE_SOURCE_LABELS = {
    cnb: '腾讯 CNB',
    github: 'GitHub',
    cdn: 'Cloudflare 代理',
    server: '自建服务'
  }

  const updateCheckStatusText = computed(() => {
    const p = updateCheckProgress.value
    if (!p || !p.total) return '正在连接更新服务器，并发查询 CNB / GitHub / Cloudflare / 自建服务…'
    if (p.done >= p.total) return '已获取全部更新源结果，正在比对版本号…'
    const name = UPDATE_SOURCE_LABELS[p.source] || p.source || '更新源'
    return `正在查询更新源（${p.done}/${p.total}）：${name}${p.ok ? ' 已响应' : ' 无响应'}，等待其余来源…`
  })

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
    if (p.phase === 'connecting') {
      const attempts = p.attempts > 1 ? `（${p.attempt}/${p.attempts}）` : ''
      return `正在连接 ${p.source || '下载源'}${attempts}…`
    }
    if (p.phase === 'downloading') {
      const parts = []
      if (typeof p.percent === 'number') parts.push(`${p.percent.toFixed(1)}%`)
      if (p.loaded) parts.push(`${formatBytes(p.loaded)}${p.totalBytes ? ` / ${formatBytes(p.totalBytes)}` : ''}`)
      if (p.speed) parts.push(formatSpeed(p.speed))
      return `正在从 ${p.source || '下载源'} 下载：${parts.join(' · ')}`
    }
    if (p.phase === 'verifying') return '下载完成，正在校验安装包（SHA-256）…'
    if (p.phase === 'retry') return p.message || '当前下载源不可用，正在切换…'
    if (p.phase === 'launching') return '下载完成，正在启动安装程序…'
    if (p.phase === 'failed') return `下载失败：${p.message || ''}`
    return p.message || ''
  })

  onMounted(async () => {
    if (window.voxnote && window.voxnote.update && window.voxnote.update.onProgress) {
      offUpdateProgress = window.voxnote.update.onProgress((payload) => {
        updateProgress.value = payload
      })
    }
    if (window.voxnote && window.voxnote.update && window.voxnote.update.onCheckProgress) {
      offUpdateCheckProgress = window.voxnote.update.onCheckProgress((payload) => {
        if (updateChecking.value) updateCheckProgress.value = payload
      })
    }
    if (window.voxnote && window.voxnote.getAppInfo) {
      try {
        appInfo.value = await window.voxnote.getAppInfo()
      } catch (e) {
        /* 拿不到版本号时按网页版处理 */
      }
    }
  })

  onBeforeUnmount(() => {
    if (offUpdateProgress) offUpdateProgress()
    offUpdateProgress = null
    if (offUpdateCheckProgress) offUpdateCheckProgress()
    offUpdateCheckProgress = null
  })

  /* 手动检查更新不受「自动检查更新」开关限制（开关只控制启动/定时/聚焦时的后台自动检查） */
  async function checkUpdate() {
    if (updateChecking.value || installing.value) return
    try {
      const info = window.voxnote && window.voxnote.getAppInfo
        ? await window.voxnote.getAppInfo()
        : null
      appInfo.value = info
      if (!window.voxnote || !window.voxnote.update) {
        showToast({ message: '网页版随服务端更新，刷新页面即为最新', tone: 'info' })
        return
      }
      updateChecking.value = true
      updateCheckProgress.value = null
      updateInfo.value = null
      updateProgress.value = null
      const result = await window.voxnote.update.check(API_BASE)
      if (!result || !result.available) {
        showToast({ message: `当前版本 ${info && info.version}，已是最新`, tone: 'info' })
        return
      }
      updateInfo.value = result
      const sourceName = UPDATE_SOURCE_LABELS[result.source] || (result.source === 'cdn' ? 'Cloudflare 代理' : '自建服务')
      showToast({
        message: `发现新版本 ${result.version}（${sourceName}），可下载安装`,
        tone: 'success'
      })
    } catch (e) {
      showToast({ message: `检查更新失败：${e.message}`, tone: 'error' })
    } finally {
      updateChecking.value = false
      updateCheckProgress.value = null
    }
  }

  async function installUpdate() {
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

  async function exportDiagnostics() {
    try {
      const fileName = await exportDiagnosticLog()
      showToast({ message: `诊断日志已导出：${fileName}`, tone: 'success' })
    } catch (e) {
      showToast({ message: `诊断日志导出失败：${e.message}`, tone: 'error' })
    }
  }

  return {
    displayVersion,
    updateChecking,
    installing,
    updateInfo,
    updatePercent,
    updateCheckStatusText,
    updateProgress,
    updateStatusText,
    checkUpdate,
    installUpdate,
    exportDiagnostics
  }
}
