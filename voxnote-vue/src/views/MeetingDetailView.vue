<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { loadSettings } from '../data/settings'
import { statusMeta, fmtDuration, fmtMeetingNo, inviteUrl } from '../utils/meeting'
import { copyText } from '../utils/clipboard'
import { asrStageLabel, effectivePostModel, formatEta } from '../utils/asr'
import { openMeetingEventStream } from '../data/asrSse'

const route = useRoute()
const router = useRouter()

const meeting = ref(null)
const detail = ref(null)
const loading = ref(true)
const error = ref('')
/* 会后识别任务快照（详情接口返回）：progress / current.stage / current.progress 用于展示实时进度 */
const job = ref(null)
/* 当前设备可用的会后识别模型：undefined = 未查询/不适用，null = 未安装，对象 = 已安装 */
const postModel = ref(undefined)

const tab = ref('overview')
const tabItems = [
  { label: '概览', value: 'overview' },
  { label: '会议纪要', value: 'minutes' },
  { label: '参会者', value: 'participants' },
  { label: '录音资产', value: 'assets' },
  { label: '事件记录', value: 'events' }
]

/* 本地 AI 会议纪要、章节与议程（来自详情接口与 /minutes） */
const minutes = ref(null)
const minutesStale = ref(false)
const minutesHasText = ref(true)
const aiInfo = ref(null)
const minutesBusy = ref(false)
const chapters = ref([])
const agenda = ref({ items: [], index: -1, startedAtMs: 0 })

let pollTimer = null
let chapterTimer = null
let chapterTries = 0
/* 会后识别进度：SSE 推送；环境不支持 EventSource 时退回 1.5 秒静默轮询 */
let asrStream = null
let sseFallback = false
let asrFallbackTimer = null

/* 纪要仍在排队 / 生成中时每 2 秒静默刷新一次（会后识别进度已改为 SSE 推送） */
function schedulePoll() {
  window.clearTimeout(pollTimer)
  if (!meeting.value) return
  const status = minutes.value ? minutes.value.status : ''
  if (status === 'pending' || status === 'running') {
    pollTimer = window.setTimeout(() => load(true), 2000)
  }
}

/* SSE 推来的分轨状态逐路更新到录音资产表，避免为了刷新进度再拉整份详情 */
function applyTrackProgress(tracks) {
  const assets = detail.value && detail.value.assets
  if (!Array.isArray(assets) || !Array.isArray(tracks)) return
  const map = new Map(tracks.map((item) => [item.assetId, item]))
  detail.value = {
    ...detail.value,
    assets: assets.map((asset) => {
      const track = map.get(asset.id)
      if (!track) return asset
      const status = track.status === 'failed' ? 'failed' : track.status === 'done' ? 'uploaded' : 'processing'
      return {
        ...asset,
        status,
        progress: status === 'processing' ? Number(track.progress) || 0 : 100,
        stage: status === 'processing' ? String(track.stage || '') : ''
      }
    })
  }
}

function closeAsrStream() {
  if (asrStream) {
    asrStream.close()
    asrStream = null
  }
  sseFallback = false
  if (asrFallbackTimer) {
    window.clearTimeout(asrFallbackTimer)
    asrFallbackTimer = null
  }
}

function handleAsrEvent(payload) {
  if (!payload || !meeting.value) return
  job.value = { ...(job.value || {}), ...payload }
  const nextStatus = payload.meetingStatus || meeting.value.status
  meeting.value = {
    ...meeting.value,
    status: nextStatus,
    progress: payload.progress !== undefined ? payload.progress : meeting.value.progress,
    doneTracks: payload.tracksDone !== undefined ? payload.tracksDone : meeting.value.doneTracks,
    totalTracks: payload.tracksTotal !== undefined ? payload.tracksTotal : meeting.value.totalTracks,
    tracksFailed: payload.tracksFailed !== undefined ? payload.tracksFailed : meeting.value.tracksFailed
  }
  if (Array.isArray(payload.tracks)) applyTrackProgress(payload.tracks)
  if (nextStatus !== 'processing') {
    closeAsrStream()
    postModel.value = undefined
    load(true)
  }
}

function scheduleAsrFallback() {
  if (asrFallbackTimer) window.clearTimeout(asrFallbackTimer)
  if (!meeting.value || meeting.value.status !== 'processing') return
  asrFallbackTimer = window.setTimeout(async () => {
    asrFallbackTimer = null
    await load(true)
    if (meeting.value && meeting.value.status === 'processing' && sseFallback) scheduleAsrFallback()
  }, 1500)
}

function openAsrStream() {
  if (asrStream || sseFallback) return
  if (!meeting.value || meeting.value.status !== 'processing') return
  const stream = openMeetingEventStream(meeting.value.id, {
    /* 连接建立 / 重连时补拉一次快照，补上建连瞬间可能错过的进度 */
    onOpen: () => {
      load(true)
    },
    onAsr: handleAsrEvent,
    onError: (state) => {
      /* 彻底关闭（如登录失效）时退回轮询；普通断线 EventSource 会自己重连 */
      if (state === 2) {
        if (asrStream) {
          asrStream.close()
          asrStream = null
        }
        sseFallback = true
        scheduleAsrFallback()
      }
    }
  })
  if (stream) {
    asrStream = stream
    return
  }
  sseFallback = true
  scheduleAsrFallback()
}

function syncAsrStream() {
  if (meeting.value && meeting.value.status === 'processing') {
    if (!asrStream && !sseFallback) openAsrStream()
  } else {
    closeAsrStream()
  }
}

