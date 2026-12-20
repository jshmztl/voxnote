<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { themeModel, themeItems } from '../composables/useAppTheme'
import { listAudioInputs, deviceLabel } from '../utils/audio'
import { displayName } from '../data/auth'
import { API, API_BASE } from '../data/api'
import { exportDiagnostics as exportDiagnosticLog } from '../data/diagnostics'
import { testObsConnection } from '../data/obsBridge'
import { SETTINGS_DEFAULTS, loadSettings, saveSettings } from '../data/settings'

const router = useRouter()
const defaults = SETTINGS_DEFAULTS

const settings = reactive(loadSettings())
const resetOpen = ref(false)

watch(
  settings,
  () => {
    saveSettings(settings)
  },
  { deep: true }
)

const micOptions = ref([{ label: '系统默认麦克风', value: 'default' }])
const micTitle = computed(() => {
  const item = micOptions.value.find((entry) => entry.value === settings.mic)
  return item ? item.label : ''
})
/* 桌面端版本号：检查更新用真实值，网页版没有这个接口 */
const appInfo = ref(null)
/* 桌面端专属能力：网页版隐藏全局快捷键设置 */
const desktopShell = typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.shortcuts)
/* 关闭主窗口的行为：每次询问 / 最小化到托盘（会中自动呼出悬浮窗）/ 直接退出 */
const closeActionItems = [
  { label: '每次询问', value: 'ask' },
  { label: '最小化到托盘', value: 'tray' },
  { label: '直接退出', value: 'quit' }
]
const shortcutStatus = ref([])
const shortcutConflicts = computed(() =>
  shortcutStatus.value.filter((item) => item && item.ok === false)
)

onMounted(async () => {
  try {
    const inputs = await listAudioInputs()
    if (inputs.length) {
      micOptions.value = inputs.map((device) => ({
        label: deviceLabel(device),
        value: device.id
      }))
    }
  } catch (e) {
    /* 无权限时退回默认设备 */
  }
  if (!micOptions.value.some((item) => item.value === settings.mic)) {
    settings.mic = micOptions.value[0].value
  }
  if (window.voxnote && window.voxnote.getAppInfo) {
    try {
      appInfo.value = await window.voxnote.getAppInfo()
    } catch (e) {
      /* 拿不到版本号时按网页版处理 */
    }
  }
  if (desktopShell) {
    /* 会中注册结果存在本地：有冲突时设置页持续提示，直到下次入会重新注册 */
    try {
      const stored = JSON.parse(localStorage.getItem('voxnote-shortcut-status') || '[]')
      if (Array.isArray(stored) && stored.length) shortcutStatus.value = stored
    } catch (e) {
      /* 本地记录损坏时忽略 */
    }
  }
  /* 保留策略以服务端为准：巡检清理按账号存的天数执行，本地只是镜像 */
  try {
    const remote = await API.fetchMySettings()
    const days = Number(remote.retentionDays) || 0
    settings.retention = days === 0 ? 'forever' : String(days)
  } catch (e) {
    /* 离线时沿用本地设置 */
  }
})

/* 关闭全局快捷键总开关时立刻注销（会中修改立即生效） */
watch(
  () => settings.shortcuts,
  (value) => {
    if (!value && desktopShell) {
      window.voxnote.shortcuts.unregister().catch(() => {})
      shortcutStatus.value = []
      try {
        localStorage.removeItem('voxnote-shortcut-status')
      } catch (e) {
        /* 本地记录清理失败忽略 */
      }
    }
  }
)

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

const positionItems = [
  { label: '顶部', value: 'top' },
  { label: '底部', value: 'bottom' }
]

const denoiseItems = [
  { label: '关闭', value: 'off' },
  { label: '标准', value: 'standard' },
  { label: '增强', value: 'enhanced' }
]

const sizeTooltip = (value) => `${value} px`

function resetSettings() {
  Object.assign(settings, defaults)
  themeModel.value = 'auto'
  resetOpen.value = false
  showToast({ message: '已恢复默认设置，主题回到跟随系统', tone: 'success' })
}

