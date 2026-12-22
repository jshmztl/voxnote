<script setup>
/* 语音识别模型引导弹窗：首次打开软件 / 首次参加会议时弹出。
 * 用户可分别选择「会议中 · 实时字幕」和「会议后 · 会后识别」使用的模型，应用内自动下载并校验安装，
 * 网络失败时自动展开手动下载兜底（把文件放进应用本地模型目录后扫描导入）。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { showToast } from 'fluidpill'
import AsrModelSources from './AsrModelSources.vue'
import { copyText } from '../utils/clipboard'

const props = defineProps({
  visible: { type: Boolean, default: false },
  /* startup = 首次打开软件；meeting = 主持人首次参会；member = 参会者首次参会 */
  context: { type: String, default: 'startup' },
  presetCaptionId: { type: String, default: '' },
  presetPostId: { type: String, default: '' }
})
const emit = defineEmits(['update:visible', 'done', 'dismiss'])

const DOWNLOAD_PHASES = ['connecting', 'downloading']
const INSTALL_PHASES = ['preparing', 'extracting', 'importing', 'verifying']

const status = ref(null)
const loadingStatus = ref(false)
const captionChoice = ref('')
const postChoice = ref('auto')
const phase = ref('idle')
const progress = ref(null)
const error = ref('')
const manualOpen = ref(false)
const manualModelId = ref('')
const activeModelId = ref('')

let progressOff = null

const models = computed(() => (status.value && Array.isArray(status.value.models) ? status.value.models : []))