async function refreshMinutes() {
  if (!meeting.value) return
  const id = meeting.value.id
  try {
    const data = await API.fetchMinutes(id)
    if (!meeting.value || meeting.value.id !== id) return
    minutes.value = data.minutes || null
    minutesStale.value = Boolean(data.stale)
    minutesHasText.value = Boolean(data.hasText)
    aiInfo.value = data.ai || null
    /* 纪要成功或失败后章节任务都还在跑（失败时走规则兜底），空列表就补拉几次 */
    if (
      minutes.value &&
      ['ready', 'failed'].includes(minutes.value.status) &&
      !chapters.value.length &&
      chapterTries < 15
    ) {
      chapterTries += 1
      chapterTimer = window.setTimeout(() => loadChapters(id), 2000)
    }
  } catch (e) {
    /* 纪要查询失败不阻塞详情页，保留详情接口里已有的纪要数据 */
  }
  schedulePoll()
}

async function loadChapters(id) {
  try {
    const data = await API.fetchChapters(id)
    if (!meeting.value || meeting.value.id !== id) return
    chapters.value = (data && data.chapters) || []
    if (
      !chapters.value.length &&
      chapterTries < 15 &&
      minutes.value &&
      ['ready', 'failed'].includes(minutes.value.status)
    ) {
      chapterTries += 1
      chapterTimer = window.setTimeout(() => loadChapters(id), 2500)
    }
  } catch (e) {
    /* 章节拉取失败保留已有列表 */
  }
}

const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))

const minutesStatus = computed(() => {
  const status = minutes.value ? minutes.value.status : ''
  if (status === 'pending' || status === 'running') return { label: '生成中', type: 'warning' }
  if (status === 'ready') return { label: '已生成', type: 'success' }
  if (status === 'failed') return { label: '生成失败', type: 'danger' }
  return { label: '未生成', type: '' }
})

/* Ollama 不可用时服务端会用本地规则摘要兜底，此时 minutes.model === 'rule' */
const minutesFallback = computed(() => Boolean(minutes.value && minutes.value.model === 'rule'))
const aiModelName = computed(() => (aiInfo.value && aiInfo.value.model) || 'qwen2.5:7b')

const canGenerateMinutes = computed(() => {
  const m = meeting.value
  if (!m || !isHost.value) return false
  return ['ready', 'partial_ready', 'ended_unexpected'].includes(m.status) && minutesHasText.value
})

/* 纪要纯文本 / Markdown：复制与本地导出共用 */
function minutesMarkdown() {
  const m = minutes.value
  if (!m) return ''
  const lines = [`# ${meeting.value ? meeting.value.title : '会议'} · 会议纪要`, '']
  if (m.summary) lines.push('## 摘要', '', m.summary, '')
  if (m.decisions && m.decisions.length) {
    lines.push('## 决议', '')
    m.decisions.forEach((item) => lines.push(`- ${item}`))
    lines.push('')
  }
  if (m.todos && m.todos.length) {
    lines.push('## 待办', '')
    m.todos.forEach((todo) => {
      const who = [todo.owner, todo.due].filter(Boolean).join(' · ')
      lines.push(`- [${todo.done ? 'x' : ' '}] ${todo.text}${who ? `（${who}）` : ''}`)
    })
    lines.push('')
  }
  if (m.keywords && m.keywords.length) {
    lines.push('## 关键词', '', m.keywords.map((word) => `\`${word}\``).join(' '), '')
  }
  return `${lines.join('\n').trim()}\n`
}

async function copyMinutes() {
  const text = minutesMarkdown()
  if (!text) return
  const ok = await copyText(text)
  showToast(
    ok
      ? { message: '纪要已复制为 Markdown', tone: 'success' }
      : { message: '复制失败，请检查剪贴板权限', tone: 'error' }
  )
}

