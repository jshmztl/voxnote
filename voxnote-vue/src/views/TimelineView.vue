<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import MixPlayer from '../components/timeline/MixPlayer.vue'
import Waveline from '../components/timeline/Waveline.vue'
import TranscriptEditor from '../components/timeline/TranscriptEditor.vue'
import WaveToolbar from '../components/timeline/WaveToolbar.vue'
import BatchBar from '../components/timeline/BatchBar.vue'
import GlossaryDialog from '../components/timeline/GlossaryDialog.vue'
import RevisionDialog from '../components/timeline/RevisionDialog.vue'
import ShortcutHelpDialog from '../components/timeline/ShortcutHelpDialog.vue'
import { API } from '../data/api'
import { auth } from '../data/auth'
import { activeMeeting } from '../data/session'
import { asrStageLabel, effectivePostModel, formatEta } from '../utils/asr'
import { openMeetingEventStream } from '../data/asrSse'
import { useMixPlayer } from '../composables/useMixPlayer'
import { useTranscriptHistory } from '../composables/useTranscriptHistory'
import { useGlossary } from '../composables/useGlossary'
import { useRevisions } from '../composables/useRevisions'

const route = useRoute()
const router = useRouter()

const CANVAS_W = 1720

const meetingId = ref('')
const meeting = ref(null)
const participants = ref([])
const segments = ref([])
const durationSec = ref(0)
const loading = ref(true)
const error = ref('')
/* 识别中的任务快照与当前设备会后模型（processing 时用 SSE 推送进度，不支持时退回轮询） */
const job = ref(null)
const postModel = ref(undefined)
const minutesInfo = ref(null)
const minutesInfoLoading = ref(false)
let progressTimer = null
let progressStream = null
let sseFallback = false
let minutesInfoRequest = 0
let minutesInfoTimer = null

const selectedId = ref('')
const source = ref('post')
const speaker = ref('all')
const lowOnly = ref(false)
const query = ref('')
const saving = ref(false)
const rerunning = ref(false)
const helpOpen = ref(false)

const finalText = ref('')
const correctedText = ref('')
const timeStart = ref('00:00')
const timeEnd = ref('00:00')
const speakerPid = ref('')

/* 权限矩阵：主持人可改任意片段、可解锁、可纠正说话人；参会者只能改自己的片段。
 * 当前账号的 pid 与录音资产 / 片段 pid 同口径：memberIds 与 participants 按成员顺序一一对应 */
const isHostRole = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
const myPid = computed(() => {
  const m = meeting.value
  const uid = auth.user && auth.user.id
  if (!m || !uid || !Array.isArray(m.memberIds)) return ''
  const index = m.memberIds.indexOf(uid)
  if (index < 0) return ''
  const person = participants.value[index]
  return person && person.id ? person.id : ''
})
function canEditSeg(seg) {
  if (!seg) return false
  if (isHostRole.value) return true
  return Boolean(myPid.value) && seg.pid === myPid.value
}

/* ---------- 合流混音台（原「合流回放」并入后期工作台） ---------- */
const {
  mixHost,
  mixTracks,
  mixLoading,
  mixError,
  mixLoaded,
  mixTotal,
  mixFormat,
  exportingMix,
  mixFormatItems,
  playT,
  playing,
  mixDuration,
  duration,
  hasAudio,
  mixSummary,
  mixEmptyText,
  resetMix,
  reloadMix,
  loadMix,
  maybeAutoPlay,
  seekMix,
  scrubMixRatio,
  seekRulerRatio,
  togglePlay,
  skipBy,
  toggleTrackMute,
  changeTrackVolume,
  exportMix
} = useMixPlayer({ route, meetingId, meeting, durationSec, loading, isHostRole })

const scale = computed(() => CANVAS_W / duration.value)

const processingPercent = computed(() => {
  const raw =
    meeting.value && meeting.value.progress !== undefined && meeting.value.progress !== null
      ? meeting.value.progress
      : job.value
        ? job.value.progress
        : 0
  return Math.max(0, Math.min(100, Math.round(Number(raw) || 0)))
})