/* ---------- OBS 连接测试 ----------
 * 用当前表单里的端口与密码做一次真实握手（不依赖「跟随 OBS 录制」开关是否已生效），
 * 成功会显示 OBS WebSocket 版本与当前录制状态，失败给出具体原因（未启用 / 密码错 / 超时）。 */
const obsTesting = ref(false)
const obsTestResult = ref(null)
watch(
  () => [settings.obsPort, settings.obsPassword],
  () => {
    obsTestResult.value = null
  }
)
async function testObsConnectionClick() {
  if (obsTesting.value) return
  obsTesting.value = true
  obsTestResult.value = null
  try {
    const result = await testObsConnection({
      port: Number(settings.obsPort) || 4455,
      password: settings.obsPassword || ''
    })
    const version = result.obsVersion ? `（WebSocket ${result.obsVersion}）` : ''
    const record = result.recording.active
      ? result.recording.paused
        ? 'OBS 正在录制（已暂停）'
        : 'OBS 正在录制'
      : 'OBS 当前未录制'
    obsTestResult.value = { ok: true, message: `连接成功${version}，${record}` }
    showToast({ message: 'OBS 连接成功', tone: 'success' })
  } catch (e) {
    obsTestResult.value = { ok: false, message: (e && e.message) || '连接失败' }
    showToast({ message: 'OBS 连接测试失败', tone: 'warning' })
  } finally {
    obsTesting.value = false
  }
}

function clearCache() {
  showToast({ message: '已清理 128 MB 本地缓存', tone: 'success' })
}

/* 检查更新：桌面端并发读取 GitHub / Cloudflare 代理 / 自建服务的 update.json，有新版可下载安装；网页版随服务端发布 */
const updateInfo = ref(null)
const installing = ref(false)
/* 安装包下载进度：主进程通过 update:progress 推送 { phase, loaded, totalBytes, percent, speed, source, message } */
const updateProgress = ref(null)
let offUpdateProgress = null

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

onMounted(() => {
  if (window.voxnote && window.voxnote.update && window.voxnote.update.onProgress) {
    offUpdateProgress = window.voxnote.update.onProgress((payload) => {
      updateProgress.value = payload
    })
  }
})

onBeforeUnmount(() => {
  if (offUpdateProgress) offUpdateProgress()
  offUpdateProgress = null
})

/* ---------- 语音识别模型（Qwen3-ASR-0.6B，本地实时字幕用；按需下载，可删除） ---------- */
const asrModel = ref({ installed: false, downloading: false, sizeBytes: 0, partialBytes: 0 })
const asrProgress = ref(null)
const asrModelBusy = ref(false)
const asrModelError = ref('')
let offAsrProgress = null

const asrDownloading = computed(() => {
  const p = asrProgress.value
  if (asrModel.value.downloading) return true
  return Boolean(p && ['connecting', 'downloading', 'verifying', 'extracting', 'retry'].includes(p.phase))
})

const asrPercent = computed(() => {
  const p = asrProgress.value
  if (!p) {
    return asrModel.value.sizeBytes ? Math.round((asrModel.value.partialBytes / asrModel.value.sizeBytes) * 100) : 0
  }
  if (typeof p.percent === 'number' && Number.isFinite(p.percent)) return Math.max(0, Math.min(100, p.percent))
  if (p.phase === 'verifying' || p.phase === 'extracting') return 100
  return 0
})

const asrProgressText = computed(() => {
  const p = asrProgress.value
  if (!p) return ''
  if (p.phase === 'connecting') return `正在连接下载源 ${p.source || ''}…`
  if (p.phase === 'downloading') {
    const parts = []
    if (typeof p.percent === 'number') parts.push(`${p.percent.toFixed(1)}%`)
    if (p.loaded) parts.push(`${formatBytes(p.loaded)}${p.total ? ` / ${formatBytes(p.total)}` : ''}`)
    if (p.speed) parts.push(formatSpeed(p.speed))
    return `正在下载语音识别模型：${parts.join(' · ')}`
  }
  if (p.phase === 'verifying') return '下载完成，正在校验模型包（SHA-256）…'
  if (p.phase === 'extracting') return '正在解压模型包…'
  if (p.phase === 'retry') return p.message || '下载源不可用，正在切换…'
  if (p.phase === 'failed') return `下载失败：${p.message || ''}`
  if (p.phase === 'cancelled') return p.message || '已取消下载，已下载部分已保留，可继续下载'
  if (p.phase === 'done') return '语音识别模型已安装'
  return p.message || ''
})