function exportMinutes() {
  const text = minutesMarkdown()
  if (!text) return
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${meeting.value ? meeting.value.title : '会议'}_纪要.md`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

async function regenerateMinutes() {
  if (minutesBusy.value || !meeting.value) return
  minutesBusy.value = true
  chapterTries = 0
  /* 重新生成会同时重切章节：先清空旧章节，任务完成后由轮询补拉新结果 */
  chapters.value = []
  try {
    const data = await API.generateMinutes(meeting.value.id)
    minutes.value = data.minutes || minutes.value
    showToast({
      message: data.queued ? '已开始重新生成会议纪要' : '纪要任务已在生成中',
      tone: 'success'
    })
    schedulePoll()
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    minutesBusy.value = false
  }
}

async function toggleTodo(todo) {
  if (!meeting.value) return
  const previous = todo.done
  todo.done = !previous
  try {
    const data = await API.updateMinutesTodo(meeting.value.id, todo.id, todo.done)
    if (data && data.minutes) minutes.value = data.minutes
  } catch (e) {
    todo.done = previous
    showToast({ message: e.message, tone: 'error' })
  }
}

/* 章节跳转：有录音时进合流回放定位，否则进时间轴定位 */
function openChapter(chapter) {
  const id = meeting.value.id
  const t = Math.max(0, Math.floor((Number(chapter.startMs) || 0) / 1000))
  const hasAudio = detail.value && detail.value.assets && detail.value.assets.length
  if (hasAudio) {
    router.push({ path: `/meetings/${id}/replay`, query: t > 0 ? { t } : {} })
  } else {
    router.push({ path: `/meetings/${id}/timeline`, query: t > 0 ? { t } : {} })
  }
}

async function refreshPostModel() {
  /* 只有主持人这台设备会执行会后识别；参会者端不检查本机模型，也不提示去导入 */
  if (!isHostRole.value || !window.voxnote || !window.voxnote.asr || !window.voxnote.asr.modelStatus) {
    postModel.value = undefined
    return
  }
  const status = await window.voxnote.asr.modelStatus().catch(() => null)
  postModel.value = effectivePostModel(status)
}

async function load(silent = false) {
  if (!silent) loading.value = true
  error.value = ''
  try {
    let data
    try {
      data = await API.fetchMeetingDetail(route.params.id)
    } catch (err) {
      /* 会议在别的设备创建、本机还没镜像时，先同步一次再读 */
      if (err.code !== 40401 || silent) throw err
      await API.fetchMeeting(route.params.id)
      data = await API.fetchMeetingDetail(route.params.id)
    }
    meeting.value = data.meeting
    detail.value = data
    job.value = data.job || null
    if (data.meeting.status === 'processing') refreshPostModel()
    else postModel.value = undefined
    agenda.value = data.agenda || { items: [], index: -1, startedAtMs: 0 }
    chapters.value = data.chapters || []
    minutes.value = data.minutes || null
    if (!silent) {
      tab.value = 'overview'
      chapterTries = 0
    }
    activeMeeting.set(data.meeting.id)
    if (['ready', 'partial_ready', 'ended_unexpected', 'expired'].includes(data.meeting.status)) {
      refreshMinutes()
    }
  } catch (e) {
    if (!silent) {
      meeting.value = null
      detail.value = null
      error.value = e.message
    }
  } finally {
    if (!silent) loading.value = false
    syncAsrStream()
    schedulePoll()
  }
}

onUnmounted(() => {
  window.clearTimeout(pollTimer)
  window.clearTimeout(chapterTimer)
  closeAsrStream()
})

watch(
  () => route.params.id,
  () => {
    closeAsrStream()
    load()
  },
  { immediate: true }
)

const rerunning = ref(false)

/* 识别有音轨失败时，主持人可以在详情页直接重排一轮 */
async function retryAsr() {
  if (rerunning.value || !meeting.value) return
  rerunning.value = true
  try {
    const data = await API.rerunAsr(meeting.value.id)
    showToast({ message: `已重新排队：${data.queued} 路音轨`, tone: 'success' })
    await load(true)
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    rerunning.value = false
  }
}

const headerMeta = computed(() => {
  const m = meeting.value
  if (!m) return []
  const items = []
  if (m.meetingNo) items.push({ text: `会议号 ${fmtMeetingNo(m.meetingNo)}`, mono: true })
  items.push({ text: m.startedAt || '—' })
  items.push({ text: m.durationSec ? fmtDuration(m.durationSec) : '未开始' })
  items.push({ text: `${m.participants || 0} 人` })
  items.push({ text: m.role === 'host' ? '我主持' : '我参与' })
  return items
})

/* 保留策略来自设置页：录音与文字稿按 retention 天，导出按 exportRetention 天 */
const retentionText = computed(() => {
  const m = meeting.value
  if (!m) return '—'
  const prefs = loadSettings()
  const exportDays = Number(prefs.exportRetention) || 7
  if (m.status === 'expired') return '已到期清理'
  if (prefs.retention === 'forever') return `录音与原文永久保留 · 导出 ${exportDays} 天`

  const days = Number(prefs.retention) || 90
  const base = m.startedMs || m.expiresAt || 0
  const head = `录音与原文 ${days} 天 · 导出 ${exportDays} 天`
  if (!base) return head
  /* 开始时间 + 保留天数就是预计清理日期 */
  const until = new Date(Number(base) + days * 24 * 60 * 60 * 1000)
  const month = String(until.getMonth() + 1).padStart(2, '0')
  const day = String(until.getDate()).padStart(2, '0')
  return `${head} · 约 ${until.getFullYear()}-${month}-${day} 清理`
})

const infoRows = computed(() => {
  const m = meeting.value
  if (!m) return []
  return [
    { label: '会议号', value: fmtMeetingNo(m.meetingNo) || '—', mono: true },
    { label: '会议 ID', value: m.id, mono: true },
    { label: '主持人', value: (m.members && m.members[0]) || '—' },
    { label: '开始时间', value: m.startedAt || '—' },
    { label: '会议时长', value: m.durationSec ? fmtDuration(m.durationSec) : '—' },
    { label: '语言', value: m.languages || '中文（普通话）' },
    { label: '录音', value: m.recording === false ? '未开启' : '逐人分轨' },
    { label: '保留策略', value: retentionText.value }
  ]
})

const statusRows = computed(() => {
  const m = meeting.value
  if (!m) return []
  if (m.status === 'live') {
    return [
      { label: '录音状态', value: '录制中' },
      { label: '实时字幕', value: m.captions === false ? '未开启' : '识别中' },
      { label: '已录制', value: fmtDuration(m.durationSec) },
      { label: '活跃音轨', value: `${detail.value.assets.length} 路` }
    ]
  }
  if (m.status === 'processing') {
    const current = job.value && job.value.current
    return [
      { label: '当前阶段', value: current ? `${asrStageLabel(current.stage)} ${current.progress}%` : '等待领取任务' },
      { label: '已完成音轨', value: `${m.doneTracks || 0}/${m.totalTracks || 0} 路` },
      { label: '字幕', value: `已生成 ${detail.value.stats.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` },
      {
        label: '识别模型',
        value: !isHostRole.value
          ? '由主持人设备识别'
          : postModel.value
            ? postModel.value.displayName
            : postModel.value === null
              ? '未安装'
              : '—'
      }
    ]
  }
  if (m.status === 'partial_ready') {
    return [
      { label: '后处理', value: '部分完成' },
      { label: '识别失败', value: `${m.tracksFailed || 0}/${m.totalTracks || 0} 路` },
      { label: '字幕段', value: `${m.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'ended_unexpected') {
    return [
      { label: '结束方式', value: '主持人掉线超过 120 秒或达到时长上限' },
      { label: '后处理', value: '可重新发起识别' },
      { label: '字幕段', value: `${m.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'ready') {
    return [
      { label: '后处理', value: '已完成' },
      { label: '识别方式', value: '主持人设备本机识别' },
      { label: '字幕段', value: `${m.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'scheduled') {
    return [
      { label: '会议状态', value: '尚未开始' },
      { label: '邀请链接', value: '24 小时内有效' },
      { label: '录音', value: m.recording === false ? '未开启' : '开启' },
      { label: '实时字幕', value: m.captions === false ? '未开启' : '开启' }
    ]
  }
  return [
    { label: '数据状态', value: '录音与文字稿已清理' },
    { label: '保留内容', value: '仅会议标题与时间' },
    { label: '缺口', value: '不可追溯' },
    { label: '处理', value: '无需处理' }
  ]
})

const assetSummary = computed(() => {
  const list = detail.value ? detail.value.assets : []
  return {
    total: list.length,
    uploaded: list.filter((item) => item.status === 'uploaded').length,
    processing: list.filter((item) => item.status === 'processing').length,
    failed: list.filter((item) => item.status === 'failed').length,
    recording: list.filter((item) => item.status === 'recording').length
  }
})

const recordings = computed(() => (detail.value && detail.value.recordings ? detail.value.recordings : []))

function revealRecording(item) {
  if (window.voxnote && window.voxnote.recording) {
    window.voxnote.recording.reveal(item.path)
    return
  }
  showToast({ message: '浏览器中无法打开本地文件夹', tone: 'warning' })
}

function fmtOffset(ms) {
  return fmtDuration(ms / 1000)
}

function assetStatus(asset) {
  const status = typeof asset === 'string' ? asset : asset.status
  if (status === 'uploaded') return { label: '已识别', type: 'success' }
  if (status === 'processing') {
    const percent = typeof asset === 'object' && asset ? Number(asset.progress) || 0 : 0
    const stage = typeof asset === 'object' && asset ? asset.stage : ''
    if (percent > 0) return { label: `${asrStageLabel(stage)} ${percent}%`, type: 'warning' }
    return { label: '等待识别', type: 'warning' }
  }
  if (status === 'failed') return { label: '识别失败', type: 'danger' }
  return { label: '录制中', type: 'danger' }
}

const processingPercent = computed(() => {
  const raw = meeting.value && meeting.value.progress !== undefined && meeting.value.progress !== null
    ? meeting.value.progress
    : job.value
      ? job.value.progress
      : 0
  return Math.max(0, Math.min(100, Math.round(Number(raw) || 0)))
})

const isHostRole = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))

const processingStageText = computed(() => {
  const current = job.value && job.value.current
  if (!current) {
    if (isHostRole.value && postModel.value === null) return '当前设备还没有可用的会后识别模型，任务保持等待'
    return '等待主持人设备领取识别任务…'
  }
  return `${asrStageLabel(current.stage)} ${current.progress}%`
})

const processingEtaText = computed(() => {
  const jobValue = job.value
  if (!jobValue) return ''
  const eta =
    jobValue.etaSec !== undefined && jobValue.etaSec !== null
      ? jobValue.etaSec
      : jobValue.current && jobValue.current.etaSec
  const text = formatEta(eta)
  return text ? `预计剩余 ${text}` : ''
})

const processingTrackText = computed(() => {
  const current = job.value && job.value.current
  if (!current) return ''
  const assets = (detail.value && detail.value.assets) || []
  const asset = assets.find((item) => item.id === current.assetId)
  const who = asset ? `${asset.name}${Number(asset.part) > 1 ? ` 片段 ${asset.part}` : ''}` : '音轨'
  const done = job.value.tracksDone || (meeting.value && meeting.value.doneTracks) || 0
  const total = job.value.tracksTotal || (meeting.value && meeting.value.totalTracks) || 0
  return `正在处理 ${who} · 已完成 ${done}/${total} 路`
})

async function copyInvite() {
  const m = meeting.value
  if (!m) return
  const link = inviteUrl(m.inviteCode || m.id)
  const ok = await copyText(link)
  showToast(
    ok
      ? { message: '邀请链接已复制', tone: 'success' }
      : { message: '复制失败，请手动复制邀请链接', tone: 'error' }
  )
}

/* 试听直接进合流回放，并定位到这一段在时间轴上的位置 */
function replay(asset) {
  const offset = Number(asset.offsetMs) || 0
  router.push({
    path: `/meetings/${meeting.value.id}/replay`,
    query: offset > 0 ? { t: Math.round(offset / 100) / 10 } : {}
  })
}

const deleteOpen = ref(false)
const deleting = ref(false)

async function confirmDelete() {
  if (deleting.value || !meeting.value) return
  deleting.value = true
  try {
    await API.deleteMeeting(meeting.value.id)
    activeMeeting.set('')
    deleteOpen.value = false
    showToast({ message: '会议已删除', tone: 'success' })
    router.replace('/')
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <RouterLink to="/" class="back-link">
    <Icon name="chevron-left" :size="14" />全部会议
  </RouterLink>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在加载会议详情…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>会议详情加载失败</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push('/')">返回列表</FpButton>
    </div>
  </div>

  <PageHeader
    v-if="meeting"
    eyebrow="MEETING · 详情"
    :title="meeting.title"
    :meta="headerMeta"
  >
    <template #actions>
      <FpTag :type="statusMeta(meeting.status).type || undefined" size="md">
        {{ statusMeta(meeting.status).label }}
      </FpTag>
      <FpButton
        v-if="meeting.status === 'live'"
        variant="primary"
        @click="router.push(`/prejoin/${meeting.id}`)"
      >
        回到会议
      </FpButton>
      <template v-else-if="meeting.status === 'scheduled'">
        <FpButton variant="glass" @click="copyInvite">
          <Icon name="link" :size="16" />复制邀请
        </FpButton>
        <FpButton variant="primary" @click="router.push(`/prejoin/${meeting.id}`)">加入会议</FpButton>
      </template>
      <template v-else-if="meeting.status === 'processing'">
        <FpButton variant="glass" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          查看进度
        </FpButton>
      </template>
      <template v-else-if="meeting.status === 'partial_ready' || meeting.status === 'ended_unexpected'">
        <FpButton variant="glass" :loading="rerunning" @click="retryAsr">重新识别</FpButton>
        <FpButton variant="ghost" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          时间轴校对
        </FpButton>
      </template>
      <template v-else-if="meeting.status === 'ready'">
        <FpButton variant="ghost" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          时间轴校对
        </FpButton>
        <FpButton variant="primary" @click="router.push(`/meetings/${meeting.id}/export`)">
          <Icon name="download" :size="16" />导出
        </FpButton>
      </template>
      <FpButton
        v-if="detail && detail.assets.length && ['ready', 'partial_ready', 'ended_unexpected'].includes(meeting.status)"
        variant="glass"
        @click="router.push(`/meetings/${meeting.id}/replay`)"
      >
        <Icon name="headphones" :size="16" />合流回放
      </FpButton>
      <FpButton
        v-if="meeting.status !== 'live'"
        variant="ghost"
        class="delete-btn"
        @click="deleteOpen = true"
      >
        <Icon name="trash" :size="16" />删除
      </FpButton>
    </template>
  </PageHeader>

  <template v-if="meeting && detail">
    <div class="detail-stats reveal">
      <div class="stat">
        <span>会议时长</span>
        <strong>{{ meeting.durationSec ? fmtDuration(meeting.durationSec) : '—' }}</strong>
      </div>
      <div class="stat">
        <span>参会者</span>
        <strong>{{ detail.participants.length || 0 }}<em>人</em></strong>
      </div>
      <div class="stat">
        <span>音轨资产</span>
        <strong>{{ detail.assets.length || '—' }}<em v-if="detail.assets.length">段</em></strong>
      </div>
      <div class="stat">
        <span>字幕段</span>
        <strong>{{ detail.stats.segments || '—' }}<em v-if="detail.stats.segments">段</em></strong>
      </div>
      <div class="stat" :class="{ hot: detail.stats.gaps > 0 }">
        <span>录音缺口</span>
        <strong>{{ detail.stats.gaps }}<em>处</em></strong>
      </div>
    </div>

    <div class="detail-toolbar reveal">
      <FpSegmented v-model="tab" :items="tabItems" size="sm" />
      <div class="spacer" />
      <span class="meeting-count">
        {{ meeting.status === 'expired' ? '数据已按保留策略清理' : '数据来自逐人音轨与会后识别' }}
      </span>
    </div>

    <div v-if="tab === 'overview'" class="detail-grid">
      <FpCard class="glass-card reveal" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>会议信息</h2>
          </div>
        </div>
        <div class="desc-row" v-for="row in infoRows" :key="row.label">
          <span>{{ row.label }}</span>
          <strong :class="{ mono: row.mono }">{{ row.value }}</strong>
        </div>
      </FpCard>

      <FpCard class="glass-card reveal" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>处理状态</h2>
          </div>
          <FpTag :type="statusMeta(meeting.status).type || undefined" size="sm">
            {{ statusMeta(meeting.status).label }}
          </FpTag>
        </div>

        <div v-if="meeting.status === 'processing'" class="detail-progress-wrap">
          <div class="detail-progress">
            <FpProgress :value="processingPercent" :stroke-width="6" :show-info="false" />
            <span class="detail-progress-pct">{{ processingPercent }}%</span>
          </div>
          <div class="detail-progress-meta">
            <span>{{ processingStageText }}</span>
            <span v-if="processingEtaText" class="detail-eta">{{ processingEtaText }}</span>
            <span v-if="processingTrackText">{{ processingTrackText }}</span>
            <span v-if="isHostRole && postModel">识别模型：{{ postModel.displayName }}</span>
          </div>
          <div v-if="isHostRole && postModel === null" class="detail-model-warn">
            <Icon name="alert-triangle" :size="14" />
            <span>当前设备未安装会后识别模型，任务会保持等待，到设置里下载模型后自动继续。</span>
            <FpButton size="sm" variant="glass" @click="router.push('/settings')">去设置导入模型</FpButton>
          </div>
        </div>

        <div class="desc-row" v-for="row in statusRows" :key="row.label">
          <span>{{ row.label }}</span>
          <strong>{{ row.value }}</strong>
        </div>
      </FpCard>

      <FpCard
        v-if="detail.stats.gaps > 0"
        class="glass-card span-2 detail-alert reveal"
        :bordered="false"
        shadow="never"
      >
        <div class="alert-row">
          <span class="alert-icon"><Icon name="alert-triangle" :size="18" /></span>
          <div class="alert-text">
            <strong>检测到 {{ detail.stats.gaps }} 处录音缺口</strong>
            <span>缺口按同一路音轨相邻片段的间隔计算，可在事件记录里对照重连与设备变更。</span>
          </div>
          <FpButton size="sm" variant="glass" @click="tab = 'events'">查看事件</FpButton>
        </div>
      </FpCard>

      <FpCard
        v-if="agenda.items.length"
        class="glass-card span-2 reveal"
        :bordered="false"
        shadow="never"
      >
        <div class="card-head">
          <div>
            <h2>会议议程</h2>
            <p>会中按议题计时，结束后保留每项实际用时</p>
          </div>
          <span class="meeting-count">{{ agenda.items.length }} 项</span>
        </div>
        <div class="agenda-list">
          <div v-for="(item, index) in agenda.items" :key="item.id || index" class="agenda-item">
            <span class="agenda-index mono">{{ index + 1 }}</span>
            <div class="agenda-info">
              <strong>{{ item.title }}</strong>
              <span>预计 {{ item.durationMin }} 分钟</span>
            </div>
            <span class="agenda-actual mono">
              {{ item.actualMs ? fmtDuration(item.actualMs / 1000) : '—' }}
            </span>
          </div>
        </div>
      </FpCard>
    </div>

    <template v-else-if="tab === 'minutes'">
      <FpCard class="glass-card reveal" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>会议纪要</h2>
            <p v-if="minutesFallback">
              当前为本地规则摘要 · AI 服务（{{ aiModelName }}）暂不可用，恢复后可重新生成
            </p>
            <p v-else-if="aiInfo && aiInfo.provider === 'external'">
              AI 模型 {{ aiInfo.model }} · 由外部大模型 API 生成，会议字幕会发送到所配置的模型服务
            </p>
            <p v-else-if="aiInfo">
              AI 模型 {{ aiInfo.model }} · 由 Ollama 本地生成，不调用第三方云端服务
            </p>
          </div>
          <FpTag :type="minutesStatus.type || undefined" size="sm">{{ minutesStatus.label }}</FpTag>
        </div>

        <div v-if="['scheduled', 'live'].includes(meeting.status)" class="minutes-note">
          {{ meeting.status === 'live'
            ? '会议进行中，结束后会自动生成本地 AI 纪要'
            : '会议开始并结束识别后会自动生成纪要' }}
        </div>

        <div v-else-if="minutes && ['pending', 'running'].includes(minutes.status)" class="minutes-state">
          <span class="spinner" />
          <span>本地模型正在生成摘要、决议与待办…</span>
        </div>

        <template v-else-if="minutes && minutes.status === 'failed'">
          <div class="minutes-alert">
            <Icon name="alert-triangle" :size="16" />
            <div>
              <strong>纪要生成失败</strong>
              <span>{{ minutes.error || '本地模型不可用，请确认 Ollama 已启动' }}</span>
            </div>
          </div>
          <p class="minutes-note">不影响录制、字幕与原文导出；可点击「重新生成」重试，AI 模型不可用时会自动改用本地规则摘要。</p>
        </template>

        <template v-else-if="minutes && minutes.status === 'ready'">
          <div v-if="minutesStale" class="minutes-alert warn">
            <Icon name="alert-triangle" :size="16" />
            <div>
              <strong>定稿内容已变更</strong>
              <span>当前纪要与最新字幕不一致，建议主持人重新生成。</span>
            </div>
          </div>

          <FpAlert
            v-if="minutesFallback"
            class="minutes-fallback"
            type="warning"
            title="AI 模型暂不可用，当前为本地规则摘要"
          >
            已根据字幕内容自动提取摘要、决议与待办；AI 模型服务恢复后，主持人点击「重新生成」可升级为 AI 纪要。
          </FpAlert>

          <section v-if="minutes.summary" class="minutes-section">
            <h3>摘要</h3>
            <p class="minutes-summary">{{ minutes.summary }}</p>
          </section>

          <section v-if="minutes.decisions && minutes.decisions.length" class="minutes-section">
            <h3>决议</h3>
            <ul class="minutes-list">
              <li v-for="(item, index) in minutes.decisions" :key="index">{{ item }}</li>
            </ul>
          </section>

          <section v-if="minutes.todos && minutes.todos.length" class="minutes-section">
            <h3>待办</h3>
            <div class="todo-list">
              <button
                v-for="todo in minutes.todos"
                :key="todo.id"
                type="button"
                class="todo-item"
                :class="{ done: todo.done }"
                @click="toggleTodo(todo)"
              >
                <span class="todo-check"><Icon v-if="todo.done" name="check" :size="12" /></span>
                <span class="todo-text">{{ todo.text }}</span>
                <span v-if="todo.owner || todo.due" class="todo-meta">
                  {{ [todo.owner, todo.due].filter(Boolean).join(' · ') }}
                </span>
              </button>
            </div>
          </section>

          <section v-if="minutes.keywords && minutes.keywords.length" class="minutes-section">
            <h3>关键词</h3>
            <div class="keyword-row">
              <span v-for="word in minutes.keywords" :key="word" class="keyword-chip">{{ word }}</span>
            </div>
          </section>

          <p v-if="minutes.model" class="minutes-foot">
            {{ minutesFallback ? '生成方式：本地规则摘要（AI 模型不可用）' : `生成模型：${minutes.model}` }}
            · 仅依据字幕内容生成，重要结论请人工核对
          </p>
        </template>

        <div v-else class="minutes-empty">
          <FpEmpty
            :description="minutesHasText ? '这场会议还没有生成纪要' : '这场会议还没有可用的字幕内容'"
            :image-size="64"
          />
        </div>

        <div class="minutes-actions">
          <template v-if="minutes && minutes.status === 'ready'">
            <FpButton size="sm" variant="glass" @click="copyMinutes">
              <Icon name="copy" :size="14" />复制 Markdown
            </FpButton>
            <FpButton size="sm" variant="glass" @click="exportMinutes">
              <Icon name="download" :size="14" />导出 Markdown
            </FpButton>
          </template>
          <FpButton
            v-if="canGenerateMinutes && (!minutes || minutes.status !== 'running')"
            size="sm"
            :variant="minutes && minutes.status === 'ready' ? 'glass' : 'primary'"
            :loading="minutesBusy || Boolean(minutes && minutes.status === 'pending')"
            @click="regenerateMinutes"
          >
            <Icon name="rotate-cw" :size="14" />{{
              minutes && minutes.status === 'ready' ? '重新生成' : '生成纪要'
            }}
          </FpButton>
          <span v-if="!isHost && !minutes" class="minutes-hint">仅主持人可发起生成</span>
        </div>
      </FpCard>

      <FpCard class="glass-card reveal" :bordered="false" shadow="never" style="margin-top: 16px">
        <div class="card-head">
          <div>
            <h2>会议章节</h2>
            <p>按话题与停顿切分，点击可定位到回放或时间轴</p>
          </div>
          <span class="meeting-count">{{ chapters.length }} 章</span>
        </div>
        <div v-if="chapters.length" class="chapter-list">
          <button
            v-for="(chapter, index) in chapters"
            :key="chapter.id || index"
            type="button"
            class="chapter-item"
            @click="openChapter(chapter)"
          >
            <span class="chapter-time mono">{{ fmtDuration(chapter.startMs / 1000) }}</span>
            <span class="chapter-main">
              <strong>{{ chapter.title }}</strong>
              <span v-if="chapter.summary">{{ chapter.summary }}</span>
            </span>
            <Icon name="chevron-right" :size="14" />
          </button>
        </div>
        <FpEmpty v-else description="还没有章节，识别完成后自动生成" :image-size="56" />
      </FpCard>
    </template>

    <FpCard
      v-else-if="tab === 'participants'"
      class="glass-card reveal detail-table-card"
      :bordered="false"
      shadow="never"
    >
      <div class="card-head">
        <div>
          <h2>参会者</h2>
        </div>
        <span class="meeting-count">{{ detail.participants.length }} 人</span>
      </div>

      <template v-if="detail.participants.length">
        <div class="detail-table detail-table--people">
          <div class="detail-table-header">
            <span>成员</span><span>加入</span><span>发言</span><span>字幕段</span><span>音轨</span><span>缺口</span>
          </div>
          <div v-for="person in detail.participants" :key="person.id" class="detail-row">
            <div class="detail-person">
              <UserAvatar size="sm" :name="person.name" :src="person.avatar" :color="person.color" />
              <div>
                <strong>{{ person.name }}</strong>
                <span>{{ person.role }}</span>
              </div>
            </div>
            <span class="mono">{{ fmtDuration(person.joinSec) }}</span>
            <span class="mono">{{ person.speakingSec ? fmtDuration(person.speakingSec) : '—' }}</span>
            <span class="mono">{{ person.segments || '—' }}</span>
            <span class="mono">{{ person.assets || '—' }}</span>
            <FpTag v-if="person.gaps" type="warning" size="sm">{{ person.gaps }} 处</FpTag>
            <span v-else class="text-dim">—</span>
          </div>
        </div>
        <p v-if="meeting.status === 'expired'" class="card-body-note" style="margin-top: 12px">
          录音与逐人数据已清理，仅保留成员名单与入会时间。
        </p>
      </template>
      <FpEmpty
        v-else
        :description="meeting.status === 'scheduled' ? '会议尚未开始，暂无参会记录' : '暂无参会者数据'"
        :image-size="72"
      />
    </FpCard>

    <template v-else-if="tab === 'assets'">
      <FpCard class="glass-card reveal detail-table-card" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>本地录音</h2>
          </div>
          <span class="meeting-count">{{ recordings.length }} 个文件</span>
        </div>

        <div v-if="recordings.length" class="recording-list">
          <div v-for="item in recordings" :key="item.id" class="recording-row">
            <div class="recording-meta">
              <strong>{{ item.fileName }}</strong>
              <span>
                {{ fmtDuration(item.durationSec) }} · {{ Math.max(1, Math.round(item.sizeBytes / 1024)) }} KB
              </span>
            </div>
            <FpButton size="sm" variant="ghost" @click="revealRecording(item)">
              <Icon name="folder" :size="13" />打开所在文件夹
            </FpButton>
          </div>
        </div>
        <FpEmpty v-else description="本场没有本地录音" :image-size="64" />
      </FpCard>

      <FpCard class="glass-card reveal detail-table-card" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>录音资产</h2>
          <p>
            共 {{ assetSummary.total }} 段 · 已识别 {{ assetSummary.uploaded }}
            <template v-if="assetSummary.processing">· 识别中 {{ assetSummary.processing }}</template>
            <template v-if="assetSummary.failed">· 识别失败 {{ assetSummary.failed }}</template>
            <template v-if="assetSummary.recording">· 录制中 {{ assetSummary.recording }}</template>
          </p>
        </div>
        <FpTag v-if="detail.stats.gaps" type="warning" size="sm">缺口 {{ detail.stats.gaps }} 处</FpTag>
      </div>

      <template v-if="detail.assets.length">
        <div class="detail-scroll">
          <div class="detail-table detail-table--assets">
            <div class="detail-table-header">
              <span>参会者</span><span>文件</span><span>偏移</span><span>时长</span><span>状态</span><span>操作</span>
            </div>
            <div v-for="asset in detail.assets" :key="asset.id" class="detail-row">
              <div class="detail-person">
                <UserAvatar size="sm" :name="asset.name" :src="asset.avatar" :color="asset.color" />
                <div>
                  <strong>{{ asset.name }}</strong>
                  <span>片段 {{ asset.part }}</span>
                </div>
              </div>
              <span class="asset-key" :title="asset.key">{{ asset.key }}</span>
              <span class="mono">{{ fmtOffset(asset.offsetMs) }}</span>
              <span class="mono">{{ fmtDuration(asset.durationMs / 1000) }}</span>
              <FpTag :type="assetStatus(asset).type" size="sm">
                {{ assetStatus(asset).label }}
              </FpTag>
              <FpButton size="sm" variant="ghost" @click="replay(asset)">
                <Icon name="play" :size="13" />试听
              </FpButton>
            </div>
          </div>
        </div>
      </template>
      <FpEmpty
        v-else
        :description="meeting.status === 'expired' ? '录音已按保留策略清理' : '会议尚未开始，暂无录音资产'"
        :image-size="72"
      />
    </FpCard>
    </template>

    <FpCard
      v-else
      class="glass-card reveal detail-table-card"
      :bordered="false"
      shadow="never"
    >
      <div class="card-head">
        <div>
          <h2>事件记录</h2>
        </div>
        <span class="meeting-count">{{ detail.events.length }} 条</span>
      </div>

      <div v-if="detail.events.length" class="event-list">
        <div v-for="event in detail.events" :key="event.id" class="event-item">
          <span class="event-time">{{ fmtDuration(event.t) }}</span>
          <span class="event-dot" :class="event.tone" />
          <div class="event-text">
            <strong>{{ event.title }}</strong>
            <span>{{ event.detail }}</span>
          </div>
        </div>
      </div>
      <FpEmpty
        v-else
        :description="meeting.status === 'expired' ? '事件记录已随数据清理' : '暂无事件记录'"
        :image-size="72"
      />
    </FpCard>
  </template>

  <FpModal v-model:visible="deleteOpen" title="删除会议">
    <template #header>
      <h3 class="modal-title">删除这场会议？</h3>
    </template>
    <p class="modal-note">会议号、参会记录与字幕都会被清除，无法恢复。</p>
    <template #footer>
      <FpButton variant="ghost" @click="deleteOpen = false">取消</FpButton>
      <FpButton variant="danger" :loading="deleting" @click="confirmDelete">删除</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.delete-btn { color: var(--color-text-secondary); }
.delete-btn:hover { color: var(--color-danger); }

/* 议程回看 */
.agenda-list { display: flex; flex-direction: column; }
.agenda-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--color-border);
}
.agenda-item:last-child { border-bottom: 0; }
.agenda-index {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: 11px;
}
.agenda-info { min-width: 0; flex: 1; }
.agenda-info strong { display: block; font-size: 13px; font-weight: 600; }
.agenda-info span { display: block; font-size: 11px; color: var(--color-text-tertiary); margin-top: 2px; }
.agenda-actual { font-size: 12px; color: var(--color-text-secondary); }

/* 会议纪要 */
.minutes-state {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 0;
  font-size: 13px;
  color: var(--color-text-secondary);
}
.minutes-note { font-size: 12px; color: var(--color-text-tertiary); line-height: 1.6; padding: 8px 0; }
.minutes-alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(255, 59, 48, 0.1);
  color: var(--color-danger, #ff375f);
  margin: 6px 0 12px;
}
.minutes-alert.warn { background: rgba(255, 149, 0, 0.12); color: #c77700; }
.minutes-alert div { display: flex; flex-direction: column; gap: 2px; }
.minutes-alert strong { font-size: 12.5px; font-weight: 600; }
.minutes-alert span { font-size: 12px; color: var(--color-text-secondary); }
.minutes-fallback { margin: 0 0 14px; }
.minutes-section { margin-top: 16px; }
.minutes-section h3 {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-tertiary);
  letter-spacing: 0.04em;
  margin-bottom: 8px;
}
.minutes-summary { font-size: 13.5px; line-height: 1.75; color: var(--color-text-primary); }
.minutes-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; }
.minutes-list li { font-size: 13px; line-height: 1.6; color: var(--color-text-primary); }
.todo-list { display: flex; flex-direction: column; gap: 6px; }
.todo-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.todo-item:hover { background: rgba(127, 127, 127, 0.06); }
.todo-check {
  flex-shrink: 0;
  width: 17px;
  height: 17px;
  margin-top: 1px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  border: 1.5px solid var(--color-text-tertiary);
  color: #fff;
}
.todo-item.done .todo-check { background: var(--color-accent, #0a84ff); border-color: var(--color-accent, #0a84ff); }
.todo-text { flex: 1; min-width: 0; font-size: 13px; line-height: 1.5; }
.todo-item.done .todo-text { color: var(--color-text-tertiary); text-decoration: line-through; }
.todo-meta { flex-shrink: 0; font-size: 11px; color: var(--color-text-tertiary); margin-top: 2px; }
.keyword-row { display: flex; flex-wrap: wrap; gap: 6px; }
.keyword-chip {
  padding: 3px 10px;
  border-radius: var(--r-pill);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.1));
  color: var(--color-accent, #0a84ff);
  font-size: 11.5px;
}
.minutes-foot { margin-top: 16px; font-size: 11px; color: var(--color-text-tertiary); }
.minutes-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}
.minutes-hint { font-size: 12px; color: var(--color-text-tertiary); }
.minutes-empty { padding: 8px 0 4px; }

/* 会议章节 */
.chapter-list { display: flex; flex-direction: column; }
.chapter-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 11px 0;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.chapter-item:last-child { border-bottom: 0; }
.chapter-item:hover .chapter-main strong { color: var(--color-accent, #0a84ff); }
.chapter-time {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: var(--r-pill);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: 11px;
  margin-top: 1px;
}
.chapter-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.chapter-main strong { font-size: 13px; font-weight: 600; transition: color 0.15s ease; }
.chapter-main span { font-size: 12px; line-height: 1.55; color: var(--color-text-secondary); }
</style>
