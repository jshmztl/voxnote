<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import AsrModelSources from '../components/AsrModelSources.vue'
import ChangelogDialog from '../components/ChangelogDialog.vue'
import { LATEST_CHANGELOG_VERSION } from '../data/changelog'
import { themeModel, themeItems } from '../composables/useAppTheme'
import { accentItems, accentModel, activeAccent, resetAccent } from '../composables/useAppAccent'
import { listAudioInputs, deviceLabel } from '../utils/audio'
import { API, API_BASE } from '../data/api'
import { exportDiagnostics as exportDiagnosticLog } from '../data/diagnostics'
import { testObsConnection } from '../data/obsBridge'
import { SETTINGS_DEFAULTS, loadSettings, saveSettings } from '../data/settings'
import { BUBBLE_GROUPS, bubbleStyleLabel } from '../data/bubbleStyles'

/* embedded = 在会中设置抽屉里渲染：不显示整页页头，内容随抽屉宽度单列排布 */
defineProps({
  embedded: { type: Boolean, default: false }
})

const router = useRouter()
const defaults = SETTINGS_DEFAULTS

const settings = reactive(loadSettings())
const resetOpen = ref(false)
const changelogOpen = ref(false)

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
/* 关于卡片与更新说明里显示的版本号：网页版退回更新说明里的最新版本 */
const displayVersion = computed(() => {
  const info = appInfo.value
  return (info && info.version) || LATEST_CHANGELOG_VERSION
})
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

/* 字幕气泡皮肤：清单在 data/bubbleStyles.js，样式在 app.css，这里只做选择与预览 */
const bubbleGroups = BUBBLE_GROUPS
const activeBubbleLabel = computed(() => bubbleStyleLabel(settings.captionBubble))

function resetSettings() {
  Object.assign(settings, defaults)
  themeModel.value = 'auto'
  resetAccent()
  resetOpen.value = false
  showToast({ message: '已恢复默认设置，主题与主题色回到默认', tone: 'success' })
}

function selectAccent(item) {
  accentModel.value = item.id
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
  if (window.voxnote && window.voxnote.update && window.voxnote.update.onCheckProgress) {
    offUpdateCheckProgress = window.voxnote.update.onCheckProgress((payload) => {
      if (updateChecking.value) updateCheckProgress.value = payload
    })
  }
})

onBeforeUnmount(() => {
  if (offUpdateProgress) offUpdateProgress()
  offUpdateProgress = null
  if (offUpdateCheckProgress) offUpdateCheckProgress()
  offUpdateCheckProgress = null
})

/* ---------- 语音识别模型（Qwen3-ASR 0.6B / 1.7B；应用内一键下载安装，网络不佳时回退手动下载 + 本地目录扫描） ---------- */
const asrStatus = ref({
  captionModelId: '',
  postModelId: 'auto',
  effectiveCaptionId: '',
  effectivePostId: '',
  hardware: null,
  models: []
})
const asrProgress = ref(null)
/* '' | modelId | 'select' */
const asrModelBusy = ref('')
const asrModelError = ref('')
/* 手动下载兜底面板展开的模型 id + 是否正在扫描手动目录 */
const manualOpenModelId = ref('')
const manualScanningId = ref('')
let offAsrProgress = null

const asrModels = computed(() => asrStatus.value.models || [])
/* 会后识别模型策略：auto = 自动（按电脑硬件安排，模型分工锁定置灰）；manual = 手动选择 */
const asrAutoMode = computed(() => asrStatus.value.postModelId === 'auto')
const hasInstalledAsrModel = computed(() => asrModels.value.some((model) => model.installed))
const asrStrategy = ref('auto')
const asrStrategyItems = computed(() => [
  { label: '自动', value: 'auto' },
  { label: '手动选择', value: 'manual', disabled: !hasInstalledAsrModel.value }
])
watch(
  () => asrStatus.value.postModelId,
  (value) => {
    asrStrategy.value = value === 'auto' ? 'auto' : 'manual'
  },
  { immediate: true }
)
const captionModelName = computed(() => {
  const model = asrModels.value.find((item) => item.id === asrStatus.value.effectiveCaptionId)
  if (!model) return '未安装'
  return model.installed ? model.displayName : `${model.displayName}（未安装）`
})
const effectivePostLabel = computed(() => {
  const model = asrModels.value.find((item) => item.id === asrStatus.value.effectivePostId && item.installed)
  return model ? model.displayName : '未安装可用模型'
})
const postPreferenceLabel = computed(() => {
  if (asrStatus.value.postModelId === 'auto') {
    const hw = asrStatus.value.hardware
    if (!hw || hw.pending) return '自动：按电脑硬件选择（优先标准 0.6B）'
    if (hw.preferModelId === 'qwen3-asr-1.7b') {
      const gpu = hw.gpuName ? `（${hw.gpuName}）` : ''
      return `自动：检测到可用 GPU${gpu} · ${hw.memoryGb} GB 内存，优先高精度 1.7B`
    }
    return `自动：${hw.reason}，优先标准 0.6B`
  }
  const model = asrModels.value.find((item) => item.id === asrStatus.value.postModelId)
  return model ? `固定使用 ${model.displayName}` : '自动'
})