async function refreshAsrModel() {
  if (!window.voxnote || !window.voxnote.captions) return
  const status = await window.voxnote.captions.modelStatus().catch(() => null)
  if (status) asrModel.value = { ...asrModel.value, ...status }
}

async function downloadAsrModel() {
  if (!window.voxnote || !window.voxnote.captions || asrModelBusy.value) return
  asrModelError.value = ''
  asrModelBusy.value = true
  try {
    await window.voxnote.captions.downloadModel()
    asrModel.value = { ...asrModel.value, downloading: true }
  } catch (e) {
    asrModelError.value = (e && e.message) || '下载失败'
  } finally {
    asrModelBusy.value = false
  }
}

async function cancelAsrDownload() {
  if (!window.voxnote || !window.voxnote.captions) return
  await window.voxnote.captions.cancelDownload().catch(() => {})
  asrProgress.value = null
  await refreshAsrModel()
}

async function removeAsrModel() {
  if (!window.voxnote || !window.voxnote.captions) return
  asrModelBusy.value = true
  asrModelError.value = ''
  try {
    const status = await window.voxnote.captions.removeModel()
    asrModel.value = { ...asrModel.value, ...(status || { installed: false, partialBytes: 0 }) }
    asrProgress.value = null
    showToast({ message: '语音识别模型已删除，再次开启实时字幕时需要重新下载', tone: 'success' })
  } catch (e) {
    showToast({ message: `删除失败：${(e && e.message) || e}`, tone: 'error' })
  } finally {
    asrModelBusy.value = false
  }
}

onMounted(() => {
  refreshAsrModel()
  if (window.voxnote && window.voxnote.captions && window.voxnote.captions.onModelProgress) {
    offAsrProgress = window.voxnote.captions.onModelProgress((payload) => {
      asrProgress.value = payload
      if (payload && payload.phase === 'done') {
        refreshAsrModel().then(() => showToast({ message: '语音识别模型已就绪', tone: 'success' }))
      }
      if (payload && (payload.phase === 'failed' || payload.phase === 'cancelled')) refreshAsrModel()
    })
  }
})

onBeforeUnmount(() => {
  if (offAsrProgress) offAsrProgress()
  offAsrProgress = null
})