function modelById(id) {
  return models.value.find((item) => item.id === id) || null
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return ''
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${Math.round(n / 1024 / 1024)} MB`
}

function isRecommendedCaption(model) {
  return Boolean(model && model.id === 'qwen3-asr-0.6b')
}

function captionDesc(model) {
  if (!model) return ''
  const text = String(model.id || '')
  if (text.includes('1.7')) return '识别更准确，占用内存 / 显存更高，加载与解码稍慢'
  if (text.includes('0.6')) return '响应更快、占用更低，推荐用于会议中实时字幕'
  return model.description || ''
}

const headerTitle = computed(() => {
  if (props.context === 'member') return '下载语音识别模型（可选）'
  if (props.context === 'meeting') return '开会前准备好本地语音识别模型'
  return '首次使用：下载并选择语音识别模型'
})

const introText = computed(() => {
  if (props.context === 'member') {
    return '本场会议的实时字幕由主持人电脑识别，你无需安装即可观看。下载模型后，之后由你主持会议或开启实时字幕 / 会后识别时可以直接使用；模型只保存在本机，不上传云端。'
  }
  if (props.context === 'meeting') {
    return '实时字幕和会后识别都在主持人电脑本机完成，语音不上传云端。请选择会议中与会议后使用的模型，应用会自动下载、校验并安装到本地模型目录，完成后即可直接开启。'
  }
  return '实时字幕和会后识别都在本机运行，语音不上传云端。请选择会议中与会议后要用的识别模型，点击下载后应用会自动下载、校验并安装到本地模型目录；之后可在设置中随时更换。'
})

const effectivePostNow = computed(() => modelById(status.value && status.value.effectivePostId))
const autoPostDesc = computed(() => {
  const base = '按电脑硬件自动选择：可用 GPU 且内存充足时优先 1.7B，否则 0.6B'
  return effectivePostNow.value ? `${base}（当前：${effectivePostNow.value.displayName}）` : base
})

const missingModels = computed(() => {
  const ids = []
  const caption = modelById(captionChoice.value)
  if (caption && !caption.installed) ids.push(caption.id)
  if (postChoice.value !== 'auto') {
    const post = modelById(postChoice.value)
    if (post && !post.installed && !ids.includes(post.id)) ids.push(post.id)
  }
  return ids.map((id) => modelById(id)).filter(Boolean)
})

const missingSummary = computed(() => {
  if (!missingModels.value.length) return ''
  const names = missingModels.value.map((m) => `${m.displayName}（约 ${formatBytes(m.sizeBytes)}）`).join('、')
  return `将下载并安装：${names}`
})

const totalDownloadBytes = computed(() =>
  missingModels.value.reduce((sum, item) => sum + (Number(item.sizeBytes) || 0), 0)
)

const busy = computed(() => phase.value === 'running' || phase.value === 'applying')

const isCurrentProgress = computed(() => {
  const p = progress.value
  if (!p) return false
  if (!p.modelId) return true
  return p.modelId === activeModelId.value || p.modelId === manualModelId.value
})

const downloading = computed(() => {
  const p = progress.value
  return phase.value === 'running' && isCurrentProgress.value && Boolean(p && DOWNLOAD_PHASES.includes(p.phase))
})

const progressPercent = computed(() => {
  const p = progress.value
  if (!p || !isCurrentProgress.value) return 0
  if (typeof p.percent === 'number' && Number.isFinite(p.percent)) return Math.max(0, Math.min(100, p.percent))
  if (p.phase === 'verifying' || p.phase === 'extracting' || p.phase === 'done') return 100
  return 0
})

const progressText = computed(() => {
  const p = progress.value
  if (!p || !isCurrentProgress.value) return ''
  if (p.phase === 'connecting') return p.message || '正在连接下载源…'
  if (p.phase === 'downloading') {
    const parts = []
    if (typeof p.percent === 'number' && Number.isFinite(p.percent)) parts.push(`${p.percent.toFixed(1)}%`)
    if (p.loaded) parts.push(`${formatBytes(p.loaded)}${p.total ? ` / ${formatBytes(p.total)}` : ''}`)
    if (p.speed) parts.push(`${formatBytes(p.speed)}/s`)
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
    if (p.speed) parts.push(`${formatBytes(p.speed)}/s`)
    return `${p.origin === 'download' ? '正在安装模型' : '正在导入模型文件'}：${parts.join(' · ')}`
  }
  if (p.phase === 'verifying') return '正在校验模型文件（SHA-256）…'
  if (p.phase === 'canceled') return '已取消下载'
  if (p.phase === 'done') return p.origin === 'download' ? '模型已下载并安装' : '模型已导入'
  return p.message || ''
})

const primaryLabel = computed(() => {
  if (phase.value === 'applying') return '正在启用…'
  if (phase.value === 'running') {
    return downloading.value ? '正在下载模型…' : '正在校验并安装…'
  }
  if (missingModels.value.length) {
    return `下载并启用（${formatBytes(totalDownloadBytes.value)}）`
  }
  return '启用所选模型'
})

const activeModel = computed(
  () => modelById(activeModelId.value) || modelById(manualModelId.value) || null
)
const manualModel = computed(
  () => modelById(manualModelId.value) || activeModel.value || modelById(captionChoice.value) || null
)
const manualPath = computed(
  () => (manualModel.value && manualModel.value.manualDir) || (status.value && status.value.manualDir) || ''
)

const modalVisible = computed({
  get: () => props.visible,
  set: (value) => {
    if (value) {
      emit('update:visible', true)
      return
    }
    requestClose()
  }
})

function handleBeforeClose(next) {
  if (busy.value) {
    showToast({ message: '模型正在下载，请先取消下载', tone: 'info' })
    return
  }
  next()
}

function requestClose() {
  if (busy.value) {
    showToast({ message: '模型正在下载，请先取消下载', tone: 'info' })
    return
  }
  emit('update:visible', false)
  emit('dismiss')
}

function trackedProgress(payload) {
  if (!payload || !payload.modelId) return false
  if (activeModelId.value && payload.modelId === activeModelId.value) return true
  if (manualModelId.value && payload.modelId === manualModelId.value) return true
  return false
}

function bindProgress() {
  if (progressOff) return
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.onModelProgress) return
  progressOff = bridge.onModelProgress((payload) => {
    if (!trackedProgress(payload)) return
    progress.value = payload
    if (payload.phase === 'failed') {
      error.value = payload.message || '模型下载失败'
      manualModelId.value = payload.modelId || activeModelId.value || manualModelId.value
      manualOpen.value = Boolean(manualModelId.value)
    }
  })
}

function unbindProgress() {
  if (progressOff) progressOff()
  progressOff = null
}

async function refreshStatus() {
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.modelStatus) return null
  loadingStatus.value = true
  try {
    const next = await bridge.modelStatus()
    if (next) status.value = next
    return next
  } catch (e) {
    return null
  } finally {
    loadingStatus.value = false
  }
}

function resetSetupState() {
  error.value = ''
  progress.value = null
  manualOpen.value = false
  manualModelId.value = ''
  activeModelId.value = ''
  phase.value = 'idle'
}

watch(
  () => props.visible,
  async (open) => {
    if (!open) {
      unbindProgress()
      return
    }
    bindProgress()
    resetSetupState()
    const next = await refreshStatus()
    if (!next) {
      error.value = '无法读取本机模型状态，请稍后重试'
      return
    }
    const list = next.models || []
    const captionDefault = props.presetCaptionId || next.captionModelId || (list[0] && list[0].id) || ''
    captionChoice.value = list.some((item) => item.id === captionDefault)
      ? captionDefault
      : (list[0] && list[0].id) || ''
    const postDefault = props.presetPostId || next.postModelId || 'auto'
    postChoice.value =
      postDefault === 'auto' || list.some((item) => item.id === postDefault) ? postDefault : 'auto'
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  unbindProgress()
})

async function applySelection() {
  const bridge = window.voxnote && window.voxnote.captions
  const selection = { captionModelId: captionChoice.value }
  if (postChoice.value !== undefined) selection.postModelId = postChoice.value
  let next = null
  if (bridge && bridge.selectModel) next = await bridge.selectModel(selection)
  if (!next && bridge && bridge.modelStatus) next = await bridge.modelStatus().catch(() => null)
  if (next) status.value = next
  const captionName = (modelById(captionChoice.value) || {}).displayName || ''
  const postName =
    postChoice.value === 'auto'
      ? '自动选择'
      : (modelById(postChoice.value) || {}).displayName || postChoice.value
  /* 会议中引导由会议页在开启字幕后给出反馈，避免同时弹出两条提示 */
  if (props.context !== 'meeting') {
    showToast({
      message: `语音识别模型已启用（会议中：${captionName}，会议后：${postName}）`,
      tone: 'success'
    })
  }
  const result = {
    captionModelId: captionChoice.value,
    postModelId: postChoice.value,
    status: status.value
  }
  emit('update:visible', false)
  emit('done', result)
}

/* 主流程：依次下载缺少的所选模型（选中同一个模型时只下载一次）→ 保存实时字幕与会后识别分工 */
async function startSetup() {
  if (busy.value || loadingStatus.value || !status.value) return
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.downloadModel) {
    error.value = '当前环境不支持应用内下载模型'
    return
  }
  error.value = ''
  manualOpen.value = false
  manualModelId.value = ''
  let failedModel = null
  phase.value = 'running'
  try {
    let guard = 0
    while (guard < 6) {
      guard += 1
      const next = missingModels.value[0]
      if (!next) break
      failedModel = next
      activeModelId.value = next.id
      progress.value = null
      const res = await bridge.downloadModel(next.id)
      if (res && res.status) status.value = res.status
      if (res && res.canceled) {
        phase.value = 'idle'
        progress.value = null
        showToast({ message: '已取消下载', tone: 'info' })
        return
      }
      if (!res || res.ok === false) {
        throw new Error((res && res.error) || `${next.displayName} 下载失败`)
      }
    }
    const remaining = missingModels.value
    if (remaining.length) {
      throw new Error(`仍有模型未安装：${remaining.map((item) => item.displayName).join('、')}`)
    }
    phase.value = 'applying'
    await applySelection()
    phase.value = 'idle'
  } catch (e) {
    error.value = (e && e.message) || String(e)
    const targetId = (failedModel && failedModel.id) || activeModelId.value
    if (targetId) {
      manualModelId.value = targetId
      manualOpen.value = true
    }
    phase.value = 'idle'
  } finally {
    if (phase.value !== 'applying') phase.value = 'idle'
    activeModelId.value = ''
  }
}

async function cancelDownload() {
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.cancelModelDownload || !activeModelId.value) return
  try {
    await bridge.cancelModelDownload(activeModelId.value)
  } catch (e) {
    /* 取消失败时等待下载请求返回 */
  }
}

function toggleManual() {
  if (busy.value) return
  if (manualOpen.value) {
    manualOpen.value = false
    return
  }
  const nextId =
    manualModelId.value ||
    (missingModels.value[0] && missingModels.value[0].id) ||
    captionChoice.value
  manualModelId.value = nextId
  manualOpen.value = true
}

async function openFolder() {
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.openModelFolder) return
  try {
    const result = await bridge.openModelFolder()
    if (result && result.ok === false && result.error) {
      showToast({ message: `无法打开模型目录：${result.error}`, tone: 'error' })
    }
  } catch (e) {
    showToast({ message: `无法打开模型目录：${(e && e.message) || e}`, tone: 'error' })
  }
}

async function copyFolderPath() {
  if (!manualPath.value) return
  const ok = await copyText(manualPath.value)
  showToast({
    message: ok ? '本地模型目录路径已复制' : '复制失败，请手动选择路径',
    tone: ok ? 'success' : 'warning'
  })
}

async function scanManualModel() {
  if (busy.value || !manualModelId.value) return
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.scanManualModel) return
  error.value = ''
  const targetId = manualModelId.value
  const targetName = (modelById(targetId) || {}).displayName || '模型'
  let imported = false
  phase.value = 'running'
  activeModelId.value = targetId
  progress.value = null
  try {
    const res = await bridge.scanManualModel(targetId)
    if (res && res.status) status.value = res.status
    if (!res || res.ok === false) {
      throw new Error((res && res.error) || '本地模型目录中没有找到可导入的模型文件')
    }
    manualOpen.value = false
    progress.value = null
    showToast({ message: `${targetName} 已从本地模型目录导入并校验完成`, tone: 'success' })
    imported = true
  } catch (e) {
    error.value = (e && e.message) || '扫描导入失败'
    manualOpen.value = true
  } finally {
    activeModelId.value = ''
    phase.value = 'idle'
  }
  if (imported) await startSetup()
}

async function importManualFile() {
  if (busy.value || !manualModelId.value) return
  const bridge = window.voxnote && window.voxnote.captions
  if (!bridge || !bridge.importModel) return
  error.value = ''
  const targetId = manualModelId.value
  const targetName = (modelById(targetId) || {}).displayName || '模型'
  let imported = false
  phase.value = 'running'
  activeModelId.value = targetId
  progress.value = null
  try {
    const res = await bridge.importModel(targetId)
    if (!res || res.canceled) return
    if (res.status) status.value = res.status
    if (res.ok === false) throw new Error(res.error || '导入失败')
    manualOpen.value = false
    progress.value = null
    showToast({ message: `${targetName} 已导入并校验完成`, tone: 'success' })
    imported = true
  } catch (e) {
    error.value = (e && e.message) || '导入失败'
    manualOpen.value = true
  } finally {
    activeModelId.value = ''
    phase.value = 'idle'
  }
  if (imported) await startSetup()
}

function dismissError() {
  error.value = ''
  if (progress.value && progress.value.phase === 'failed') progress.value = null
}
</script>

<template>
  <FpModal
    v-model:visible="modalVisible"
    :before-close="handleBeforeClose"
    :title="headerTitle"
  >
    <template #header>
      <h3 class="modal-title">{{ headerTitle }}</h3>
    </template>
    <div class="asr-setup">
      <p class="modal-note asr-setup-note">{{ introText }}</p>

      <div v-if="loadingStatus && !status" class="asr-setup-loading">正在检查本机模型…</div>
      <template v-else-if="status">
        <div class="asr-setup-scroll">
          <section class="asr-setup-section">
            <div class="asr-setup-head">
              <span class="asr-setup-step">会议中</span>
              <strong>实时字幕模型</strong>
              <em>主持人电脑本机识别，优先低延迟</em>
            </div>
            <div class="asr-setup-options">
              <button
                v-for="model in models"
                :key="`caption-${model.id}`"
                type="button"
                class="asr-setup-option"
                :class="{ active: captionChoice === model.id }"
                :disabled="busy"
                @click="captionChoice = model.id"
              >
                <span class="asr-setup-radio" aria-hidden="true" />
                <span class="asr-setup-option-main">
                  <span class="asr-setup-option-title">
                    <strong>{{ model.displayName }}</strong>
                    <FpTag v-if="isRecommendedCaption(model)" size="sm" type="primary">推荐</FpTag>
                    <FpTag size="sm" :type="model.installed ? 'success' : 'warning'">
                      {{ model.installed ? '已安装' : `约 ${formatBytes(model.sizeBytes)}` }}
                    </FpTag>
                  </span>
                  <span class="asr-setup-option-desc">{{ captionDesc(model) }}</span>
                </span>
              </button>
            </div>
          </section>

          <section class="asr-setup-section">
            <div class="asr-setup-head">
              <span class="asr-setup-step post">会议后</span>
              <strong>会后识别模型</strong>
              <em>不要求实时，可优先准确度</em>
            </div>
            <div class="asr-setup-options">
              <button
                type="button"
                class="asr-setup-option"
                :class="{ active: postChoice === 'auto' }"
                :disabled="busy"
                @click="postChoice = 'auto'"
              >
                <span class="asr-setup-radio" aria-hidden="true" />
                <span class="asr-setup-option-main">
                  <span class="asr-setup-option-title">
                    <strong>自动选择</strong>
                    <FpTag size="sm" type="primary">推荐</FpTag>
                  </span>
                  <span class="asr-setup-option-desc">{{ autoPostDesc }}</span>
                </span>
              </button>
              <button
                v-for="model in models"
                :key="`post-${model.id}`"
                type="button"
                class="asr-setup-option"
                :class="{ active: postChoice === model.id }"
                :disabled="busy"
                @click="postChoice = model.id"
              >
                <span class="asr-setup-radio" aria-hidden="true" />
                <span class="asr-setup-option-main">
                  <span class="asr-setup-option-title">
                    <strong>{{ model.displayName }}</strong>
                    <FpTag v-if="model.id.includes('1.7')" size="sm" type="primary">更准确</FpTag>
                    <FpTag size="sm" :type="model.installed ? 'success' : 'warning'">
                      {{ model.installed ? '已安装' : `约 ${formatBytes(model.sizeBytes)}` }}
                    </FpTag>
                  </span>
                  <span class="asr-setup-option-desc">{{ model.description }}</span>
                </span>
              </button>
            </div>
          </section>

          <div v-if="missingSummary" class="asr-setup-plan">
            <Icon name="download" :size="14" />
            <span>{{ missingSummary }}</span>
          </div>
          <div v-else class="asr-setup-plan ready">
            <Icon name="check-circle" :size="14" />
            <span>所选模型均已安装，点击下方按钮即可启用。</span>
          </div>

          <div v-if="busy" class="asr-setup-progress">
            <div class="update-progress-track">
              <div class="update-progress-bar" :style="{ width: `${progressPercent}%` }" />
            </div>
            <div class="update-progress-text">
              {{ progressText || (phase === 'applying' ? '正在保存模型分工…' : '正在准备下载模型…') }}
            </div>
          </div>

          <FpAlert
            v-if="error"
            :key="error"
            type="error"
            title="模型下载失败"
            closable
            @close="dismissError"
          >
            {{ error }}
          </FpAlert>

          <div v-if="manualOpen && manualModel" class="asr-setup-manual">
            <FpAlert type="info" title="手动下载兜底">
              请从下方地址任选一个下载 {{ manualModel.displayName }}（{{ manualModel.fileName }}），
              把下载好的 .gguf 或整包 .zip 放进应用本地模型目录，再点「扫描并导入」。
            </FpAlert>
            <div class="asr-setup-path">
              <div class="asr-setup-path-copy">
                <span>应用本地模型目录</span>
                <code>{{ manualPath || '正在读取路径…' }}</code>
              </div>
              <div class="asr-setup-path-actions">
                <FpButton size="sm" variant="glass" @click="openFolder">
                  <Icon name="folder" :size="14" />打开目录
                </FpButton>
                <FpButton size="sm" variant="glass" @click="copyFolderPath">
                  <Icon name="copy" :size="14" />复制路径
                </FpButton>
              </div>
            </div>
            <AsrModelSources :sources="manualModel.sources || []" />
            <div class="asr-setup-manual-actions">
              <FpButton
                size="sm"
                variant="primary"
                :loading="busy && !downloading"
                :disabled="busy"
                @click="scanManualModel"
              >
                <Icon v-if="!busy" name="search" :size="14" />扫描并导入
              </FpButton>
              <FpButton
                size="sm"
                variant="ghost"
                :disabled="busy"
                @click="importManualFile"
              >
                <Icon v-if="!busy" name="upload" :size="14" />选择其他位置文件
              </FpButton>
            </div>
          </div>
        </div>

        <button
          v-if="!manualOpen && !busy"
          type="button"
          class="asr-setup-manual-toggle"
          @click="toggleManual"
        >
          <Icon name="folder" :size="13" />网络有问题？改用手动下载
        </button>
      </template>

      <FpAlert v-else-if="error" :key="error" type="error" :title="error" closable @close="error = ''" />
    </div>

    <template #footer>
      <FpButton variant="ghost" :disabled="busy" @click="requestClose">暂不下载</FpButton>
      <FpButton v-if="downloading" variant="ghost" @click="cancelDownload">
        <Icon name="x" :size="15" />取消下载
      </FpButton>
      <FpButton
        variant="primary"
        :loading="busy"
        :disabled="loadingStatus || busy || !status"
        @click="startSetup"
      >
        <Icon v-if="!busy && status" name="download" :size="15" />
        {{ primaryLabel }}
      </FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.asr-setup {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.asr-setup-note {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
}
.asr-setup-loading {
  padding: 18px 0;
  text-align: center;
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
}
.asr-setup-scroll {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: min(56vh, 470px);
  overflow-y: auto;
  padding-right: 2px;
  margin-right: -2px;
  overscroll-behavior: contain;
}
.asr-setup-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.asr-setup-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}
.asr-setup-head strong {
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
}
.asr-setup-head em {
  font-style: normal;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.asr-setup-step {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--text-2xs);
  font-weight: 650;
  line-height: var(--leading-relaxed);
}
.asr-setup-step.post {
  background: rgba(52, 199, 89, 0.14);
  color: #248a3d;
}
.asr-setup-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.asr-setup-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--glass-bg-input);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}
.asr-setup-option:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
}
.asr-setup-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 0 0 1px var(--color-accent-soft);
}
.asr-setup-option:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}
.asr-setup-radio {
  flex: none;
  width: 14px;
  height: 14px;
  margin-top: 2px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 50%;
  transition: border-color 0.16s ease;
}
.asr-setup-option.active .asr-setup-radio {
  border-color: var(--color-accent);
}
.asr-setup-option.active .asr-setup-radio::after {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-accent);
}
.asr-setup-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.asr-setup-option-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.asr-setup-option-title strong {
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
  line-height: var(--leading-snug);
}
.asr-setup-option-desc {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-tertiary);
}
.asr-setup-plan {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--surface-3);
  color: var(--color-text-secondary);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}
.asr-setup-plan :deep(.ico) {
  flex: none;
  margin-top: 1px;
  color: var(--color-accent);
}
.asr-setup-plan.ready {
  background: rgba(52, 199, 89, 0.1);
}
.asr-setup-plan.ready :deep(.ico) {
  color: #248a3d;
}
.asr-setup-progress {
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(127, 127, 127, 0.08);
}
.asr-setup-progress .update-progress-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.2);
  overflow: hidden;
}
.asr-setup-progress .update-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--accent-grad, linear-gradient(90deg, #0a84ff, #5ac8fa));
  transition: width 0.2s ease;
}
.asr-setup-progress .update-progress-text {
  margin-top: 6px;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
  word-break: break-word;
}
.asr-setup-manual {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--glass-bg-input);
}
.asr-setup-manual :deep(.fp-alert) {
  margin: 0;
  font-size: var(--text-xs);
}
.asr-setup-path {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 9px;
  border: 1px dashed var(--color-border-strong);
  border-radius: 10px;
  background: var(--surface-3);
}
.asr-setup-path-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.asr-setup-path-copy span {
  font-size: var(--text-2xs);
  color: var(--color-text-tertiary);
}
.asr-setup-path-copy code {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 1.45;
  color: var(--color-text-secondary);
  word-break: break-all;
}
.asr-setup-path-actions,
.asr-setup-manual-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.asr-setup-manual-toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 2px;
  border: 0;
  background: transparent;
  color: var(--color-accent);
  font: inherit;
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.16s ease;
}
.asr-setup-manual-toggle:hover {
  opacity: 0.78;
}
</style>