const processingStageText = computed(() => {
  const current = job.value && job.value.current
  if (!current) {
    if (isHostRole.value && postModel.value === null) return '当前设备还没有可用的会后识别模型，任务保持等待'
    return '等待主持人设备领取识别任务…'
  }
  const done = job.value.tracksDone || (meeting.value && meeting.value.doneTracks) || 0
  const total = job.value.tracksTotal || (meeting.value && meeting.value.totalTracks) || 0
  return `${asrStageLabel(current.stage)} ${current.progress}% · 已完成 ${done}/${total} 路`
})

const processingModelText = computed(() =>
  isHostRole.value && postModel.value ? `识别模型：${postModel.value.displayName}` : ''
)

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

const selected = computed(() => segments.value.find((item) => item.id === selectedId.value) || null)
const pending = computed(() => segments.value.filter((item) => isLow(item) && !item.final).length)
const transcriptStepHint = computed(() => {
  if (meeting.value && meeting.value.status === 'processing') return '字幕识别进行中'
  if (!segments.value.length) return hasAudio.value ? '录音可用 · 尚无字幕' : '暂无可校对内容'
  if (pending.value) return `${segments.value.length} 段字幕 · ${pending.value} 段待确认`
  return `${segments.value.length} 段字幕 · 可以继续复核`
})
const minutesStepHint = computed(() => {
  if (minutesInfoLoading.value) return '正在同步纪要状态'
  if (!minutesInfo.value) return '打开纪要页查看状态'
  const minutes = minutesInfo.value.minutes
  if (minutes && ['pending', 'running'].includes(minutes.status)) return '摘要生成中'
  if (minutesInfo.value.stale) return '字幕已更新 · 建议重新生成'
  if (minutes && minutes.status === 'ready') return '摘要、决议与待办已生成'
  if (minutes && minutes.status === 'failed') return '生成失败 · 可以重新尝试'
  if (!minutesInfo.value.hasText) return '暂无可用字幕内容'
  return '纪要尚未生成'
})
const minutesRoute = computed(() => ({
  path: `/meetings/${meetingId.value}`,
  query: { tab: 'minutes' }
}))
const confPct = computed(() =>
  selected.value && typeof selected.value.conf === 'number'
    ? Math.round(selected.value.conf * 100)
    : null
)
const confText = computed(() => (confPct.value === null ? '未知' : `${confPct.value}%`))
/* 定稿后的片段在服务端是 locked 状态，界面必须同步只读，避免白改一趟 */
const lockedSeg = computed(() => Boolean(selected.value && selected.value.locked))
const canEditSelected = computed(() => canEditSeg(selected.value))
const readonlySeg = computed(() => lockedSeg.value || !canEditSelected.value)
const denyReason = computed(() => {
  if (!selected.value) return ''
  if (isHostRole.value) return ''
  if (!canEditSelected.value) return '只能编辑自己的片段'
  if (lockedSeg.value) return '已定稿锁定，需主持人解锁后再修改'
  return ''
})
const rawText = computed(() => {
  if (!selected.value) return ''
  return source.value === 'post' ? selected.value.post : selected.value.realtime
})

/* 置信度可能缺失（识别器没给），缺失时不算低置信度，也不显示百分比 */
function isLow(seg) {
  return typeof seg.conf === 'number' && seg.conf < 0.85
}

const ticks = computed(() => {
  const list = []
  for (let t = 0; t <= duration.value; t += 300) list.push({ t, left: t * scale.value })
  return list
})

const speakerChips = computed(() => [
  { id: 'all', name: '全部', color: 'var(--color-accent)' },
  ...participants.value.map((item) => ({ id: item.id, name: item.name, color: item.c }))
])

const speakerOptions = computed(() =>
  participants.value.map((item) => ({ label: `${item.name} · ${item.role}`, value: item.id }))
)

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function visible(seg) {
  if (speaker.value !== 'all' && seg.pid !== speaker.value) return false
  if (lowOnly.value && !isLow(seg)) return false
  const keyword = query.value.trim()
  if (keyword && !`${seg.post}${seg.realtime}${seg.final || ''}`.includes(keyword)) return false
  return true
}