const DOWNLOAD_PHASES = ['connecting', 'downloading']
const IMPORT_PHASES = ['preparing', 'extracting', 'importing', 'verifying']

function isDownloadingModel(model) {
  const p = asrProgress.value
  if (model.downloading) return true
  return Boolean(p && p.modelId === model.id && DOWNLOAD_PHASES.includes(p.phase))
}

function isModelBusy(model) {
  const p = asrProgress.value
  if (model.busy || model.importing || model.downloading) return true
  return Boolean(p && p.modelId === model.id && [...DOWNLOAD_PHASES, ...IMPORT_PHASES].includes(p.phase))
}

function isManualOpen(model) {
  return manualOpenModelId.value === model.id
}

function modelPercent(model) {
  const p = asrProgress.value
  if (!p || p.modelId !== model.id) return 0
  if (typeof p.percent === 'number' && Number.isFinite(p.percent)) return Math.max(0, Math.min(100, p.percent))
  if (p.phase === 'verifying' || p.phase === 'extracting' || p.phase === 'done') return 100
  return 0
}

function modelProgressText(model) {
  const p = asrProgress.value
  if (!p || p.modelId !== model.id) {
    if (model.downloading) return '正在准备下载模型…'
    if (model.importing) return '正在准备校验并安装…'
    return ''
  }
  if (p.phase === 'connecting') return p.message || '正在连接下载源…'
  if (p.phase === 'downloading') {
    const parts = []
    if (typeof p.percent === 'number' && Number.isFinite(p.percent)) parts.push(`${p.percent.toFixed(1)}%`)
    if (p.loaded) parts.push(`${formatBytes(p.loaded)}${p.total ? ` / ${formatBytes(p.total)}` : ''}`)
    if (p.speed) parts.push(formatSpeed(p.speed))
    const source = p.sourceLabel ? p.sourceLabel.split('（')[0] : ''
    return `正在下载模型${source ? `（${source}）` : ''}：${parts.join(' · ') || '已开始'}`
  }
  if (p.phase === 'preparing') {
    return p.message || (p.origin === 'download' ? '下载完成，正在校验并安装…' : '正在准备导入…')
  }
  if (p.phase === 'extracting') return '正在从压缩包中提取模型文件…'
  if (p.phase === 'importing') {
    const parts = []
    if (typeof p.percent === 'number') parts.push(`${p.percent.toFixed(1)}%`)
    if (p.loaded) parts.push(`${formatBytes(p.loaded)}${p.total ? ` / ${formatBytes(p.total)}` : ''}`)
    if (p.speed) parts.push(formatSpeed(p.speed))
    return `${p.origin === 'download' ? '正在安装模型' : '正在导入模型文件'}：${parts.join(' · ')}`
  }
  if (p.phase === 'verifying') return '正在校验模型文件（SHA-256）…'
  if (p.phase === 'canceled') return '已取消下载'
  if (p.phase === 'failed') return `${p.origin === 'download' ? '下载' : '导入'}失败：${p.message || ''}`
  if (p.phase === 'done') return p.origin === 'download' ? '模型已下载并安装' : '模型已导入'
  return p.message || ''
}

/* 主流程：应用内自动下载并安装；失败时自动展开手动下载兜底面板 */
async function downloadAsrModel(model) {
  if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.downloadModel) return
  if (asrModelBusy.value || isModelBusy(model)) return
  asrModelError.value = ''
  manualOpenModelId.value = ''
  asrModelBusy.value = model.id
  try {
    const result = await window.voxnote.captions.downloadModel(model.id)
    if (result && result.status) asrStatus.value = result.status
    if (result && result.canceled) {
      showToast({ message: '已取消下载', tone: 'info' })
      return
    }
    if (result && result.ok === false) {
      asrModelError.value = result.error || '自动下载失败，请尝试手动下载'
      manualOpenModelId.value = model.id
      return
    }
    if (result && result.ok) showToast({ message: `${model.displayName} 已下载并校验完成，可以直接使用`, tone: 'success' })
  } catch (e) {
    asrModelError.value = (e && e.message) || '自动下载失败，请尝试手动下载'
    manualOpenModelId.value = model.id
  } finally {
    asrModelBusy.value = ''
  }
}

async function cancelAsrDownload(model) {
  if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.cancelModelDownload) return
  try {
    await window.voxnote.captions.cancelModelDownload(model.id)
  } catch (e) {
    /* 取消失败时等待下载请求自己的结果 */
  }
}

function toggleManualDownload(model) {
  manualOpenModelId.value = manualOpenModelId.value === model.id ? '' : model.id
}

async function openModelFolder() {
  if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.openModelFolder) return
  try {
    const result = await window.voxnote.captions.openModelFolder()
    if (result && result.ok === false && result.error) {
      showToast({ message: `无法打开模型目录：${result.error}`, tone: 'error' })
    }
  } catch (e) {
    showToast({ message: `无法打开模型目录：${(e && e.message) || e}`, tone: 'error' })
  }
}

