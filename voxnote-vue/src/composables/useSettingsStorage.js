import { computed, onMounted, ref, watch } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { formatBytes } from '../utils/format'

/* 数据与存储：保留策略同步、本地缓存统计与清理 */
export function useSettingsStorage(settings) {
  const retentionOptions = [
    { label: '30 天', value: '30' },
    { label: '90 天（默认）', value: '90' },
    { label: '180 天', value: '180' },
    { label: '永久保留', value: 'forever' }
  ]

  const exportRetentionOptions = [
    { label: '7 天（默认）', value: '7' },
    { label: '30 天', value: '30' }
  ]

  /* 改保留天数即同步服务端；失败时明确提示，避免以为已经生效 */
  watch(
    () => settings.retention,
    async (value) => {
      try {
        await API.saveMySettings(value === 'forever' ? 0 : Number(value) || 90)
      } catch (e) {
        showToast({ message: '保留策略未能同步到服务端，到期清理可能不生效', tone: 'warning' })
      }
    }
  )

  /* 本地缓存：Chromium 网页缓存 + 历史更新安装包，进入设置页时统计真实大小，清理后刷新 */
  const cacheInfo = ref(null)
  const cacheBusy = ref(false)
  const cacheText = computed(() => {
    if (!window.voxnote || !window.voxnote.cache) return '网页版无需清理'
    if (!cacheInfo.value) return '正在统计…'
    const info = cacheInfo.value
    const parts = [`网页缓存 ${formatBytes(info.browserCache || 0)}`]
    if (info.installerBytes > 0) {
      parts.push(`历史更新安装包 ${formatBytes(info.installerBytes)}（${info.installerCount || 0} 个）`)
    }
    return `当前占用 ${formatBytes(info.sizeBytes || 0)}（${parts.join(' · ')}）`
  })

  async function refreshCache() {
    if (!window.voxnote || !window.voxnote.cache) {
      cacheInfo.value = null
      return
    }
    cacheInfo.value = await window.voxnote.cache.info().catch(() => null)
  }

  async function clearCache() {
    if (cacheBusy.value) return
    if (!window.voxnote || !window.voxnote.cache) {
      showToast({ message: '网页版无需清理本地缓存', tone: 'info' })
      return
    }
    cacheBusy.value = true
    try {
      const result = await window.voxnote.cache.clear()
      await refreshCache()
      const cleared = result && result.clearedBytes ? formatBytes(result.clearedBytes) : ''
      showToast({ message: cleared ? `已清理本地缓存 ${cleared}` : '本地缓存已清理', tone: 'success' })
    } catch (e) {
      showToast({ message: `清理失败：${(e && e.message) || e}`, tone: 'error' })
    } finally {
      cacheBusy.value = false
    }
  }

  onMounted(async () => {
    refreshCache()
    /* 保留策略以服务端为准：巡检清理按账号存的天数执行，本地只是镜像 */
    try {
      const remote = await API.fetchMySettings()
      const days = Number(remote.retentionDays) || 0
      settings.retention = days === 0 ? 'forever' : String(days)
    } catch (e) {
      /* 离线时沿用本地设置 */
    }
  })

  return { retentionOptions, exportRetentionOptions, cacheText, cacheBusy, clearCache }
}