const visibleSegments = computed(() => segments.value.filter((seg) => visible(seg)))

/* ---------- 校对增强：撤销重做、多选与批量操作 ---------- */
const {
  multi,
  checked,
  batchBusy,
  checkedCount,
  canUndo,
  canRedo,
  stateOf,
  commitChanges,
  undo,
  redo,
  toggleMulti,
  toggleChecked,
  checkAllVisible,
  batchFinalize,
  batchUnlock
} = useTranscriptHistory({
  segments,
  visibleSegments,
  canEditSeg,
  isHostRole,
  onReload: () => load()
})

/* ---------- 专有词表 ---------- */
const {
  glossaryOpen,
  glossary,
  glossaryDraft,
  addGlossaryRule,
  removeGlossaryRule,
  applyGlossary
} = useGlossary({ visibleSegments, canEditSeg, stateOf, commitChanges })

/* ---------- 修订历史 ---------- */
const {
  revisionOpen,
  revisionLoading,
  revisions,
  openRevisions,
  restoreRevision
} = useRevisions({ selected, canEditSelected, isHostRole, segments, stateOf, commitChanges })

function selectSeg(id) {
  selectedId.value = id
  const seg = segments.value.find((item) => item.id === id)
  if (seg) seekMix(seg.start)
}

function parseTime(value) {
  const matched = String(value).trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!matched) return null
  return Number(matched[1]) * 60 + Number(matched[2])
}

function applyTime() {
  if (!selected.value) return
  const start = parseTime(timeStart.value)
  const end = parseTime(timeEnd.value)
  if (start === null || end === null || end <= start) {
    showToast({ message: '时间格式应为 mm:ss，且结束晚于开始', tone: 'warning' })
    return
  }
  persistTime(start, end)
}

/* 时间微调直接落库：时间轴、导出都按服务端的 start/end 计算 */
async function persistTime(start, end) {
  const seg = selected.value
  if (!seg) return
  if (!canEditSelected.value) {
    showToast({ message: '只能编辑自己的片段', tone: 'warning' })
    return
  }
  if (seg.locked) {
    showToast({ message: '这段已定稿锁定，需先解锁再改时间', tone: 'warning' })
    return
  }
  saving.value = true
  const result = await commitChanges('调整时间', [
    {
      id: seg.id,
      revision: seg.revision,
      fields: ['start', 'end'],
      before: stateOf(seg, ['start', 'end']),
      after: { start, end }
    }
  ])
  saving.value = false
  if (result && result.updated.length) {
    seekMix(start)
    showToast({ message: '时间已更新', tone: 'success' })
  }
}

async function saveSegment() {
  if (!selected.value) return
  if (!canEditSelected.value) {
    showToast({ message: '只能编辑自己的片段', tone: 'warning' })
    return
  }
  if (lockedSeg.value) {
    showToast({ message: '这段已定稿锁定，需先解锁再修改', tone: 'warning' })
    return
  }
  const text = finalText.value.trim()
  if (!text) {
    showToast({ message: '定稿内容不能为空，可直接使用自动校正结果', tone: 'warning' })
    return
  }
  const seg = selected.value
  saving.value = true
  const result = await commitChanges('定稿当前片段', [
    {
      id: seg.id,
      revision: seg.revision,
      fields: ['final', 'locked'],
      before: stateOf(seg, ['final', 'locked']),
      after: { final: text, locked: true }
    }
  ])
  saving.value = false
  if (result && result.updated.length) goNext()
}

/* 解锁：保留定稿内容，重新开放正文与时间编辑 */
async function unlockSegment() {
  const seg = selected.value
  if (!seg) return
  if (!isHostRole.value) {
    showToast({ message: '只有主持人可以解锁已定稿片段', tone: 'warning' })
    return
  }
  saving.value = true
  const result = await commitChanges('解锁当前片段', [
    {
      id: seg.id,
      revision: seg.revision,
      fields: ['locked'],
      before: stateOf(seg, ['locked']),
      after: { locked: false }
    }
  ])
  saving.value = false
  if (result && result.updated.length) {
    showToast({ message: '已解锁，可继续修改', tone: 'success' })
  }
}