async function copyModelDir(model) {
  const dir = model.manualDir || asrStatus.value.manualDir || ''
  if (!dir) return
  try {
    if (window.voxnote && window.voxnote.clipboard && window.voxnote.clipboard.write) {
      await window.voxnote.clipboard.write(dir)
    } else {
      await navigator.clipboard.writeText(dir)
    }
    showToast({ message: '本地模型目录路径已复制', tone: 'success' })
  } catch (e) {
    showToast({ message: '复制失败，请手动选择路径复制', tone: 'warning' })
  }
}

/* 手动兜底：扫描本地模型目录（manual/ 与目标模型目录）里的模型文件并导入校验 */
async function scanManualAsrModel(model) {
  if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.scanManualModel) return
  if (asrModelBusy.value || manualScanningId.value) return
  asrModelError.value = ''
  manualScanningId.value = model.id
  asrModelBusy.value = model.id
  try {
    const result = await window.voxnote.captions.scanManualModel(model.id)
    if (result && result.status) asrStatus.value = result.status
    if (result && result.ok === false) {
      asrModelError.value = result.error || '未在本地模型目录中找到可导入的模型文件'
      manualOpenModelId.value = model.id
      return
    }
    if (result && result.ok) {
      manualOpenModelId.value = ''
      showToast({ message: `${model.displayName} 已从本地模型目录导入并校验完成`, tone: 'success' })
    }
  } catch (e) {
    asrModelError.value = (e && e.message) || '扫描导入失败'
    manualOpenModelId.value = model.id
  } finally {
    manualScanningId.value = ''
    asrModelBusy.value = ''
  }
}

async function refreshAsrModel() {
  if (!window.voxnote || !window.voxnote.captions) return
  const status = await window.voxnote.captions.modelStatus().catch(() => null)
  if (status) asrStatus.value = status
}

/* 选择用户自行下载的模型文件（.gguf 单文件，或整包 .zip）导入 */
async function importAsrModel(model) {
  if (!window.voxnote || !window.voxnote.captions || asrModelBusy.value) return
  asrModelError.value = ''
  asrModelBusy.value = model.id
  try {
    const result = await window.voxnote.captions.importModel(model.id)
    if (!result || result.canceled) return
    if (result.status) asrStatus.value = result.status
    if (result.ok === false) asrModelError.value = result.error || '导入失败'
    else if (result.ok) {
      manualOpenModelId.value = ''
      showToast({ message: `${model.displayName} 模型已导入`, tone: 'success' })
    }
  } catch (e) {
    asrModelError.value = (e && e.message) || '导入失败'
  } finally {
    asrModelBusy.value = ''
  }
}

async function removeAsrModel(model) {
  if (!window.voxnote || !window.voxnote.captions || asrModelBusy.value) return
  asrModelBusy.value = model.id
  asrModelError.value = ''
  try {
    const status = await window.voxnote.captions.removeModel(model.id)
    if (status) asrStatus.value = status
    asrProgress.value = null
    showToast({ message: `${model.displayName} 模型已删除`, tone: 'success' })
  } catch (e) {
    showToast({ message: `删除失败：${(e && e.message) || e}`, tone: 'error' })
  } finally {
    asrModelBusy.value = ''
  }
}

async function selectAsrModel(patch, message) {
  if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.selectModel || asrModelBusy.value) return
  asrModelBusy.value = 'select'
  asrModelError.value = ''
  try {
    const status = await window.voxnote.captions.selectModel(patch)
    if (status) asrStatus.value = status
    if (message) showToast({ message, tone: 'success' })
  } catch (e) {
    showToast({ message: (e && e.message) || '切换失败', tone: 'error' })
  } finally {
    asrModelBusy.value = ''
  }
}

function setCaptionModel(model) {
  /* 自动策略下模型分工锁定，需先切换为「手动选择」 */
  if (asrAutoMode.value) return
  return selectAsrModel({ captionModelId: model.id }, `实时字幕模型已切换为 ${model.displayName}`)
}

function setPostModel(model) {
  if (asrAutoMode.value) return
  return selectAsrModel({ postModelId: model.id }, `会后识别模型已设为 ${model.displayName}`)
}

function setPostAuto() {
  return selectAsrModel({ postModelId: 'auto' }, '已切换为自动策略（按电脑硬件调整）')
}

/* 切换策略：改自动直接写 postModelId='auto'；改手动先沿用当前生效的会后模型，再由用户点下方按钮指定分工 */
async function changeAsrStrategy(value) {
  if (asrModelBusy.value) return
  if (value === 'auto') {
    if (!asrAutoMode.value) await setPostAuto()
    asrStrategy.value = asrAutoMode.value ? 'auto' : 'manual'
    return
  }
  if (!asrAutoMode.value) return
  const target =
    asrModels.value.find((model) => model.id === asrStatus.value.effectivePostId && model.installed) ||
    asrModels.value.find((model) => model.installed)
  if (!target) {
    showToast({ message: '请先下载至少一个识别模型，再切换为手动选择', tone: 'warning' })
    asrStrategy.value = 'auto'
    return
  }
  asrStrategy.value = 'manual'
  await selectAsrModel({ postModelId: target.id }, `已切换为手动选择，会后识别使用 ${target.displayName}`)
  asrStrategy.value = asrAutoMode.value ? 'auto' : 'manual'
}

