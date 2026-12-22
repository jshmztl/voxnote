import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { showToast } from 'fluidpill'
import { formatBytes, formatSpeed } from '../utils/format'

/* ---------- 语音识别模型（Qwen3-ASR 0.6B / 1.7B；应用内一键下载安装，网络不佳时回退手动下载 + 本地目录扫描） ---------- */
export function useSettingsAsr() {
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

  function clearAsrModelError() {
    asrModelError.value = ''
  }

  onMounted(() => {
    refreshAsrModel()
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

  return {
    asrStatus,
    asrModels,
    asrAutoMode,
    hasInstalledAsrModel,
    asrStrategy,
    asrStrategyItems,
    captionModelName,
    effectivePostLabel,
    postPreferenceLabel,
    asrModelBusy,
    asrModelError,
    manualScanningId,
    formatBytes,
    isDownloadingModel,
    isModelBusy,
    isManualOpen,
    modelPercent,
    modelProgressText,
    downloadAsrModel,
    cancelAsrDownload,
    toggleManualDownload,
    openModelFolder,
    copyModelDir,
    scanManualAsrModel,
    importAsrModel,
    removeAsrModel,
    setCaptionModel,
    setPostModel,
    changeAsrStrategy,
    clearAsrModelError
  }
}