/* ---------- 说话人纠错：改 pid，等于把整段挪到另一个人的音轨 ---------- */

async function changeSpeaker(pid) {
  const seg = selected.value
  const next = String(pid || '')
  if (!seg || !next || next === seg.pid) return
  if (!isHostRole.value) {
    speakerPid.value = seg.pid || ''
    showToast({ message: '只有主持人可以纠正说话人', tone: 'warning' })
    return
  }
  if (seg.locked) {
    speakerPid.value = seg.pid
    showToast({ message: '这段已定稿锁定，需先解锁再改说话人', tone: 'warning' })
    return
  }
  await commitChanges('纠正说话人', [
    {
      id: seg.id,
      revision: seg.revision,
      fields: ['pid'],
      before: stateOf(seg, ['pid']),
      after: { pid: next }
    }
  ])
}

/* ---------- 快捷键 ---------- */

function isTyping(target) {
  if (!target) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable)
}

function onKeydown(e) {
  /* 弹窗打开时交给弹窗自己处理，避免快捷键误改数据 */
  if (revisionOpen.value || glossaryOpen.value || helpOpen.value) return
  const typing = isTyping(e.target)
  const interactive =
    typing || Boolean(e.target && e.target.closest && e.target.closest('button, a, .fp-select, .fp-segmented'))
  const mod = e.ctrlKey || e.metaKey

  /* 保存不受输入框限制：正在改写正文时也能直接定稿 */
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault()
    if (selected.value && !multi.value) saveSegment()
    return
  }
  if (mod && !typing && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    if (e.shiftKey) redo()
    else undo()
    return
  }
  if (interactive) return
  if (e.key === ' ' || e.code === 'Space') {
    e.preventDefault()
    togglePlay()
    return
  }
  if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
    e.preventDefault()
    goNext()
    return
  }
  if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
    e.preventDefault()
    goPrev()
    return
  }
  if (e.key === 'Enter') {
    if (selected.value && !lockedSeg.value && !multi.value) {
      e.preventDefault()
      saveSegment()
    }
    return
  }
  if (e.key === 'Escape') {
    if (multi.value) {
      multi.value = false
      checked.value = []
    }
    return
  }
  if (e.key === '?') {
    e.preventDefault()
    helpOpen.value = true
  }
}

/* 切到下一段 / 上一段：键盘 J、K 与方向键也走这两个函数 */
function goNext() {
  const index = segments.value.findIndex((item) => item.id === selectedId.value)
  const next = segments.value[index + 1]
  if (next) selectSeg(next.id)
  else showToast({ message: '已经是最后一段', tone: 'info' })
}

/* 带着选中片段去导出页，「仅当前段」才有确定的对象 */
function toExport() {
  router.push({
    path: `/meetings/${route.params.id}/export`,
    query: selectedId.value ? { segment: selectedId.value } : {}
  })
}

function toMinutes() {
  if (!meetingId.value) return
  router.push(minutesRoute.value)
}

function goPrev() {
  const index = segments.value.findIndex((item) => item.id === selectedId.value)
  const prev = segments.value[index - 1]
  if (prev) selectSeg(prev.id)
  else showToast({ message: '已经是第一段', tone: 'info' })
}

async function rerun() {
  if (!meetingId.value) return
  rerunning.value = true
  try {
    const data = await API.rerunAsr(meetingId.value)
    if (meeting.value) {
      meeting.value = { ...meeting.value, status: 'processing', progress: 0, doneTracks: 0, totalTracks: data.queued }
    }
    job.value = { status: 'queued', progress: 0, tracksDone: 0, tracksTotal: data.queued, current: null, tracks: [] }
    checkPostModel()
    openProcessingStream()
    showToast({
      message: `重识别任务已排队：${data.queued} 路音轨，完成后会通知`,
      tone: 'success'
    })
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    rerunning.value = false
  }
}

