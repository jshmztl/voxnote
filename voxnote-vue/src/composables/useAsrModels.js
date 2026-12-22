import { ref, computed, nextTick } from 'vue'
import { showToast } from 'fluidpill'
import { copyText } from '../utils/clipboard'

/* 实时字幕模型（Qwen3-ASR 0.6B / 1.7B）的选择 / 下载 / 取消 / 手动导入 / 事件监听 / 弹窗状态；
 * 同时负责结束会议确认弹窗里的会后识别模型选择。共享上下文 ctx 由 useRoomSession 提供 */
export function useAsrModels(ctx) {
  /* 语音识别模型（Qwen3-ASR 0.6B / 1.7B）：首次开启实时字幕时引导一键下载，网络不佳可展开手动下载兜底 */
  const captionModelOpen = ref(false)
  const captionModel = ref({ captionModelId: '', effectiveCaptionId: '', models: [] })
  const captionModelProgress = ref(null)
  const captionModelError = ref('')
  const captionModelBusy = ref(false)
  const captionManualOpen = ref(false)
  /* 引导弹窗里用户临时选择的会议中模型（可在 0.6B / 1.7B 间切换，下载或启用后写回偏好） */
  const captionPickId = ref('')
  /* 首次参会模型引导弹窗 */
  const asrSetupOpen = ref(false)
  const asrSetupContext = ref('meeting')
  /* 结束会议确认弹窗：主持人可在结束前自行选择会后识别模型 */
  const endPostStatus = ref(null)
  const endPostChoice = ref('auto')
  const endPostLoading = ref(false)
  let captionModelOff = null

  /* 当前实时字幕所用的模型（未安装时也返回该模型对象，用于展示大小与下载地址） */
  const captionTarget = computed(() => {
    const status = captionModel.value || {}
    const list = status.models || []
    const id = status.effectiveCaptionId || status.captionModelId
    return (
      list.find((item) => item.id === id) ||
      list[0] || { id: '', displayName: 'Qwen3-ASR-0.6B', installed: false, sizeBytes: 850423456, fileName: 'Qwen3-ASR-0.6B-Q8_0.gguf', sources: [] }
    )
  })
  const captionModels = computed(() =>
    captionModel.value && Array.isArray(captionModel.value.models) ? captionModel.value.models : []
  )
  const captionPickModel = computed(
    () => captionModels.value.find((item) => item.id === captionPickId.value) || captionTarget.value
  )

  const endPostModels = computed(() =>
    endPostStatus.value && Array.isArray(endPostStatus.value.models) ? endPostStatus.value.models : []
  )
  const endPostHasInstalled = computed(() => endPostModels.value.some((item) => item.installed))

  function formatModelSize(bytes) {
    const n = Number(bytes) || 0
    if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
    if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(0)} MB`
    return `${Math.round(n / 1024)} KB`
  }

  function formatModelSpeed(bytesPerSec) {
    const n = Number(bytesPerSec) || 0
    if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB/s`
    return `${Math.max(1, Math.round(n / 1024))} KB/s`
  }

  function isCurrentCaptionProgress(p) {
    const id = captionPickModel.value.id || captionTarget.value.id
    return Boolean(p && (!p.modelId || !id || p.modelId === id))
  }

  const captionModelDownloading = computed(() => {
    const p = captionModelProgress.value
    if (isCurrentCaptionProgress(p) && ['connecting', 'downloading'].includes(p.phase)) return true
    return Boolean(captionPickModel.value.downloading)
  })

  const captionModelImporting = computed(() => {
    const p = captionModelProgress.value
    if (isCurrentCaptionProgress(p) && ['connecting', 'downloading', 'preparing', 'extracting', 'importing', 'verifying'].includes(p.phase)) {
      return true
    }
    return Boolean(captionPickModel.value.importing || captionPickModel.value.downloading)
  })

  const captionModelPercent = computed(() => {
    const p = captionModelProgress.value
    if (!p || !isCurrentCaptionProgress(p)) return 0
    if (typeof p.percent === 'number' && Number.isFinite(p.percent)) return Math.max(0, Math.min(100, p.percent))
    if (p.phase === 'verifying' || p.phase === 'extracting' || p.phase === 'done') return 100
    return 0
  })

  const captionModelStatusText = computed(() => {
    const p = captionModelProgress.value
    if (!p || !isCurrentCaptionProgress(p)) return ''
    if (p.phase === 'connecting') return p.message || '正在连接下载源…'
    if (p.phase === 'downloading') {
      const parts = []
      if (typeof p.percent === 'number' && Number.isFinite(p.percent)) parts.push(`${p.percent.toFixed(1)}%`)
      if (p.loaded) parts.push(`${formatModelSize(p.loaded)}${p.total ? ` / ${formatModelSize(p.total)}` : ''}`)
      if (p.speed) parts.push(formatModelSpeed(p.speed))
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
      if (p.loaded) parts.push(`${formatModelSize(p.loaded)}${p.total ? ` / ${formatModelSize(p.total)}` : ''}`)
      if (p.speed) parts.push(formatModelSpeed(p.speed))
      return `${p.origin === 'download' ? '正在安装模型' : '正在导入模型文件'}：${parts.join(' · ')}`
    }
    if (p.phase === 'verifying') return '正在校验模型文件（SHA-256）…'
    if (p.phase === 'canceled') return '已取消下载'
    if (p.phase === 'done') return p.origin === 'download' ? '模型已下载并安装' : '模型已导入'
    return p.message || ''
  })

  async function refreshCaptionModel() {
    if (!window.voxnote || !window.voxnote.captions) return
    const status = await window.voxnote.captions.modelStatus().catch(() => null)
    if (status) captionModel.value = status
  }

  /* 打开实时字幕模型引导弹窗，默认选中当前实时字幕模型（可在弹窗内切换 0.6B / 1.7B） */
  function openCaptionModelDialog() {
    captionModelError.value = ''
    captionModelProgress.value = null
    captionManualOpen.value = false
    const list = captionModels.value
    const preferred = captionModel.value.captionModelId || captionTarget.value.id
    captionPickId.value = list.some((item) => item.id === preferred)
      ? preferred
      : captionTarget.value.id || (list[0] && list[0].id) || ''
    captionModelOpen.value = true
  }

  function handleCaptionModalBeforeClose(next) {
    if (captionModelImporting.value || captionModelBusy.value) {
      showToast({ message: '模型正在下载，请先点击「取消下载」', tone: 'info' })
      return
    }
    next()
  }

  function chooseCaptionModel(id) {
    if (captionModelBusy.value || captionModelImporting.value) return
    if (captionPickId.value === id) return
    captionPickId.value = id
    captionModelError.value = ''
    captionModelProgress.value = null
    captionManualOpen.value = false
  }

  /* 模型下载 / 手动导入完成后：写回实时字幕模型偏好（用户可能在弹窗里改选了 1.7B），然后自动开启字幕 */
  let captionFinishPromise = null
  function finishCaptionModelSetup(modelId) {
    const id = modelId || captionPickModel.value.id || captionTarget.value.id
    if (captionFinishPromise) return captionFinishPromise
    if (!captionModelOpen.value) return refreshCaptionModel()
    captionFinishPromise = (async () => {
      if (!window.voxnote || !window.voxnote.captions) return
      let status = await window.voxnote.captions.modelStatus().catch(() => null)
      if (status) captionModel.value = status
      const installed = Boolean(
        status &&
          Array.isArray(status.models) &&
          status.models.some((item) => item.id === id && item.installed)
      )
      if (installed && window.voxnote.captions.selectModel) {
        const switched = await window.voxnote.captions
          .selectModel({ captionModelId: id })
          .catch(() => null)
        if (switched) {
          status = switched
          captionModel.value = switched
        }
      }
      const model = status && Array.isArray(status.models)
        ? status.models.find((item) => item.id === id)
        : null
      if (captionModelOpen.value) {
        showToast({
          message: `${model ? model.displayName : '语音识别模型'}已就绪，实时字幕已开启`,
          tone: 'success'
        })
      }
      if (captionModelOpen.value && ctx.meeting.value && ctx.isHost.value) {
        captionModelOpen.value = false
        ctx.captions.value = true
        ctx.startCaptionFeed()
      }
    })().finally(() => {
      captionFinishPromise = null
    })
    return captionFinishPromise
  }

  function bindCaptionModelEvents() {
    if (captionModelOff || !window.voxnote || !window.voxnote.captions) return
    captionModelOff = window.voxnote.captions.onModelProgress((payload) => {
      if (!payload) return
      if (!isCurrentCaptionProgress(payload)) return
      captionModelProgress.value = payload
      if (payload.phase === 'failed') {
        captionModelError.value = payload.message || '下载失败'
        captionManualOpen.value = true
        refreshCaptionModel()
      }
      if (payload.phase === 'canceled') refreshCaptionModel()
      if (payload.phase === 'done') {
        captionModelError.value = ''
        captionManualOpen.value = false
        finishCaptionModelSetup(payload.modelId)
      }
    })
  }

  function stopCaptionModelEvents() {
    if (captionModelOff) {
      captionModelOff()
      captionModelOff = null
    }
  }

  function dismissCaptionModelError() {
    captionModelError.value = ''
    if (captionModelProgress.value && captionModelProgress.value.phase === 'failed') {
      captionModelProgress.value = null
    }
  }

  /* 主流程：下载所选模型（或直接启用已安装的模型）→ 写回偏好 → 自动开启字幕；失败时展开手动下载兜底 */
  async function downloadCaptionModel() {
    if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.downloadModel) return
    if (captionModelBusy.value || captionModelImporting.value) return
    const target = captionPickModel.value
    if (!target || !target.id) return
    captionModelError.value = ''
    captionManualOpen.value = false
    captionModelBusy.value = true
    bindCaptionModelEvents()
    try {
      if (target.installed) {
        /* 用户选择了已经安装的另一档模型：直接切换并开启，无需重新下载 */
        captionModelProgress.value = null
        await finishCaptionModelSetup(target.id)
        return
      }
      const result = await window.voxnote.captions.downloadModel(target.id)
      if (result && result.status) captionModel.value = result.status
      if (result && result.canceled) {
        showToast({ message: '已取消下载', tone: 'info' })
        return
      }
      if (result && result.ok === false) {
        captionModelError.value = result.error || '自动下载失败，请尝试手动下载'
        captionManualOpen.value = true
        return
      }
      if (result && result.ok) await finishCaptionModelSetup(target.id)
    } catch (e) {
      captionModelError.value = (e && e.message) || '自动下载失败，请尝试手动下载'
      captionManualOpen.value = true
    } finally {
      captionModelBusy.value = false
    }
  }

  async function cancelCaptionDownload() {
    if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.cancelModelDownload) return
    try {
      await window.voxnote.captions.cancelModelDownload(captionPickModel.value.id)
    } catch (e) {
      /* 取消失败时等待下载请求自身返回 */
    }
  }

  async function openCaptionModelFolder() {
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

  async function copyCaptionModelDir() {
    const dir =
      captionPickModel.value.manualDir || (captionModel.value && captionModel.value.manualDir) || ''
    if (!dir) return
    const ok = await copyText(dir)
    showToast({ message: ok ? '本地模型目录路径已复制' : '复制失败，请手动复制路径', tone: ok ? 'success' : 'warning' })
  }

  /* 手动兜底：扫描应用本地模型目录（manual/ 与目标模型目录）中放好的文件并导入校验 */
  async function scanCaptionManual() {
    if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.scanManualModel) return
    if (captionModelBusy.value || captionModelImporting.value) return
    const target = captionPickModel.value
    if (!target || !target.id) return
    captionModelError.value = ''
    captionModelBusy.value = true
    bindCaptionModelEvents()
    try {
      const result = await window.voxnote.captions.scanManualModel(target.id)
      if (result && result.status) captionModel.value = result.status
      if (result && result.ok === false) {
        captionModelError.value = result.error || '本地模型目录中没有找到可导入的模型文件'
        captionManualOpen.value = true
        return
      }
      if (result && result.ok) await finishCaptionModelSetup(target.id)
    } catch (e) {
      captionModelError.value = (e && e.message) || '扫描导入失败'
      captionManualOpen.value = true
    } finally {
      captionModelBusy.value = false
    }
  }

  /* 选择其他位置的已下载模型文件（.gguf 单文件，或整包 .zip）导入；导入完成自动写回偏好并开启字幕 */
  async function importCaptionModel() {
    if (!window.voxnote || !window.voxnote.captions || captionModelBusy.value) return
    const target = captionPickModel.value
    if (!target || !target.id) return
    captionModelError.value = ''
    captionModelBusy.value = true
    bindCaptionModelEvents()
    try {
      const result = await window.voxnote.captions.importModel(target.id)
      if (!result || result.canceled) return
      if (result.status) captionModel.value = result.status
      if (result.ok === false) captionModelError.value = result.error || '导入失败'
      else if (result.ok) await finishCaptionModelSetup(target.id)
    } catch (e) {
      captionModelError.value = (e && e.message) || '导入失败'
    } finally {
      captionModelBusy.value = false
    }
  }

  /* 首次参会模型引导弹窗完成 / 关闭：完成且此前想开启字幕时，自动加载模型并开启实时字幕 */
  function handleAsrSetupDone(payload) {
    if (payload && payload.status) captionModel.value = payload.status
    else refreshCaptionModel()
    if (ctx.isHost.value && ctx.pendingCaptionAfterSetup && ctx.meeting.value) {
      ctx.pendingCaptionAfterSetup = false
      ctx.captions.value = true
      nextTick(() => ctx.startCaptionFeed())
    } else {
      ctx.pendingCaptionAfterSetup = false
      if (ctx.isHost.value) showToast({ message: '语音识别模型已启用，可随时用字幕开关开启', tone: 'success' })
    }
    if (ctx.isHost.value) ctx.publishCaptionsState()
  }

  function handleAsrSetupDismiss() {
    if (ctx.pendingCaptionAfterSetup) {
      ctx.pendingCaptionAfterSetup = false
      ctx.captions.value = false
      if (ctx.isHost.value) ctx.publishCaptionsState()
    }
  }

  async function loadEndPostModels() {
    if (!window.voxnote || !window.voxnote.captions || !window.voxnote.captions.modelStatus) return
    endPostLoading.value = true
    try {
      const status = await window.voxnote.captions.modelStatus()
      if (status) {
        endPostStatus.value = status
        endPostChoice.value = status.postModelId || 'auto'
        captionModel.value = status
      }
    } catch (e) {
      /* 读取失败时保留原有偏好，不阻塞结束会议 */
    } finally {
      endPostLoading.value = false
    }
  }

  async function applyEndPostChoice() {
    if (!ctx.isHost.value || !window.voxnote || !window.voxnote.captions || !window.voxnote.captions.selectModel) return
    const current = endPostStatus.value
    const choice = endPostChoice.value || 'auto'
    if (!current || current.postModelId === choice) return
    if (choice !== 'auto') {
      const model = (current.models || []).find((item) => item.id === choice)
      if (!model || !model.installed) return
    }
    try {
      const status = await window.voxnote.captions.selectModel({ postModelId: choice })
      if (status) {
        endPostStatus.value = status
        captionModel.value = status
      }
    } catch (e) {
      showToast({ message: `会后识别模型切换失败：${(e && e.message) || e}`, tone: 'warning' })
    }
  }

  Object.assign(ctx, {
    captionModelOpen,
    captionModel,
    captionModelProgress,
    captionModelError,
    captionModelBusy,
    captionManualOpen,
    captionPickId,
    asrSetupOpen,
    asrSetupContext,
    endPostStatus,
    endPostChoice,
    endPostLoading,
    captionTarget,
    captionModels,
    captionPickModel,
    endPostModels,
    endPostHasInstalled,
    captionModelDownloading,
    captionModelImporting,
    captionModelPercent,
    captionModelStatusText,
    formatModelSize,
    refreshCaptionModel,
    openCaptionModelDialog,
    handleCaptionModalBeforeClose,
    chooseCaptionModel,
    finishCaptionModelSetup,
    bindCaptionModelEvents,
    stopCaptionModelEvents,
    dismissCaptionModelError,
    downloadCaptionModel,
    cancelCaptionDownload,
    openCaptionModelFolder,
    copyCaptionModelDir,
    scanCaptionManual,
    importCaptionModel,
    handleAsrSetupDone,
    handleAsrSetupDismiss,
    loadEndPostModels,
    applyEndPostChoice
  })
}