onMounted(() => {
  refreshAsrModel()
  refreshCache()
  if (window.voxnote && window.voxnote.captions && window.voxnote.captions.onModelProgress) {
    offAsrProgress = window.voxnote.captions.onModelProgress((payload) => {
      asrProgress.value = payload
      if (!payload) return
      if (payload.phase === 'done') {
        manualOpenModelId.value = ''
        refreshAsrModel()
      }
      if (payload.phase === 'failed') {
        asrModelError.value = payload.message || '模型操作失败'
        if (payload.modelId) manualOpenModelId.value = payload.modelId
        refreshAsrModel()
      }
      if (payload.phase === 'canceled') refreshAsrModel()
    })
  }
})

onBeforeUnmount(() => {
  if (offAsrProgress) offAsrProgress()
  offAsrProgress = null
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

function openPolicy(name) {
  showToast({ message: `${name}将在正式版本开放`, tone: 'info' })
}
</script>

<template>
  <PageHeader
    v-if="!embedded"
    eyebrow="PREFERENCES · 设置"
    title="设置"
  >
    <template #actions>
      <FpButton variant="ghost" @click="resetOpen = true">恢复默认</FpButton>
    </template>
  </PageHeader>

  <div class="settings-page" :class="{ 'is-embedded': embedded }">
    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div class="card-head-title">
          <span class="section-icon"><Icon name="palette" :size="17" /></span>
          <div>
            <h2>外观</h2>
            <p>选择亮暗模式与主题色，实时应用并自动保存</p>
          </div>
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">
          主题
          <span class="settings-hint">自动模式会跟随系统外观在浅色与深色之间切换</span>
        </div>
        <div class="settings-control">
          <FpSegmented v-model="themeModel" :items="themeItems" size="sm" />
        </div>
      </div>

      <div class="accent-section">
        <div class="accent-head">
          <div class="settings-label">
            主题色
            <span class="settings-hint">用于强调按钮、选中态、头像与背景氛围，亮暗模式各有适配</span>
          </div>
          <span class="accent-current">
            <span class="accent-current-dot" :style="{ background: activeAccent.mode.grad }" />
            {{ activeAccent.label }}
          </span>
        </div>

        <div class="accent-grid" role="radiogroup" aria-label="主题色">
          <button
            v-for="item in accentItems"
            :key="item.id"
            type="button"
            class="accent-option"
            :class="{ active: accentModel === item.id }"
            role="radio"
            :aria-checked="accentModel === item.id"
            :title="`${item.label} · ${item.desc}`"
            @click="selectAccent(item)"
          >
            <span
              class="accent-swatch"
              :style="{ '--sw-a': item.swatch[0], '--sw-b': item.swatch[1] }"
            >
              <Icon v-if="accentModel === item.id" name="check" :size="14" />
            </span>
            <span class="accent-copy">
              <strong>{{ item.label }}</strong>
              <small>{{ item.desc }}</small>
            </span>
          </button>
        </div>

        <div
          class="accent-preview"
          :style="{ '--pv-grad': activeAccent.mode.grad, '--pv-glow': activeAccent.mode.glow }"
        >
          <div class="accent-preview-bar">
            <span class="accent-preview-logo"><Icon name="audio-lines" :size="15" /></span>
            <div class="accent-preview-copy">
              <strong>声笺 · {{ activeAccent.label }}</strong>
              <span>当前主题色已应用到按钮与高亮元素</span>
            </div>
            <span class="accent-preview-btn">开始会议</span>
          </div>
          <div class="accent-preview-tags">
            <span class="accent-preview-soft">实时字幕</span>
            <span class="accent-preview-soft">录制中</span>
            <span class="accent-preview-dot"><i />会话顺畅</span>
          </div>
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

      <div class="bubble-section">
        <div class="bubble-head">
          <div class="settings-label">
            字幕气泡
            <span class="settings-hint">会中实时字幕的气泡样式，选中后立即生效，可随时切换</span>
          </div>
          <span class="bubble-current">{{ activeBubbleLabel }}</span>
        </div>
        <div v-for="group in bubbleGroups" :key="group.id" class="bubble-group">
          <div class="bubble-group-head">
            <span class="bubble-group-title">{{ group.label }}</span>
            <span class="bubble-group-hint">{{ group.hint }}</span>
          </div>
          <div class="bubble-grid" role="radiogroup" :aria-label="`字幕气泡样式 · ${group.label}`">
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              class="bubble-option"
              :class="{ active: settings.captionBubble === item.id }"
              role="radio"
              :aria-checked="settings.captionBubble === item.id"
              :aria-label="`${item.label}：${item.desc}`"
              @click="settings.captionBubble = item.id"
            >
              <span class="bubble-preview" :data-bubble-style="item.id" aria-hidden="true">
                <span class="sub-row">
                  <span class="sub-body">
                    <span class="sub-meta"><strong>林岸</strong></span>
                    <span class="sub-bubble"><span class="sub-bubble-text">先同步一下这周的进度</span></span>
                  </span>
                </span>
                <span class="sub-row self">
                  <span class="sub-body">
                    <span class="sub-bubble"><span class="sub-bubble-text">好的，我来整理</span></span>
                  </span>
                </span>
              </span>
              <span class="bubble-copy">
                <strong>{{ item.label }}</strong>
                <small>{{ item.desc }}</small>
              </span>
              <span v-if="settings.captionBubble === item.id" class="bubble-check">
                <Icon name="check" :size="12" />
              </span>
            </button>
          </div>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-label">提示音</div>
        <div class="settings-control">
          <FpSwitch v-model="settings.sounds" size="sm" />
        </div>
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
      <FpAlert
        v-if="shortcutConflicts.length"
        class="settings-banner"
        type="warning"
        title="快捷键被占用"
      >
        {{ shortcutConflicts.map((item) => item.accelerator).join('、') }}，请关闭冲突应用后重新入会
      </FpAlert>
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
          <FpInput v-model="settings.obsPassword" size="sm" type="password" show-password placeholder="OBS 里设置的密码" />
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
      <FpAlert
        v-if="settings.obsSync && obsTestResult"
        :key="obsTestResult.message"
        class="settings-banner"
        :type="obsTestResult.ok ? 'success' : 'error'"
        :title="obsTestResult.ok ? 'OBS 连接正常' : 'OBS 连接失败'"
      >
        {{ obsTestResult.message }}
      </FpAlert>
      <p v-if="settings.obsSync" class="obs-tip">
        OBS 只负责录画面，音频仍由声笺按人分轨、边录边传。OBS 28 及以上：工具 → WebSocket
        服务器设置 → 启用，端口默认 4455；点录制/暂停/停止会同步到会中录音。
      </p>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>语音识别模型</h2>
      </div>
      <p class="obs-tip">
        模型文件不随安装包分发，点击「下载模型」即可由应用自动下载、校验并安装到本地模型目录：
        <strong>Qwen3-ASR-0.6B</strong> 速度快、占用低，适合实时字幕；<strong>Qwen3-ASR-1.7B</strong> 识别更准确，适合会后识别。
        两个模型可同时保留，按需分工。网络不佳时可切换「手动下载」，把文件放进应用本地模型目录后扫描导入。
      </p>
      <div class="settings-row">
        <div class="settings-label">
          模型分工
          <span class="settings-hint">
            {{
              asrAutoMode
                ? '自动策略下由系统按电脑硬件安排，切换「手动选择」后可在下方指定模型分工'
                : '手动选择：可在下方为每个模型指定实时字幕或会后识别'
            }}
          </span>
        </div>
        <div class="settings-control asr-assignment" :class="{ 'is-auto': asrAutoMode }">
          <FpTag type="success" size="sm">实时字幕 · {{ captionModelName }}</FpTag>
          <FpTag type="success" size="sm">会后识别 · {{ effectivePostLabel }}</FpTag>
        </div>
      </div>
      <div class="asr-model-list">
        <div
          v-for="model in asrModels"
          :key="model.id"
          class="asr-model-card"
          :class="{
            active:
              model.id === asrStatus.effectiveCaptionId || model.id === asrStatus.effectivePostId
          }"
        >
          <div class="asr-model-head">
            <div class="asr-model-title">
              <strong>{{ model.displayName }}</strong>
              <FpTag size="sm">{{ model.badge }}</FpTag>
              <FpTag
                size="sm"
                :type="model.installed ? 'success' : isModelBusy(model) ? 'warning' : undefined"
              >
                {{
                  model.installed
                    ? '已安装'
                    : isDownloadingModel(model)
                      ? `下载中 ${modelPercent(model).toFixed(0)}%`
                      : isModelBusy(model)
                        ? `安装中 ${modelPercent(model).toFixed(0)}%`
                        : '未安装'
                }}
              </FpTag>
            </div>
            <span class="asr-model-size">约 {{ formatBytes(model.sizeBytes) }} · {{ model.fileName }}</span>
          </div>
          <p class="asr-model-desc">{{ model.description }}</p>
          <div class="asr-model-roles">
            <span v-if="model.id === asrStatus.effectiveCaptionId" class="asr-role-tag">
              {{ model.installed ? '实时字幕使用中' : '实时字幕待安装' }}
            </span>
            <span v-if="model.id === asrStatus.postModelId" class="asr-role-tag">会后识别指定使用</span>
            <span
              v-if="asrStatus.postModelId === 'auto' && model.id === asrStatus.effectivePostId"
              class="asr-role-tag"
            >
              会后识别自动选用
            </span>
          </div>
          <div v-if="isModelBusy(model)" class="update-progress">
            <div class="update-progress-track">
              <div class="update-progress-bar" :style="{ width: `${modelPercent(model)}%` }" />
            </div>
            <div class="update-progress-text">{{ modelProgressText(model) }}</div>
          </div>

          <div v-if="!model.installed && isManualOpen(model)" class="asr-manual">
            <FpAlert type="info" title="手动下载兜底">
              网络不稳定时，可先用下方地址在浏览器下载模型，再把下载好的 .gguf 或整包 .zip 放到应用的本地模型目录，点击「扫描并导入」。
              该目录位于应用数据目录下，清理浏览器下载目录不会影响已放入的模型。
            </FpAlert>
            <div class="asr-manual-path">
              <div class="asr-manual-path-copy">
                <span>应用本地模型目录</span>
                <code>{{ model.manualDir || asrStatus.manualDir || '正在读取路径…' }}</code>
              </div>
              <div class="asr-manual-path-actions">
                <FpButton size="sm" variant="glass" @click="openModelFolder">
                  <Icon name="folder" :size="14" />打开目录
                </FpButton>
                <FpButton size="sm" variant="glass" @click="copyModelDir(model)">
                  <Icon name="copy" :size="14" />复制路径
                </FpButton>
              </div>
            </div>
            <AsrModelSources :sources="model.sources || []" />
            <div class="asr-manual-foot">
              <span class="asr-manual-tip">把文件放进上面的目录后扫描导入，或从其他位置选择文件</span>
              <div class="asr-manual-foot-actions">
                <FpButton
                  size="sm"
                  variant="primary"
                  :loading="manualScanningId === model.id"
                  :disabled="isModelBusy(model) || Boolean(manualScanningId)"
                  @click="scanManualAsrModel(model)"
                >
                  <Icon v-if="manualScanningId !== model.id" name="search" :size="14" />扫描并导入
                </FpButton>
                <FpButton
                  size="sm"
                  variant="ghost"
                  :disabled="isModelBusy(model) || Boolean(manualScanningId)"
                  @click="importAsrModel(model)"
                >
                  <Icon name="upload" :size="14" />选择其他位置文件
                </FpButton>
              </div>
            </div>
          </div>

          <div class="asr-model-actions">
            <template v-if="model.installed">
              <FpButton
                size="sm"
                variant="glass"
                :disabled="asrAutoMode || model.id === asrStatus.captionModelId || asrModelBusy === 'select'"
                :title="asrAutoMode ? '自动策略下模型分工已锁定，请先切换为「手动选择」' : ''"
                @click="setCaptionModel(model)"
              >
                {{ model.id === asrStatus.captionModelId ? '当前实时字幕模型' : '用于实时字幕' }}
              </FpButton>
              <FpButton
                size="sm"
                variant="glass"
                :disabled="asrAutoMode || model.id === asrStatus.postModelId || asrModelBusy === 'select'"
                :title="asrAutoMode ? '自动策略下模型分工已锁定，请先切换为「手动选择」' : ''"
                @click="setPostModel(model)"
              >
                {{ model.id === asrStatus.postModelId ? '当前会后识别模型' : '用于会后识别' }}
              </FpButton>
              <FpButton
                size="sm"
                variant="ghost"
                :loading="asrModelBusy === model.id"
                @click="removeAsrModel(model)"
              >
                删除模型
              </FpButton>
            </template>
            <template v-else>
              <FpButton
                size="sm"
                variant="primary"
                :loading="asrModelBusy === model.id || isDownloadingModel(model) || isModelBusy(model)"
                :disabled="asrModelBusy === 'select' || (Boolean(asrModelBusy) && asrModelBusy !== model.id) || Boolean(manualScanningId)"
                @click="downloadAsrModel(model)"
              >
                <Icon
                  v-if="!isDownloadingModel(model) && !isModelBusy(model) && asrModelBusy !== model.id"
                  name="download"
                  :size="14"
                />{{ isDownloadingModel(model) ? `下载中 ${modelPercent(model).toFixed(0)}%` : isModelBusy(model) || asrModelBusy === model.id ? '正在校验并安装…' : '下载模型' }}
              </FpButton>
              <FpButton
                v-if="isDownloadingModel(model)"
                size="sm"
                variant="ghost"
                @click="cancelAsrDownload(model)"
              >
                <Icon name="x" :size="14" />取消下载
              </FpButton>
              <FpButton
                v-else-if="!isModelBusy(model) && asrModelBusy !== model.id"
                size="sm"
                variant="glass"
                :disabled="Boolean(manualScanningId)"
                @click="toggleManualDownload(model)"
              >
                <Icon name="folder" :size="14" />{{ isManualOpen(model) ? '收起手动下载' : '手动下载' }}
              </FpButton>
            </template>
          </div>
        </div>
      </div>
      <FpAlert
        v-if="asrModelError"
        :key="asrModelError"
        class="settings-banner"
        type="error"
        title="模型操作失败"
        closable
        @close="asrModelError = ''"
      >
        {{ asrModelError }}
      </FpAlert>
      <div class="settings-row">
        <div class="settings-label">
          会后识别模型策略
          <span class="settings-hint">
            {{ postPreferenceLabel }}
            <template v-if="!hasInstalledAsrModel">；请先下载至少一个模型后再切换「手动选择」</template>
          </span>
        </div>
        <div class="settings-control">
          <FpSegmented
            :model-value="asrStrategy"
            :items="asrStrategyItems"
            size="sm"
            :disabled="asrModelBusy === 'select'"
            @update:model-value="changeAsrStrategy"
          />
        </div>
      </div>
      <p class="obs-tip">
        实时字幕与会后识别都在主持人电脑本机运行。实时字幕需要低延迟，建议使用 0.6B；会后识别不要求实时，
        自动策略会按电脑硬件调整：检测到可用 GPU 且内存不低于 8 GB 时优先已安装的 1.7B，否则优先 0.6B。
        自动策略下上方模型分工由系统安排、不可点击；切换为「手动选择」后才可以指定模型分工。切换实时字幕模型会中断正在运行的实时字幕，需要重新开启。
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
        <div class="settings-label">
          本地缓存
          <span class="settings-hint">
            {{ cacheText }}。清理网页缓存与历史更新安装包，不会影响账号登录、设置和已下载的语音识别模型。
          </span>
        </div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" :loading="cacheBusy" @click="clearCache">清理</FpButton>
        </div>
      </div>
      <div class="settings-row">
        <div class="settings-label">
          自动检查更新
          <span class="settings-hint">启动后自动检查，之后每 4 小时检查一次；发现新版本弹窗提示，可立即更新、稍后或忽略此版本</span>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.autoUpdate" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <h2>关于</h2>
        <span class="badge neutral mono">v{{ displayVersion }}</span>
      </div>
      <div class="settings-row">
        <div class="settings-label">版本与更新</div>
        <div class="settings-control">
          <FpButton
            size="sm"
            variant="glass"
            :loading="updateChecking"
            :disabled="updateChecking || installing"
            @click="checkUpdate"
          >
            {{ updateChecking ? '检查中…' : '检查更新' }}
          </FpButton>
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
      <div v-if="updateChecking" class="update-progress">
        <div class="update-progress-track is-checking">
          <div class="update-progress-bar"></div>
        </div>
        <div class="update-progress-text">{{ updateCheckStatusText }}</div>
      </div>
      <div v-if="installing && updateProgress" class="update-progress">
        <div class="update-progress-track">
          <div class="update-progress-bar" :style="{ width: `${updatePercent}%` }"></div>
        </div>
        <div class="update-progress-text">{{ updateStatusText }}</div>
      </div>
      <div class="settings-row">
        <div class="settings-label">
          更新说明
          <span class="settings-hint">查看当前版本与历史版本的更新内容（保留最近 5 个版本）</span>
        </div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="changelogOpen = true">查看更新记录</FpButton>
        </div>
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
  <ChangelogDialog v-model:visible="changelogOpen" :current-version="displayVersion" />
</template>

<style scoped>
.settings-page.is-embedded {
  max-width: none;
  gap: 12px;
  padding-bottom: 6px;
}
.card-head-title {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.card-head-title .section-icon {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.card-head-title p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--color-text-tertiary);
}

.settings-banner {
  margin-top: 10px;
}

.accent-section {
  margin-top: 14px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.accent-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.accent-current {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
  border-radius: var(--r-pill);
  font-size: 11px;
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  flex: none;
  transition: color 260ms ease, background-color 260ms ease;
}
.accent-current-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.22);
  transition: background 260ms ease;
}
.accent-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.accent-option {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 10px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--glass-bg-input);
  color: var(--color-text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 220ms var(--motion-spring) var(--ease-snap), border-color 200ms ease,
    background-color 200ms ease, box-shadow 220ms ease;
}
.accent-option:hover {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
  transform: translateY(-1px);
}
.accent-option:active {
  transform: scale(0.98);
}
.accent-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 4px 14px var(--accent-glow, rgba(0, 122, 255, 0.24));
}
.accent-option:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.accent-swatch {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  color: #fff;
  background: linear-gradient(140deg, var(--sw-a), var(--sw-b));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 2px 6px rgba(0, 0, 0, 0.12);
  transition: transform 220ms var(--motion-spring) var(--ease-snap);
}
.accent-option.active .accent-swatch {
  transform: scale(1.06);
}
.accent-swatch .ico {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.28));
  animation: accent-check-pop 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes accent-check-pop {
  from { transform: scale(0.4); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.accent-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.accent-copy strong {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
}
.accent-option.active .accent-copy strong {
  color: var(--color-accent);
}
.accent-copy small {
  font-size: 10.5px;
  line-height: 1.35;
  color: var(--color-text-tertiary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.accent-preview {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid var(--color-border);
  background:
    linear-gradient(135deg, var(--color-accent-soft), transparent 62%),
    var(--glass-bg-input);
  transition: background 300ms ease, border-color 300ms ease;
}
.accent-preview-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}
.accent-preview-logo {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--color-on-accent, #fff);
  background: var(--pv-grad);
  box-shadow: 0 6px 16px var(--pv-glow);
  transition: background 300ms ease, box-shadow 300ms ease;
}
.accent-preview-copy {
  min-width: 0;
  flex: 1;
}
.accent-preview-copy strong {
  display: block;
  font-size: 12.5px;
  font-weight: 650;
}
.accent-preview-copy span {
  display: block;
  margin-top: 1px;
  font-size: 10.5px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.accent-preview-btn {
  flex: none;
  padding: 6px 12px;
  border-radius: var(--r-pill);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-on-accent, #fff);
  background: var(--pv-grad);
  box-shadow: 0 4px 12px var(--pv-glow);
  transition: background 300ms ease, box-shadow 300ms ease;
}
.accent-preview-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--color-border);
}
.accent-preview-soft {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: var(--r-pill);
  font-size: 11px;
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
}
.accent-preview-dot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--color-text-secondary);
}
.accent-preview-dot i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-accent-soft);
  animation: accent-dot-pulse 2s ease-in-out infinite;
}
@keyframes accent-dot-pulse {
  0%, 100% { box-shadow: 0 0 0 2px var(--color-accent-soft); }
  50% { box-shadow: 0 0 0 5px transparent; }
}