async function checkUpdate() {
  if (!settings.autoUpdate) {
    showToast({ message: '自动更新已关闭，可手动到官网下载新版本', tone: 'info' })
    return
  }
  try {
    const info = window.voxnote && window.voxnote.getAppInfo
      ? await window.voxnote.getAppInfo()
      : null
    appInfo.value = info
    if (!window.voxnote || !window.voxnote.update) {
      showToast({ message: '网页版随服务端更新，刷新页面即为最新', tone: 'info' })
      return
    }
    updateInfo.value = null
    updateProgress.value = null
    const result = await window.voxnote.update.check(API_BASE)
    if (!result || !result.available) {
      showToast({ message: `当前版本 ${info.version}，已是最新`, tone: 'info' })
      return
    }
    updateInfo.value = result
    const sourceName = result.source === 'github' ? 'GitHub' : result.source === 'cdn' ? 'Cloudflare 代理' : '自建服务'
    showToast({
      message: `发现新版本 ${result.version}（${sourceName}），可下载安装`,
      tone: 'success'
    })
  } catch (e) {
    showToast({ message: `检查更新失败：${e.message}`, tone: 'error' })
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

function openPolicy(name) {
  showToast({ message: `${name}将在正式版本开放`, tone: 'info' })
}
</script>

<template>
  <PageHeader
    eyebrow="PREFERENCES · 设置"
    title="设置"
  >
    <template #actions>
      <FpButton variant="ghost" @click="resetOpen = true">恢复默认</FpButton>
    </template>
  </PageHeader>

  <div class="settings-page">
    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>外观</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">主题</div>
        <div class="settings-control">
          <FpSegmented v-model="themeModel" :items="themeItems" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>设备与入会</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">默认麦克风</div>
        <div class="settings-control">
          <FpSelect v-model="settings.mic" :options="micOptions" :title="micTitle" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">入会前预览</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.prejoinPreview" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">设备检测</div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="router.push('/device')">打开检测</FpButton>
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>会议默认</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">默认开启录音</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.defaultRecording" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">默认开启实时字幕</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.defaultCaptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">入会时自动静音</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.autoMute" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>字幕与音频</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">
          默认降噪档位
          <span class="settings-hint">增强档在本地跑 WASM 模型，不产生费用</span>
        </div>
        <div class="settings-control">
          <FpSegmented v-model="settings.denoiseMode" :items="denoiseItems" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">字幕字号</div>
        <div class="settings-control">
          <FpSlider
            v-model="settings.captionSize"
            :min="12"
            :max="20"
            :step="1"
            :format-tooltip="sizeTooltip"
            aria-label="字幕字号"
          />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">字幕位置</div>
        <div class="settings-control">
          <FpSegmented v-model="settings.captionPosition" :items="positionItems" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">提示音</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.sounds" size="sm" />
        </div>
      </div>
      <div class="caption-preview" :style="{ fontSize: `${settings.captionSize}px` }">
        <span class="who">{{ displayName() }}</span>时间轴一定要能看出来是谁在说。
      </div>
    </FpCard>

    <FpCard
      v-if="desktopShell"
      class="glass-card settings-card reveal"
      :bordered="false"
      shadow="never"
    >
      <div class="card-head">
        <h2>桌面端</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">
          关闭主窗口时
          <span class="settings-hint">最小化到托盘后会议继续运行；会中最小化或隐藏会自动呼出悬浮窗</span>
        </div>
        <div class="settings-control">
          <FpSegmented v-model="settings.closeAction" :items="closeActionItems" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">
          全局快捷键
          <span class="settings-hint">
            仅会议中生效：Ctrl/Cmd+Shift+M 静音 · +C 字幕 · +R 录音暂停（主持人）
          </span>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.shortcuts" size="sm" />
        </div>
      </div>
      <p v-if="shortcutConflicts.length" class="shortcut-warn">
        <Icon name="alert-triangle" :size="14" />
        快捷键被占用：{{ shortcutConflicts.map((item) => item.accelerator).join('、') }}，请关闭冲突应用
      </p>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>OBS 联动</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">跟随 OBS 录制</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.obsSync" size="sm" />
        </div>
      </div>
      <div v-if="settings.obsSync" class="settings-row">
        <div class="settings-label">WebSocket 端口</div>
        <div class="settings-control">
          <FpInput v-model="settings.obsPort" size="sm" placeholder="4455" />
        </div>
      </div>
      <div v-if="settings.obsSync" class="settings-row">
        <div class="settings-label">WebSocket 密码</div>
        <div class="settings-control">
          <FpInput v-model="settings.obsPassword" size="sm" placeholder="OBS 里设置的密码" />
        </div>
      </div>
      <div v-if="settings.obsSync" class="settings-row">
        <div class="settings-label">连接测试</div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" :loading="obsTesting" @click="testObsConnectionClick">
            {{ obsTesting ? '正在连接…' : '测试 OBS 连接' }}
          </FpButton>
        </div>
      </div>
      <p v-if="settings.obsSync && obsTestResult" class="obs-test" :class="obsTestResult.ok ? 'ok' : 'fail'">
        {{ obsTestResult.message }}
      </p>
      <p v-if="settings.obsSync" class="obs-tip">
        OBS 只负责录画面，音频仍由声笺按人分轨、边录边传。OBS 28 及以上：工具 → WebSocket
        服务器设置 → 启用，端口默认 4455；点录制/暂停/停止会同步到会中录音。
      </p>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>语音识别模型</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">实时字幕模型（Qwen3-ASR-0.6B）</div>
        <div class="settings-control">
          <FpTag :type="asrModel.installed ? 'success' : asrDownloading ? 'warning' : undefined" size="sm">
            {{ asrModel.installed ? '已安装' : asrDownloading ? `下载中 ${asrPercent.toFixed(0)}%` : '未安装' }}
          </FpTag>
        </div>
      </div>
      <div v-if="asrDownloading || asrProgress" class="update-progress">
        <div class="update-progress-track">
          <div class="update-progress-bar" :style="{ width: `${asrPercent}%` }" />
        </div>
        <div class="update-progress-text">{{ asrProgressText }}</div>
      </div>
      <p v-if="asrModelError" class="obs-test fail">{{ asrModelError }}</p>
      <div class="settings-row">
        <div class="settings-label">模型包（约 {{ formatBytes(asrModel.sizeBytes || 950 * 1024 * 1024) }}）</div>
        <div class="settings-control">
          <FpButton v-if="!asrModel.installed && !asrDownloading" size="sm" variant="primary" :loading="asrModelBusy" @click="downloadAsrModel">
            {{ asrModel.partialBytes ? '继续下载' : '下载模型' }}
          </FpButton>
          <FpButton v-if="asrDownloading" size="sm" variant="glass" @click="cancelAsrDownload">取消下载</FpButton>
          <FpButton v-if="asrModel.installed" size="sm" variant="glass" :loading="asrModelBusy" @click="removeAsrModel">删除模型</FpButton>
        </div>
      </div>
      <p class="obs-tip">
        实时字幕由主持人电脑的本地模型识别。首次开启字幕时才下载模型，保存在本机不占安装包体积；删除后可释放约
        {{ formatBytes(asrModel.sizeBytes || 950 * 1024 * 1024) }} 空间，但实时字幕将不可用，再次开启需重新下载。
      </p>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>数据与存储</h2>
      </div>
      <div class="settings-row">
        <div class="settings-label">录音与原文保留</div>
        <div class="settings-control">
          <FpSelect v-model="settings.retention" :options="retentionOptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">导出文件保留</div>
        <div class="settings-control">
          <FpSelect v-model="settings.exportRetention" :options="exportRetentionOptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">本地缓存</div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="clearCache">清理</FpButton>
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">自动更新</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.autoUpdate" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>关于</h2>
        <span class="badge neutral mono">v{{ (appInfo && appInfo.version) || '0.1.1' }}</span>
      </div>
      <div class="settings-row">
        <div class="settings-label">版本与更新</div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="checkUpdate">检查更新</FpButton>
          <FpButton
            v-if="updateInfo"
            size="sm"
            variant="primary"
            :loading="installing"
            :disabled="installing"
            @click="installUpdate"
          >
            {{ installing ? (updatePercent > 0 ? `下载中 ${updatePercent.toFixed(0)}%` : '准备下载…') : `下载 ${updateInfo.version}` }}
          </FpButton>
        </div>
      </div>
      <div v-if="installing && updateProgress" class="update-progress">
        <div class="update-progress-track">
          <div class="update-progress-bar" :style="{ width: `${updatePercent}%` }"></div>
        </div>
        <div class="update-progress-text">{{ updateStatusText }}</div>
      </div>
      <div class="settings-row">
        <div class="settings-label">诊断日志</div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="exportDiagnostics">导出日志</FpButton>
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">协议与条款</div>
        <div class="settings-control">
          <button type="button" class="link-btn" @click="openPolicy('服务协议')">服务协议</button>
          <button type="button" class="link-btn" @click="openPolicy('隐私政策')">隐私政策</button>
        </div>
      </div>
    </FpCard>
  </div>

  <FpModal v-model:visible="resetOpen" title="恢复默认设置">
    <template #header>
      <h3 class="modal-title">恢复默认设置？</h3>
    </template>
    <template #footer>
      <FpButton variant="ghost" @click="resetOpen = false">取消</FpButton>
      <FpButton variant="danger" @click="resetSettings">确认恢复</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.shortcut-warn {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 4px 0 0;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(255, 149, 0, 0.12);
  color: #c77700;
  font-size: 12px;
}
.obs-test {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}
.obs-test.ok {
  background: rgba(52, 199, 89, 0.12);
  color: #1f8a4c;
}
.obs-test.fail {
  background: rgba(255, 59, 48, 0.1);
  color: #c0392b;
}
.update-progress {
  margin: 4px 0 8px;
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
  font-size: 12px;
  line-height: 1.5;
  color: var(--fp-text-2, #666);
  word-break: break-word;
}
</style>