async function checkPostModel() {
  /* 会后识别只在主持人设备上跑；参会者端无需检查本机模型 */
  if (!isHostRole.value || !window.voxnote || !window.voxnote.asr || !window.voxnote.asr.modelStatus) {
    postModel.value = undefined
    return
  }
  const status = await window.voxnote.asr.modelStatus().catch(() => null)
  postModel.value = effectivePostModel(status)
}

/* 补拉一次详情快照（SSE 建连瞬间或断线重连后使用）；返回是否已离开 processing */
async function refreshProcessingSnapshot() {
  try {
    const data = await API.fetchMeetingDetail(meetingId.value)
    if (meeting.value) meeting.value = { ...meeting.value, ...data.meeting }
    job.value = data.job || null
    checkPostModel()
    return !data.meeting || data.meeting.status !== 'processing'
  } catch (e) {
    return false
  }
}

function closeProcessingStream() {
  if (progressStream) {
    progressStream.close()
    progressStream = null
  }
  sseFallback = false
  if (progressTimer) {
    window.clearTimeout(progressTimer)
    progressTimer = null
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
  if (nextStatus !== 'processing') {
    closeProcessingStream()
    load()
  }
}

function scheduleProcessingFallback() {
  if (progressTimer) window.clearTimeout(progressTimer)
  if (!meeting.value || meeting.value.status !== 'processing') return
  progressTimer = window.setTimeout(async () => {
    progressTimer = null
    const finished = await refreshProcessingSnapshot()
    if (finished) {
      closeProcessingStream()
      await load()
      return
    }
    if (sseFallback) scheduleProcessingFallback()
  }, 1500)
}

function openProcessingStream() {
  if (progressStream || sseFallback) return
  if (!meeting.value || meeting.value.status !== 'processing') return
  const stream = openMeetingEventStream(meeting.value.id, {
    onOpen: () => {
      refreshProcessingSnapshot().then((finished) => {
        if (finished && meeting.value) {
          closeProcessingStream()
          load()
        }
      })
    },
    onAsr: handleAsrEvent,
    onError: (state) => {
      /* 连接彻底关闭（如登录失效）时退回轮询；普通断线 EventSource 会自动重连 */
      if (state === 2) {
        if (progressStream) {
          progressStream.close()
          progressStream = null
        }
        sseFallback = true
        scheduleProcessingFallback()
      }
    }
  })
  if (stream) {
    progressStream = stream
    return
  }
  sseFallback = true
  scheduleProcessingFallback()
}

async function load() {
  loading.value = true
  error.value = ''
  const id = String(route.params.id || '')
  if (!id) {
    loading.value = false
    error.value = '缺少会议 ID，请从会议详情进入'
    return
  }
  meetingId.value = id
  activeMeeting.set(id)
  minutesInfo.value = null
  window.clearTimeout(minutesInfoTimer)
  refreshMinutesInfo(id)
  /* 时间轴与合流音轨并行加载：字幕先出来可先校对，音轨就绪后即可试听 */
  resetMix()
  playT.value = 0
  loadMix(id)
  try {
    const data = await API.fetchTimeline(meetingId.value, 'post')
    meeting.value = data.meeting
    job.value = data.job || null
    if (data.meeting && data.meeting.status === 'processing') {
      checkPostModel()
      openProcessingStream()
    } else {
      closeProcessingStream()
      postModel.value = undefined
    }
    participants.value = data.participants || []
    /* 服务端字段是 confidence/realtime/post，界面用 conf/realtime/post，这里统一口径 */
    segments.value = (data.segments || []).map((item) => ({
      ...item,
      conf: typeof item.confidence === 'number' ? item.confidence : null,
      realtime: item.realtime || '',
      post: item.post || item.final || '',
      final: item.final || '',
      locked: Boolean(item.locked),
      revision: item.revision || 1
    }))
    durationSec.value = data.durationSec || (data.meeting && data.meeting.durationSec) || 0
    /* 从搜索或章节跳转过来时带 segment / t：优先选中指定片段，其次定位到该时间点所在片段 */
    const wanted = String(route.query.segment || '')
    const atSec = Number(route.query.t)
    let target = wanted ? segments.value.find((item) => item.id === wanted) : null
    if (!target && Number.isFinite(atSec) && atSec > 0) {
      const before = segments.value.filter((item) => item.start <= atSec + 0.5)
      target = before[before.length - 1] || segments.value[0]
    }
    const first = target || segments.value.find((item) => isLow(item)) || segments.value[0]
    selectedId.value = first ? first.id : ''
    if (Number.isFinite(atSec) && atSec > 0) seekMix(atSec)
  } catch (e) {
    error.value = e.message
    meeting.value = null
    participants.value = []
    segments.value = []
    resetMix()
  } finally {
    loading.value = false
    maybeAutoPlay()
  }
}

/* ---------- 子组件回写 ---------- */

function onMixFormat(value) {
  mixFormat.value = value
}

function onSpeaker(value) {
  speaker.value = value
}

function onQuery(value) {
  query.value = value
}

function onLowOnly(value) {
  lowOnly.value = value
}

function onSource(value) {
  source.value = value
}

function onCorrectedText(value) {
  correctedText.value = value
}

function onFinalText(value) {
  finalText.value = value
}

function onTimeStart(value) {
  timeStart.value = value
}

function onTimeEnd(value) {
  timeEnd.value = value
}

function onGlossaryVisible(value) {
  glossaryOpen.value = value
}

function onGlossaryDraft(value) {
  glossaryDraft.value = value
}

function onRevisionVisible(value) {
  revisionOpen.value = value
}

function onHelpVisible(value) {
  helpOpen.value = value
}

function openGlossary() {
  glossaryOpen.value = true
}

function openHelp() {
  helpOpen.value = true
}

function clearChecked() {
  checked.value = []
}

function onTrackVolume(track, value) {
  track.volume = value
  changeTrackVolume(track)
}

async function refreshMinutesInfo(id = meetingId.value) {
  if (!id) return
  const requestId = ++minutesInfoRequest
  minutesInfoLoading.value = true
  try {
    const data = await API.fetchMinutes(id)
    if (requestId !== minutesInfoRequest || meetingId.value !== id) return
    minutesInfo.value = data
  } catch (e) {
    if (requestId === minutesInfoRequest && meetingId.value === id) minutesInfo.value = null
  } finally {
    if (requestId === minutesInfoRequest && meetingId.value === id) minutesInfoLoading.value = false
  }
}

watch(
  selectedId,
  () => {
    if (!selected.value) return
    finalText.value = selected.value.final || selected.value.post
    correctedText.value = selected.value.post
    timeStart.value = fmtTime(selected.value.start)
    timeEnd.value = fmtTime(selected.value.end)
    speakerPid.value = selected.value.pid || ''
  },
  { immediate: true }
)

watch(
  () => segments.value.map((item) => `${item.id}:${item.revision}`).join('|'),
  (next, previous) => {
    if (!previous || next === previous || loading.value) return
    window.clearTimeout(minutesInfoTimer)
    minutesInfoTimer = window.setTimeout(() => refreshMinutesInfo(), 450)
  }
)

watch(
  () => route.params.id,
  load
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  load()
})