.settings-page.is-embedded .accent-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.settings-page.is-embedded .accent-copy small {
  display: none;
}
.settings-page.is-embedded .accent-preview {
  display: none;
}

@media (max-width: 720px) {
  .accent-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .accent-copy small {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .accent-option,
  .accent-swatch,
  .accent-preview-dot i,
  .accent-swatch .ico {
    animation: none;
    transition: none;
  }
}

/* ---------- 字幕气泡皮肤选择 ----------
 * 预览直接复用会中的 .sub-row / .sub-bubble 结构，套上 [data-bubble-style] 即可
 * 显示真实皮肤效果，不需要为每套皮肤单独写预览样式 */
.bubble-section {
  margin-top: 14px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.bubble-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.bubble-current {
  flex: none;
  padding: 3px 9px;
  border-radius: var(--r-pill);
  font-size: 11px;
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  transition: color 260ms ease, background-color 260ms ease;
}
.bubble-group { margin-top: 14px; }
.bubble-group:first-of-type { margin-top: 0; }
.bubble-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 9px;
}
.bubble-group-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-text-secondary);
}
.bubble-group-hint {
  font-size: 10.5px;
  color: var(--color-text-tertiary);
}
.bubble-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.bubble-option {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px 10px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--glass-bg-input);
  color: var(--color-text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 220ms var(--motion-spring) var(--ease-snap), border-color 200ms ease,
    background-color 200ms ease, box-shadow 220ms ease;
}
.bubble-option:hover {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
  transform: translateY(-1px);
}
.bubble-option:active {
  transform: scale(0.98);
}
.bubble-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 4px 14px var(--accent-glow, rgba(0, 122, 255, 0.24));
}
.bubble-option:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.bubble-preview {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
  min-height: 82px;
  padding: 9px 12px;
  border-radius: 11px;
  background: var(--surface-3);
  font-size: 11px;
  overflow: hidden;
}
/* 预览是静态示意：不做入场动画，也不让草稿虚线等会中状态混进来 */
.bubble-preview .sub-row {
  animation: none;
  gap: 6px;
}
.bubble-preview .sub-meta {
  margin-bottom: 3px;
  padding: 0;
}
.bubble-preview .sub-meta strong {
  font-size: 10px;
  font-weight: 600;
  color: var(--color-text-tertiary);
}
.bubble-preview .sub-bubble {
  padding: 6px 9px;
}
.bubble-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.bubble-copy strong {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
}
.bubble-option.active .bubble-copy strong {
  color: var(--color-accent);
}
.bubble-copy small {
  font-size: 10.5px;
  line-height: 1.35;
  color: var(--color-text-tertiary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.bubble-check {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--color-on-accent, #fff);
  background: var(--color-accent);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
  animation: accent-check-pop 240ms var(--motion-spring) var(--ease-snap) both;
}
.settings-page.is-embedded .bubble-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

@media (max-width: 720px) {
  .bubble-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bubble-copy small {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bubble-option,
  .bubble-check {
    animation: none;
    transition: none;
  }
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
  background: var(--accent-grad, linear-gradient(90deg, #0a84ff, #5ac8fa));
  transition: width 0.2s ease;
}
.update-progress-track.is-checking .update-progress-bar {
  width: 36%;
  transition: none;
  animation: update-check-slide 1.15s ease-in-out infinite;
}
@keyframes update-check-slide {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(300%); }
}
.update-progress-text {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--fp-text-2, #666);
  word-break: break-word;
}
.asr-assignment {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}
.asr-assignment.is-auto {
  opacity: 0.5;
  filter: grayscale(0.45);
  pointer-events: none;
}
.asr-model-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}
.asr-model-card {
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--surface-3, rgba(127, 127, 127, 0.06));
}
.asr-model-card.active {
  border-color: var(--color-accent-soft, rgba(10, 132, 255, 0.35));
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.06));
}
.asr-model-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.asr-model-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.asr-model-title strong {
  font-size: 13.5px;
  font-weight: 600;
}
.asr-model-size {
  font-family: var(--font-mono, monospace);
  font-size: 10.5px;
  color: var(--color-text-tertiary, #888);
  line-height: 1.5;
  word-break: break-all;
}
.asr-model-desc {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--color-text-secondary, #666);
}
.asr-model-roles {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.asr-role-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: 11px;
  line-height: 1.5;
}
.asr-manual {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--glass-bg-input);
  animation: asr-manual-in 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes asr-manual-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
.asr-manual :deep(.fp-alert) {
  margin: 0;
}
.asr-manual-path {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px dashed var(--color-border-strong);
  background: var(--surface-3, rgba(127, 127, 127, 0.06));
}
.asr-manual-path-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.asr-manual-path-copy span {
  font-size: 11px;
  color: var(--color-text-tertiary, #888);
}
.asr-manual-path-copy code {
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--color-text-secondary, #666);
  word-break: break-all;
}
.asr-manual-path-actions,
.asr-manual-foot-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.asr-manual-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
.asr-manual-tip {
  flex: 1;
  min-width: 180px;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--color-text-tertiary, #888);
}
.asr-model-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
</style>