onBeforeUnmount(() => {
  closeProcessingStream()
  minutesInfoRequest += 1
  window.clearTimeout(minutesInfoTimer)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <RouterLink :to="`/meetings/${route.params.id}`" class="back-link">
    <Icon name="chevron-left" :size="14" />会议详情
  </RouterLink>

  <PageHeader
    eyebrow="会后校对"
    title="后期工作台"
    :sub="meeting ? `${meeting.title} · 合流试听 · 字幕校对 · 导出` : ''"
  >
    <template #actions>
      <FpButton
        variant="glass"
        :loading="rerunning"
        :disabled="!meetingId || !hasAudio || meeting?.status === 'processing'"
        @click="rerun"
      >
        <Icon name="refresh-cw" :size="16" />重新生成字幕
      </FpButton>
      <FpButton
        variant="primary"
        :disabled="!meetingId"
        @click="toExport"
      >
        导出<Icon name="chevron-right" :size="16" />
      </FpButton>
    </template>
  </PageHeader>

  <div ref="mixHost" class="mix-audio-host" aria-hidden="true" />

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在加载时间轴…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>时间轴加载失败</strong>
    <span>{{ error }}</span>
    <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
  </div>

  <template v-else>
    <section class="post-flow reveal" aria-label="会后处理步骤">
      <div class="post-flow-intro">
        <strong>会后处理</strong>
        <span>沿着步骤整理这场会议</span>
      </div>
      <div class="post-flow-steps">
        <div class="post-flow-step current" aria-current="step">
          <span class="post-flow-index">01</span>
          <span class="post-flow-copy">
            <strong>字幕校对</strong>
            <small>{{ transcriptStepHint }}</small>
          </span>
          <span class="post-flow-state">当前</span>
        </div>
        <Icon class="post-flow-arrow" name="chevron-right" :size="15" />
        <button type="button" class="post-flow-step" @click="toMinutes">
          <span class="post-flow-index">02</span>
          <span class="post-flow-copy">
            <strong>复核纪要</strong>
            <small>{{ minutesStepHint }}</small>
          </span>
          <Icon class="post-flow-link" name="chevron-right" :size="14" />
        </button>
        <Icon class="post-flow-arrow" name="chevron-right" :size="15" />
        <button type="button" class="post-flow-step" @click="toExport">
          <span class="post-flow-index">03</span>
          <span class="post-flow-copy">
            <strong>导出成果</strong>
            <small>选择字幕与音频格式</small>
          </span>
          <Icon class="post-flow-link" name="chevron-right" :size="14" />
        </button>
      </div>
    </section>

    <div v-if="meeting.status === 'processing'" class="tl-processing reveal">
      <div class="tl-processing-head">
        <span class="tl-processing-title"><span class="spinner sm" />会后识别进行中</span>
        <strong>{{ processingPercent }}%</strong>
      </div>
      <FpProgress :value="processingPercent" :stroke-width="6" :show-info="false" />
      <div class="detail-progress-meta">
        <span>{{ processingStageText }}</span>
        <span v-if="processingEtaText" class="detail-eta">{{ processingEtaText }}</span>
        <span v-if="processingModelText">{{ processingModelText }}</span>
        <span>识别完成后会自动刷新字幕，也可以先离开此页面</span>
      </div>
      <div v-if="isHostRole && postModel === null" class="detail-model-warn">
        <Icon name="alert-triangle" :size="14" />
        <span>当前设备未安装会后识别模型，任务保持等待；到设置里下载模型后会自动继续。</span>
        <FpButton size="sm" variant="glass" @click="router.push('/settings')">去设置下载模型</FpButton>
      </div>
    </div>

    <MixPlayer
      :has-audio="hasAudio"
      :mix-summary="mixSummary"
      :mix-empty-text="mixEmptyText"
      :mix-format="mixFormat"
      :mix-format-items="mixFormatItems"
      :exporting-mix="exportingMix"
      :is-host-role="isHostRole"
      :meeting-status="meeting.status"
      :mix-loading="mixLoading"
      :mix-loaded="mixLoaded"
      :mix-total="mixTotal"
      :mix-error="mixError"
      :mix-tracks="mixTracks"
      :playing="playing"
      :play-t="playT"
      :mix-duration="mixDuration"
      :duration="duration"
      @update:mix-format="onMixFormat"
      @toggle-play="togglePlay"
      @skip="skipBy"
      @scrub="scrubMixRatio"
      @reload="reloadMix"
      @export="exportMix"
      @toggle-mute="toggleTrackMute"
      @track-volume="onTrackVolume"
    />

    <WaveToolbar
      v-if="segments.length"
      :speaker-chips="speakerChips"
      :speaker="speaker"
      :query="query"
      :low-only="lowOnly"
      :multi="multi"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :batch-busy="batchBusy"
      :playing="playing"
      :play-t="playT"
      @update:speaker="onSpeaker"
      @update:query="onQuery"
      @update:low-only="onLowOnly"
      @toggle-multi="toggleMulti"
      @undo="undo"
      @redo="redo"
      @open-glossary="openGlossary"
      @open-help="openHelp"
      @toggle-play="togglePlay"
    />

    <BatchBar
      v-if="multi && segments.length"
      :checked-count="checkedCount"
      :batch-busy="batchBusy"
      :is-host-role="isHostRole"
      @check-all="checkAllVisible"
      @clear="clearChecked"
      @finalize="batchFinalize"
      @unlock="batchUnlock"
    />

    <div v-if="segments.length" class="tl-wrap">
      <Waveline
        :participants="participants"
        :visible-segments="visibleSegments"
        :speaker="speaker"
        :selected-id="selectedId"
        :checked="checked"
        :multi="multi"
        :ticks="ticks"
        :duration="duration"
        :canvas-width="CANVAS_W"
        :scale="scale"
        :play-t="playT"
        @select="selectSeg"
        @toggle-check="toggleChecked"
        @seek-ruler="seekRulerRatio"
      />

      <TranscriptEditor
        :selected="selected"
        :participants="participants"
        :is-host-role="isHostRole"
        :can-edit-selected="canEditSelected"
        :readonly-seg="readonlySeg"
        :locked-seg="lockedSeg"
        :deny-reason="denyReason"
        :conf-pct="confPct"
        :conf-text="confText"
        :speaker-pid="speakerPid"
        :speaker-options="speakerOptions"
        :source="source"
        :raw-text="rawText"
        :corrected-text="correctedText"
        :final-text="finalText"
        :time-start="timeStart"
        :time-end="timeEnd"
        :saving="saving"
        @update:source="onSource"
        @update:corrected-text="onCorrectedText"
        @update:final-text="onFinalText"
        @update:time-start="onTimeStart"
        @update:time-end="onTimeEnd"
        @change-speaker="changeSpeaker"
        @apply-time="applyTime"
        @save="saveSegment"
        @unlock="unlockSegment"
        @prev="goPrev"
        @next="goNext"
        @open-revisions="openRevisions"
      />
    </div>

    <section v-else class="tl-empty-state" role="status">
      <span class="tl-empty-icon"><Icon name="captions" :size="21" /></span>
      <div class="tl-empty-copy">
        <h2>{{ meeting.status === 'processing' ? '字幕正在生成' : '暂无字幕片段' }}</h2>
        <p v-if="meeting.status === 'processing'">
          识别完成后，参会者音轨和字幕段会显示在这里；你可以先离开此页，完成后页面会自动刷新。
        </p>
        <p v-else-if="hasAudio">
          当前已有录音，可以使用右上角的“重新生成字幕”填充时间轴，再校对发言人和文本。
        </p>
        <p v-else>
          当前会议没有可回放的录音，暂时无法生成校对时间轴。你仍可查看会议详情和导出会议信息。
        </p>
      </div>
    </section>
  </template>

  <GlossaryDialog
    :visible="glossaryOpen"
    :glossary="glossary"
    :draft="glossaryDraft"
    :batch-busy="batchBusy"
    @update:visible="onGlossaryVisible"
    @update:draft="onGlossaryDraft"
    @add="addGlossaryRule"
    @remove="removeGlossaryRule"
    @apply="applyGlossary"
  />

  <RevisionDialog
    :visible="revisionOpen"
    :revision-loading="revisionLoading"
    :revisions="revisions"
    :batch-busy="batchBusy"
    :can-edit-selected="canEditSelected"
    :locked-seg="lockedSeg"
    :is-host-role="isHostRole"
    :participants="participants"
    @update:visible="onRevisionVisible"
    @restore="restoreRevision"
  />

  <ShortcutHelpDialog :visible="helpOpen" @update:visible="onHelpVisible" />
</template>

<style scoped>
.mix-audio-host { position: absolute; width: 0; height: 0; overflow: hidden; opacity: 0; pointer-events: none; }
</style>
