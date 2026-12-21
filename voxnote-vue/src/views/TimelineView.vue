<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { auth } from '../data/auth'
import { activeMeeting } from '../data/session'
import { fmtDuration } from '../utils/meeting'
import { asrStageLabel, effectivePostModel, formatEta } from '../utils/asr'
import { openMeetingEventStream } from '../data/asrSse'
import { createMixPlayer } from '../data/mixPlayer'

const route = useRoute()
const router = useRouter()

const CANVAS_W = 1720

const meetingId = ref('')
const meeting = ref(null)
const participants = ref([])
const segments = ref([])
const durationSec = ref(0)
/* 合流混音的总时长：与会议时长取较大值，保证时间轴和播放进度尺始终对得上 */
const mixDuration = ref(0)
const loading = ref(true)
const error = ref('')
/* 识别中的任务快照与当前设备会后模型（processing 时用 SSE 推送进度，不支持时退回轮询） */
const job = ref(null)
const postModel = ref(undefined)
let progressTimer = null
let progressStream = null
let sseFallback = false

const selectedId = ref('')
const source = ref('post')
const speaker = ref('all')
const lowOnly = ref(false)
const query = ref('')
const playT = ref(0)
const playing = ref(false)
const saving = ref(false)
const rerunning = ref(false)

/* ---------- 合流混音台（原「合流回放」并入后期工作台） ----------
 * 每个录音分片对应一个 <audio>，按服务端 offsetMs 对齐到同一条时间轴；
 * 试听、时间轴上的光标、片段点击定位共用同一份播放进度 playT。 */
const mixHost = ref(null)
const mixTracks = ref([])
const mixLoading = ref(false)
const mixError = ref('')
const mixLoaded = ref(0)
const mixTotal = ref(0)
const mixFormat = ref('mp4')
const exportingMix = ref(false)
const mixFormatItems = [
  { label: 'MP4', value: 'mp4' },
  { label: 'MKV', value: 'mkv' }
]
try {
  const savedMixFormat = localStorage.getItem('voxnote-mix-format')
  if (savedMixFormat === 'mp4' || savedMixFormat === 'mkv') mixFormat.value = savedMixFormat
} catch (e) {
  /* 隐私模式下用默认 MP4 */
}
watch(mixFormat, (value) => {
  try {
    localStorage.setItem('voxnote-mix-format', value)
  } catch (e) {
    /* 忽略 */
  }
})
let player = createMixPlayer()
let mixRaf = 0
let mixToken = 0
let autoPlayTried = false
const hasAudio = computed(() => mixTracks.value.some((track) => track.segments.length))
const mixSummary = computed(() => {
  if (!hasAudio.value) return ''
  return `${mixTracks.value.length} 路音轨 · ${fmtDuration(mixDuration.value || duration.value)} · 按录制偏移对齐，可逐人静音或调音量`
})
const mixEmptyText = computed(() => {
  const m = meeting.value
  if (!m) return '没有可回放的录音'
  if (m.status === 'expired') return '这场会议的录音已按保留策略清理，仍可继续校对字幕与导出文稿'
  if (m.status === 'scheduled') return '会议还没开始，暂无录音'
  if (mixTracks.value.length && !hasAudio.value) return '录音文件暂时读不出来，可能是上传未完成，请稍后重试'
  if (m.status === 'live') return '会议进行中，录音上传后即可在这里合流试听'
  return '这场会议没有可回放的录音（主持人未开启录音或分片尚未上传），仍可继续校对字幕与导出文稿'
})

/* ---------- 校对增强（P1-6）：多选、撤销重做、说话人、词表、修订历史 ---------- */
const GLOSSARY_KEY = 'voxnote-glossary'
const multi = ref(false)
const checked = ref([])
const historyStack = ref([])
const redoStack = ref([])
const batchBusy = ref(false)
const speakerPid = ref('')
const glossaryOpen = ref(false)
const glossary = ref(loadGlossary())
const glossaryDraft = ref({ from: '', to: '' })
const revisionOpen = ref(false)
const revisionLoading = ref(false)
const revisions = ref([])
const helpOpen = ref(false)

const finalText = ref('')
const correctedText = ref('')
const timeStart = ref('00:00')
const timeEnd = ref('00:00')

const sourceItems = [
  { label: '会后识别', value: 'post' },
  { label: '实时识别', value: 'realtime' }
]

const duration = computed(() => Math.max(durationSec.value, mixDuration.value) || 1)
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
const confPct = computed(() =>
  selected.value && typeof selected.value.conf === 'number'
    ? Math.round(selected.value.conf * 100)
    : null
)
const confText = computed(() => (confPct.value === null ? '未知' : `${confPct.value}%`))
/* 定稿后的片段在服务端是 locked 状态，界面必须同步只读，避免白改一趟 */
const lockedSeg = computed(() => Boolean(selected.value && selected.value.locked))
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
const visibleSegments = computed(() => segments.value.filter((seg) => visible(seg)))
const checkedSegments = computed(() => segments.value.filter((seg) => checked.value.includes(seg.id)))
const checkedCount = computed(() => checked.value.length)
const canUndo = computed(() => historyStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pById(id) {
  return (
    participants.value.find((item) => item.id === id) ||
    participants.value[0] || { id: '', name: '未知', role: '', c: '#8E8E93', avatar: '' }
  )
}

function visible(seg) {
  if (speaker.value !== 'all' && seg.pid !== speaker.value) return false
  if (lowOnly.value && !isLow(seg)) return false
  const keyword = query.value.trim()
  if (keyword && !`${seg.post}${seg.realtime}${seg.final || ''}`.includes(keyword)) return false
  return true
}

function segsOf(pid) {
  return segments.value.filter((seg) => seg.pid === pid && visible(seg))
}

function segStyle(seg) {
  return {
    '--c': pById(seg.pid).c,
    left: `${seg.start * scale.value}px`,
    width: `${Math.max(22, (seg.end - seg.start) * scale.value)}px`
  }
}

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

/* 把服务端回传的字段写回本地片段，保持 revision / locked / pid 一致 */
function applySaved(seg, data) {
  if (!seg || !data) return
  if (typeof data.final === 'string') seg.final = data.final
  if (typeof data.revision === 'number') seg.revision = data.revision
  if (typeof data.start === 'number') seg.start = data.start
  if (typeof data.end === 'number') seg.end = data.end
  if (typeof data.locked === 'boolean') seg.locked = data.locked
  if (typeof data.pid === 'string') seg.pid = data.pid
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

/* ---------- 校对增强：批量提交、撤销重做 ---------- */

/* 片段里参与撤销/修订的字段快照 */
function stateOf(seg, fields) {
  const state = {}
  fields.forEach((key) => {
    if (key === 'final') {
      state.final = seg.final || ''
      state.post = seg.post || ''
    } else if (key === 'locked') state.locked = Boolean(seg.locked)
    else if (key === 'pid') state.pid = seg.pid || ''
    else if (key === 'start') state.start = seg.start
    else if (key === 'end') state.end = seg.end
  })
  return state
}

/* 快照 → 接口条目；撤销定稿时没有旧正文就退回识别原文，避免提交空文本 */
function itemFromState(id, fields, state, revision) {
  const item = { id }
  if (typeof revision === 'number') item.revision = revision
  if (fields.includes('final')) {
    const text = (state.final || state.post || '').trim()
    if (text) item.finalText = text
  }
  if (fields.includes('locked')) {
    if (state.locked === false) item.locked = false
    else if (!item.finalText) item.locked = true
  }
  if (fields.includes('pid') && state.pid) item.pid = state.pid
  if (fields.includes('start') && typeof state.start === 'number') {
    item.start = state.start
    item.end = state.end
  }
  return item
}

/* 统一提交：一次批量请求 + 一条撤销记录；失败条目只提示不中断 */
async function commitChanges(label, changes) {
  if (!changes.length) {
    showToast({ message: '没有需要更新的片段', tone: 'info' })
    return null
  }
  const items = changes.map((row) => itemFromState(row.id, row.fields, row.after, row.revision))
  const entries = changes.map((row) => ({
    id: row.id,
    fields: row.fields,
    before: row.before,
    after: row.after
  }))
  batchBusy.value = true
  try {
    const data = await API.saveSegmentsBatch(items)
    const updated = data.updated || []
    updated.forEach((row) => {
      const seg = segments.value.find((item) => item.id === row.id)
      if (seg) applySaved(seg, row)
    })
    if (updated.length) {
      historyStack.value.push({ label, entries })
      redoStack.value = []
    }
    const skipped = data.skipped || []
    if (skipped.length) {
      showToast({
        message: `${label}：成功 ${updated.length} 段，失败 ${skipped.length} 段（${skipped[0].message}）`,
        tone: 'warning'
      })
      /* 冲突或已锁定：拉一次服务端最新数据，避免界面继续基于旧版本改 */
      if (skipped.some((item) => item.code === 40901 || item.code === 40902)) load()
    } else {
      showToast({ message: `${label}：共 ${updated.length} 段`, tone: 'success' })
    }
    return { updated, skipped }
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
    return null
  } finally {
    batchBusy.value = false
  }
}

/* 撤销：把记录里的「改前」快照回写；redo 反向再做一遍 */
async function undo() {
  const entry = historyStack.value.pop()
  if (!entry) {
    showToast({ message: '没有可撤销的操作', tone: 'info' })
    return
  }
  const items = entry.entries.map((row) => {
    const seg = segments.value.find((item) => item.id === row.id)
    return itemFromState(row.id, row.fields, row.before, seg ? seg.revision : undefined)
  })
  batchBusy.value = true
  try {
    const data = await API.saveSegmentsBatch(items)
    const updated = data.updated || []
    updated.forEach((row) => {
      const seg = segments.value.find((item) => item.id === row.id)
      if (seg) applySaved(seg, row)
    })
    if (updated.length) redoStack.value.push(entry)
    const skipped = data.skipped || []
    if (skipped.length) {
      showToast({ message: `撤销失败 ${skipped.length} 段：${skipped[0].message}`, tone: 'warning' })
      load()
    } else {
      showToast({ message: `已撤销：${entry.label}`, tone: 'success' })
    }
  } catch (e) {
    historyStack.value.push(entry)
    showToast({ message: e.message, tone: 'error' })
  } finally {
    batchBusy.value = false
  }
}

async function redo() {
  const entry = redoStack.value.pop()
  if (!entry) {
    showToast({ message: '没有可重做的操作', tone: 'info' })
    return
  }
  const items = entry.entries.map((row) => {
    const seg = segments.value.find((item) => item.id === row.id)
    return itemFromState(row.id, row.fields, row.after, seg ? seg.revision : undefined)
  })
  batchBusy.value = true
  try {
    const data = await API.saveSegmentsBatch(items)
    const updated = data.updated || []
    updated.forEach((row) => {
      const seg = segments.value.find((item) => item.id === row.id)
      if (seg) applySaved(seg, row)
    })
    if (updated.length) historyStack.value.push(entry)
    const skipped = data.skipped || []
    if (skipped.length) {
      showToast({ message: `重做失败 ${skipped.length} 段：${skipped[0].message}`, tone: 'warning' })
      load()
    } else {
      showToast({ message: `已重做：${entry.label}`, tone: 'success' })
    }
  } catch (e) {
    redoStack.value.push(entry)
    showToast({ message: e.message, tone: 'error' })
  } finally {
    batchBusy.value = false
  }
}

/* ---------- 多选与批量操作 ---------- */

function toggleMulti() {
  multi.value = !multi.value
  if (!multi.value) checked.value = []
}

function toggleChecked(id) {
  if (checked.value.includes(id)) checked.value = checked.value.filter((item) => item !== id)
  else checked.value = [...checked.value, id]
}

/* 全选当前筛选范围（说话人 / 低置信度 / 搜索词都算） */
function checkAllVisible() {
  const ids = visibleSegments.value.map((seg) => seg.id)
  const all = ids.every((id) => checked.value.includes(id))
  checked.value = all ? checked.value.filter((id) => !ids.includes(id)) : Array.from(new Set([...checked.value, ...ids]))
}

async function batchFinalize() {
  const changes = checkedSegments.value
    .filter((seg) => !seg.locked && canEditSeg(seg))
    .map((seg) => {
      const text = (seg.final || seg.post || '').trim()
      if (!text) return null
      return {
        id: seg.id,
        revision: seg.revision,
        fields: ['final', 'locked'],
        before: stateOf(seg, ['final', 'locked']),
        after: { final: text, locked: true }
      }
    })
    .filter(Boolean)
  if (!changes.length) {
    showToast({ message: '选中的片段都已定稿，或没有可定稿的正文', tone: 'info' })
    return
  }
  const result = await commitChanges(`批量定稿 ${changes.length} 段`, changes)
  if (result && result.updated.length) {
    checked.value = []
    multi.value = false
  }
}

async function batchUnlock() {
  if (!isHostRole.value) {
    showToast({ message: '只有主持人可以解锁已定稿片段', tone: 'warning' })
    return
  }
  const changes = checkedSegments.value
    .filter((seg) => seg.locked)
    .map((seg) => ({
      id: seg.id,
      revision: seg.revision,
      fields: ['locked'],
      before: stateOf(seg, ['locked']),
      after: { locked: false }
    }))
  if (!changes.length) {
    showToast({ message: '选中的片段都不是锁定状态', tone: 'info' })
    return
  }
  const result = await commitChanges(`批量解锁 ${changes.length} 段`, changes)
  if (result && result.updated.length) checked.value = []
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

/* ---------- 专有词表：本地保存规则，批量替换当前筛选范围 ---------- */

function loadGlossary() {
  try {
    const raw = localStorage.getItem(GLOSSARY_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list)
      ? list.filter((item) => item && typeof item.from === 'string' && item.from)
      : []
  } catch (e) {
    return []
  }
}

function persistGlossary() {
  try {
    localStorage.setItem(GLOSSARY_KEY, JSON.stringify(glossary.value))
  } catch (e) {
    /* 隐私模式下写不进去，词表只在本次会话生效 */
  }
}

function addGlossaryRule() {
  const from = glossaryDraft.value.from.trim()
  const to = glossaryDraft.value.to.trim()
  if (!from || !to) {
    showToast({ message: '错误词和正确词都要填', tone: 'warning' })
    return
  }
  if (glossary.value.some((item) => item.from === from)) {
    showToast({ message: '这条规则已存在', tone: 'warning' })
    return
  }
  glossary.value = [...glossary.value, { from, to }]
  glossaryDraft.value = { from: '', to: '' }
  persistGlossary()
}

function removeGlossaryRule(index) {
  glossary.value = glossary.value.filter((_, item) => item !== index)
  persistGlossary()
}

function replaceByGlossary(text) {
  let out = String(text || '')
  glossary.value.forEach((rule) => {
    out = out.split(rule.from).join(rule.to)
  })
  return out
}

async function applyGlossary() {
  if (!glossary.value.length) {
    showToast({ message: '词表还是空的，先加一条规则', tone: 'warning' })
    return
  }
  const changes = []
  let lockedCount = 0
  visibleSegments.value.forEach((seg) => {
    /* 参会者只替换自己的片段，其余交给主持人处理 */
    if (!canEditSeg(seg)) return
    if (seg.locked) {
      lockedCount += 1
      return
    }
    const base = seg.final || seg.post || ''
    const next = replaceByGlossary(base)
    if (next && next !== base) {
      changes.push({
        id: seg.id,
        revision: seg.revision,
        fields: ['final', 'locked'],
        before: stateOf(seg, ['final', 'locked']),
        after: { final: next, locked: false }
      })
    }
  })
  if (!changes.length) {
    showToast({
      message: lockedCount
        ? `当前范围没有可替换的未锁定片段（${lockedCount} 段已锁定）`
        : '当前范围没有命中词表的片段',
      tone: 'info'
    })
    return
  }
  const result = await commitChanges(`应用词表 ${changes.length} 段`, changes)
  if (result) {
    glossaryOpen.value = false
    if (lockedCount) {
      showToast({ message: `${lockedCount} 段已锁定，未自动替换`, tone: 'info' })
    }
  }
}

/* ---------- 修订历史 ---------- */

async function openRevisions() {
  if (!selected.value) return
  revisionOpen.value = true
  revisionLoading.value = true
  revisions.value = []
  try {
    const list = await API.fetchSegmentRevisions(selected.value.id)
    revisions.value = Array.isArray(list) ? list : []
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    revisionLoading.value = false
  }
}

function fmtWhen(ts) {
  const date = new Date(Number(ts) || 0)
  if (!Number.isFinite(date.getTime())) return ''
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(
    date.getHours()
  ).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function revLabel(key) {
  return { final: '定稿正文', start: '开始时间', end: '结束时间', locked: '锁定', pid: '说话人' }[key] || key
}

function revValue(rev, key) {
  const value = rev.after ? rev.after[key] : null
  if (key === 'locked') return value ? '已锁定' : '未锁定'
  if (key === 'pid') return value ? pById(String(value)).name : '—'
  if (key === 'start' || key === 'end') return fmtTime(Number(value) || 0)
  if (key === 'final') return String(value || '') || '—'
  return String(value === null || value === undefined ? '' : value) || '—'
}

function revFields(rev) {
  return Object.keys(rev.after || {})
}

/* 恢复某次修订：先把锁定解开，再整体回写该版本的字段，同样进撤销栈 */
async function restoreRevision(rev) {
  const seg = selected.value
  if (!seg || !rev) return
  if (!canEditSelected.value) {
    showToast({ message: '只能编辑自己的片段', tone: 'warning' })
    return
  }
  if (seg.locked && !isHostRole.value) {
    showToast({ message: '只有主持人可以解锁已定稿片段', tone: 'warning' })
    return
  }
  const target = rev.after || {}
  if (seg.locked && typeof target.final === 'string' && target.final !== (seg.final || '')) {
    await commitChanges('解锁以恢复修订', [
      {
        id: seg.id,
        revision: seg.revision,
        fields: ['locked'],
        before: stateOf(seg, ['locked']),
        after: { locked: false }
      }
    ])
  }
  const current = segments.value.find((item) => item.id === seg.id) || seg
  const fields = ['final', 'locked', 'pid', 'start', 'end']
  const before = stateOf(current, fields)
  const after = { ...before, ...target }
  const result = await commitChanges(`恢复 r${rev.revision}`, [
    { id: current.id, revision: current.revision, fields, before, after }
  ])
  if (result && result.updated.length) revisionOpen.value = false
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

function goPrev() {
  const index = segments.value.findIndex((item) => item.id === selectedId.value)
  const prev = segments.value[index - 1]
  if (prev) selectSeg(prev.id)
  else showToast({ message: '已经是第一段', tone: 'info' })
}

/* ---------- 合流混音播放控制 ---------- */
function waitMixReady(element) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      element.onloadedmetadata = null
      element.onerror = null
      resolve(ok)
    }
    element.onloadedmetadata = () => finish(true)
    element.onerror = () => finish(false)
    window.setTimeout(() => finish(element.readyState >= 1), 8000)
  })
}

function resetMix() {
  mixToken += 1
  window.cancelAnimationFrame(mixRaf)
  mixRaf = 0
  playing.value = false
  player.destroy()
  player = createMixPlayer()
  mixTracks.value = []
  mixDuration.value = 0
  mixLoaded.value = 0
  mixTotal.value = 0
  mixError.value = ''
  autoPlayTried = false
  if (mixHost.value) mixHost.value.innerHTML = ''
}

function reloadMix() {
  const id = meetingId.value
  resetMix()
  loadMix(id)
}

async function loadMix(id) {
  const token = mixToken
  mixLoading.value = true
  mixError.value = ''
  try {
    const detail = await API.fetchMeetingDetail(id)
    if (token !== mixToken) return
    const list = (detail.assets || []).filter((item) => item && item.id)
    mixTotal.value = list.length
    if (!list.length) return

    /* 同一个人可能有多段，按 participantId 合成一路音轨 */
    const groups = new Map()
    list.forEach((asset) => {
      const key = asset.participantId || asset.id
      if (!groups.has(key)) {
        groups.set(key, {
          id: key,
          name: asset.name || '参会者',
          avatar: asset.avatar || '',
          color: asset.color || '#0A84FF'
        })
      }
    })
    mixTracks.value = [...groups.values()].map((group) => ({
      ...group,
      muted: false,
      volume: 1,
      failed: 0,
      segments: []
    }))
    const byId = new Map(mixTracks.value.map((track) => [track.id, track]))

    const clips = []
    for (const asset of list) {
      if (token !== mixToken) return
      const track = byId.get(asset.participantId || asset.id)
      if (!track) continue
      const element = new Audio()
      element.preload = 'metadata'
      element.src = API.assetStreamUrl(id, asset.id)
      if (mixHost.value) mixHost.value.appendChild(element)
      const ready = await waitMixReady(element)
      if (token !== mixToken) return
      mixLoaded.value += 1
      if (!ready) {
        track.failed += 1
        continue
      }
      const start = Math.max(0, Number(asset.offsetMs) || 0) / 1000
      const declared = Math.max(0, Number(asset.durationMs) || 0) / 1000
      const actual = Number.isFinite(element.duration) ? element.duration : 0
      const length = declared || actual
      clips.push({ pid: track.id, start, length, element, active: false })
      track.segments.push({ id: asset.id, start, sec: length || actual || 0 })
    }
    if (token !== mixToken) return
    mixDuration.value = player.setClips(clips)
    seekMix(playT.value)
  } catch (e) {
    if (token === mixToken) mixError.value = (e && e.message) || '音轨加载失败'
  } finally {
    if (token === mixToken) {
      mixLoading.value = false
      maybeAutoPlay()
    }
  }
}

function maybeAutoPlay() {
  if (autoPlayTried) return
  if (loading.value || mixLoading.value || !hasAudio.value) return
  if (route.query.play !== '1') {
    autoPlayTried = true
    return
  }
  autoPlayTried = true
  window.setTimeout(() => {
    if (!playing.value && hasAudio.value) togglePlay()
  }, 100)
}

function pctMix(seconds) {
  const total = mixDuration.value || duration.value || 1
  return `${Math.max(0, Math.min(100, ((Number(seconds) || 0) / total) * 100))}%`
}

function seekMix(seconds) {
  const limit = hasAudio.value && mixDuration.value ? mixDuration.value : duration.value
  const value = Math.max(0, Math.min(Number(seconds) || 0, limit || 0))
  if (hasAudio.value && mixDuration.value) player.seek(value)
  playT.value = value
}

function scrubMix(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  seekMix(((event.clientX - rect.left) / rect.width) * (mixDuration.value || duration.value))
}

/* 点击时间尺空白处直接定位，不用先选片段 */
function seekFromRuler(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  seekMix(((event.clientX - rect.left) / rect.width) * duration.value)
}

function mixLoop() {
  mixRaf = 0
  if (!playing.value) return
  const pos = player.position()
  playT.value = pos
  const end = mixDuration.value || duration.value
  if (pos >= end - 0.03) {
    player.pause()
    playing.value = false
    playT.value = end
    return
  }
  mixRaf = window.requestAnimationFrame(mixLoop)
}

function togglePlay() {
  if (!hasAudio.value || !mixDuration.value) {
    showToast({ message: '这场会议没有可回放的音频，无法试听', tone: 'info' })
    return
  }
  if (playing.value) {
    player.pause()
    playing.value = false
    window.cancelAnimationFrame(mixRaf)
    mixRaf = 0
    playT.value = Math.min(player.position(), mixDuration.value)
    return
  }
  const end = mixDuration.value
  const from = playT.value >= end - 0.05 ? 0 : playT.value
  player.play(from)
  playing.value = true
  playT.value = from
  mixRaf = window.requestAnimationFrame(mixLoop)
}

function skipBy(seconds) {
  seekMix(playT.value + seconds)
}

function toggleTrackMute(track) {
  track.muted = !track.muted
  player.setTrackVolume(track.id, track.muted ? 0 : track.volume)
}

function changeTrackVolume(track) {
  if (track.muted && track.volume > 0) track.muted = false
  player.setTrackVolume(track.id, track.muted ? 0 : track.volume)
}

/* 工作台快捷导出：把全部参会者音轨合并成一个多音轨 MP4 / MKV（主持人） */
async function exportMix() {
  if (!isHostRole.value || exportingMix.value) return
  if (!hasAudio.value) {
    showToast({ message: '这场会议没有可合并的音轨', tone: 'warning' })
    return
  }
  exportingMix.value = true
  try {
    const ext = mixFormat.value
    const raw = String((meeting.value && meeting.value.title) || '会议').split('·')[0].trim()
    const base = raw.replace(/[\\/:*?"<>|]/g, '') || '会议'
    const fileName = `${base}_多音轨.${ext}`
    await API.downloadAudioMix(meetingId.value, fileName, null, ext)
    showToast({ message: `已开始下载多音轨 ${ext.toUpperCase()} 文件`, tone: 'success' })
  } catch (e) {
    showToast({ message: (e && e.message) || '导出失败', tone: 'error' })
  } finally {
    exportingMix.value = false
  }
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
  () => route.params.id,
  load
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  load()
})

onBeforeUnmount(() => {
  playing.value = false
  mixToken += 1
  window.cancelAnimationFrame(mixRaf)
  player.destroy()
  closeProcessingStream()
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <RouterLink :to="`/meetings/${route.params.id}`" class="back-link">
    <Icon name="chevron-left" :size="14" />会议详情
  </RouterLink>

  <PageHeader
    eyebrow="MEETING · 后期"
    title="后期工作台"
    :sub="meeting ? `${meeting.title} · 合流试听 · 字幕校对 · 导出` : ''"
  >
    <template #actions>
      <FpButton variant="glass" :loading="rerunning" :disabled="!meetingId" @click="rerun">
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
        <FpButton size="sm" variant="glass" @click="router.push('/settings')">去设置导入模型</FpButton>
      </div>
    </div>

    <div class="stat-strip reveal">
      <div class="stat"><span>会议时长</span><strong>{{ fmtDuration(durationSec) }}</strong></div>
      <div class="stat">
        <span>参会者</span>
        <strong>{{ participants.length }}<em>人 · {{ participants.length }} 路音轨</em></strong>
      </div>
      <div class="stat"><span>字幕段</span><strong>{{ segments.length }}<em>段</em></strong></div>
      <div class="stat hot"><span>待确认</span><strong>{{ pending }}<em>段</em></strong></div>
    </div>

    <FpCard class="glass-card work-mix reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>合流混音</h2>
          <p v-if="hasAudio">{{ mixSummary }}</p>
          <p v-else>把所有参会者音轨按录制偏移对齐，边听边校对字幕</p>
        </div>
        <div class="wm-head-actions">
          <FpSegmented v-model="mixFormat" :items="mixFormatItems" size="sm" />
          <FpButton
            v-if="isHostRole"
            size="sm"
            variant="primary"
            :loading="exportingMix"
            :disabled="!hasAudio || exportingMix || meeting.status === 'expired'"
            title="合并全部参会者音轨并下载 MP4 / MKV（多音轨、严格等长）"
            @click="exportMix"
          >
            <Icon name="download" :size="13" />{{ exportingMix ? '正在合并…' : '导出多音轨' }}
          </FpButton>
          <span v-else class="wm-export-hint">仅主持人可导出合并音轨</span>
        </div>
      </div>

      <div v-if="mixLoading" class="wm-state">
        <span class="spinner" />
        <span>正在载入音轨 {{ mixLoaded }}/{{ mixTotal || '…' }}…</span>
      </div>
      <div v-else-if="mixError" class="wm-state error">
        <Icon name="alert-triangle" :size="16" />
        <span>音轨加载失败：{{ mixError }}</span>
        <FpButton size="sm" variant="glass" @click="reloadMix">重试</FpButton>
      </div>
      <div v-else-if="!hasAudio" class="wm-state">
        <Icon name="headphones" :size="16" />
        <span>{{ mixEmptyText }}</span>
      </div>
      <template v-else>
        <div class="mix-transport">
          <button class="play-btn" type="button" :aria-label="playing ? '暂停' : '播放试听'" @click="togglePlay">
            <Icon :name="playing ? 'pause' : 'play'" :size="20" />
          </button>
          <div class="mix-time">
            <strong class="mono">{{ fmtTime(playT) }}</strong>
            <span class="mono">/ {{ fmtDuration(mixDuration) }}</span>
          </div>
          <div class="spacer" />
          <span class="wm-tip">点击片段或时间尺可定位</span>
          <FpButton size="sm" variant="glass" @click="skipBy(-5)">
            <Icon name="skip-back" :size="13" />5 秒
          </FpButton>
          <FpButton size="sm" variant="glass" @click="skipBy(5)">
            5 秒<Icon name="skip-forward" :size="13" />
          </FpButton>
        </div>

        <div
          class="mix-scrub"
          role="slider"
          tabindex="0"
          aria-label="播放进度"
          :aria-valuemin="0"
          :aria-valuemax="Math.round(mixDuration)"
          :aria-valuenow="Math.round(playT)"
          @click="scrubMix"
          @keydown.left.prevent="skipBy(-2)"
          @keydown.right.prevent="skipBy(2)"
        >
          <span class="mix-fill" :style="{ width: pctMix(playT) }" />
          <span class="mix-knob" :style="{ left: pctMix(playT) }" />
        </div>

        <div class="wm-tracks">
          <div v-for="track in mixTracks" :key="track.id" class="wm-track">
            <div class="wm-track-head">
              <UserAvatar size="sm" :name="track.name" :src="track.avatar" :color="track.color" />
              <strong class="wm-name">{{ track.name }}</strong>
              <span class="wm-meta">
                {{ track.segments.length }} 段
                <template v-if="track.failed"> · {{ track.failed }} 段读取失败</template>
              </span>
              <span class="spacer" />
              <input
                class="wm-vol"
                type="range"
                min="0"
                max="100"
                step="1"
                :value="Math.round(track.volume * 100)"
                :aria-label="`${track.name} 音量`"
                @input="track.volume = Number($event.target.value) / 100; changeTrackVolume(track)"
              />
              <button
                type="button"
                class="wm-mute"
                :class="{ on: track.muted }"
                :title="track.muted ? '取消静音' : '静音'"
                :aria-label="`${track.name} ${track.muted ? '取消静音' : '静音'}`"
                @click="toggleTrackMute(track)"
              >
                <Icon :name="track.muted ? 'mic-off' : 'headphones'" :size="13" />{{ track.muted ? '已静音' : '静音' }}
              </button>
            </div>
            <div class="wm-line">
              <span
                v-for="seg in track.segments"
                :key="seg.id"
                class="wm-seg"
                :style="{ left: pctMix(seg.start), width: pctMix(seg.sec), background: track.color }"
              />
              <span class="wm-head" :style="{ left: pctMix(playT) }" />
            </div>
          </div>
        </div>
      </template>
    </FpCard>

    <div class="tl-toolbar reveal">
      <div class="chips">
        <button
          v-for="chip in speakerChips"
          :key="chip.id"
          type="button"
          class="chip"
          :class="{ active: speaker === chip.id }"
          @click="speaker = chip.id"
        >
          <span class="swatch" :style="{ background: chip.color }" />{{ chip.name }}
        </button>
      </div>
      <div class="spacer" />
      <div class="search-wrap">
        <span class="ico-slot"><Icon name="search" :size="15" /></span>
        <FpInput v-model="query" class="search-input" placeholder="搜索字幕内容" size="sm" />
      </div>
      <div class="inline-switch">
        只看低置信度
        <FpSwitch v-model="lowOnly" size="sm" />
      </div>
      <FpButton size="sm" variant="glass" @click="toggleMulti">
        <Icon name="check-square" :size="14" />{{ multi ? '退出多选' : '多选' }}
      </FpButton>
      <FpButton size="sm" variant="ghost" :disabled="!canUndo || batchBusy" @click="undo">
        <Icon name="rotate-ccw" :size="14" />撤销
      </FpButton>
      <FpButton size="sm" variant="ghost" :disabled="!canRedo || batchBusy" @click="redo">
        <Icon name="rotate-cw" :size="14" />重做
      </FpButton>
      <FpButton size="sm" variant="glass" @click="glossaryOpen = true">词表</FpButton>
      <FpButton size="sm" variant="ghost" title="快捷键说明" @click="helpOpen = true">?</FpButton>
      <FpButton size="sm" variant="glass" title="试听合流音频（空格）" @click="togglePlay">
        <Icon :name="playing ? 'pause' : 'play'" :size="14" />{{ playing ? '暂停' : '试听' }}
      </FpButton>
      <span class="mono play-clock">{{ fmtTime(playT) }}</span>
    </div>

    <div v-if="multi" class="batch-bar reveal">
      <span class="batch-count">已选 {{ checkedCount }} 段</span>
      <FpButton size="sm" variant="ghost" @click="checkAllVisible">全选 / 反选当前筛选</FpButton>
      <FpButton size="sm" variant="ghost" :disabled="!checkedCount" @click="checked = []">清空选择</FpButton>
      <div class="spacer" />
      <FpButton
        size="sm"
        variant="primary"
        :loading="batchBusy"
        :disabled="!checkedCount"
        @click="batchFinalize"
      >
        批量定稿
      </FpButton>
      <FpButton
        v-if="isHostRole"
        size="sm"
        variant="glass"
        :loading="batchBusy"
        :disabled="!checkedCount"
        @click="batchUnlock"
      >
        批量解锁
      </FpButton>
    </div>

    <div class="tl-wrap">
      <section class="tl reveal" aria-label="会议时间轴">
        <div class="tl-labels">
          <div class="tl-corner">参会者 / 时间</div>
          <div
            v-for="p in participants"
            :key="p.id"
            class="lane-label"
            :class="{ dim: speaker !== 'all' && speaker !== p.id }"
          >
            <UserAvatar :name="p.name" :src="p.avatar" :color="p.c" />
            <div class="lane-name">
              <strong>{{ p.name }}</strong>
              <span>{{ p.role }}</span>
            </div>
          </div>
        </div>

        <div class="tl-scroll">
          <div class="tl-canvas" :style="{ width: `${CANVAS_W}px` }">
            <div class="ruler" title="点击时间尺定位试听" @click="seekFromRuler">
              <div
                v-for="tick in ticks"
                :key="tick.t"
                class="tick"
                :style="{ left: `${tick.left}px` }"
              >
                <span v-if="tick.t < duration">{{ fmtTime(tick.t) }}</span>
              </div>
            </div>

            <div
              v-for="p in participants"
              :key="p.id"
              class="lane"
              :class="{ dim: speaker !== 'all' && speaker !== p.id }"
            >
              <button
                v-for="seg in segsOf(p.id)"
                :key="seg.id"
                type="button"
                class="seg"
                :class="{
                  low: isLow(seg),
                  done: !!seg.final,
                  sel: seg.id === selectedId,
                  chk: checked.includes(seg.id)
                }"
                :style="segStyle(seg)"
                :title="`${fmtTime(seg.start)} · ${seg.post}`"
                @click="multi ? toggleChecked(seg.id) : selectSeg(seg.id)"
              >
                {{ seg.post }}
              </button>
            </div>

            <div class="playhead" :style="{ left: `${playT * scale}px` }" />
          </div>
        </div>
      </section>

      <FpCard class="glass-card is-flush editor reveal" :bordered="false" shadow="never">
        <div class="editor-head">
          <div v-if="selected" class="editor-who">
            <UserAvatar
              size="sm"
              :name="pById(selected.pid).name"
              :src="pById(selected.pid).avatar"
              :color="pById(selected.pid).c"
            />
            <div>
              <strong>
                {{ pById(selected.pid).name }} · {{ fmtTime(selected.start) }} – {{ fmtTime(selected.end) }}
              </strong>
              <span>
                {{ selected.locked ? '已定稿 · 已锁定' : selected.final ? '已定稿 · 修订中' : '待确认' }} ·
                置信度 {{ confText }}
              </span>
            </div>
          </div>
          <div v-else class="editor-who">
            <div class="avatar sm" style="--c: var(--color-accent)">未</div>
            <div><strong>未选择片段</strong><span>从左侧时间轴点选一段</span></div>
          </div>
          <FpTag v-if="selected && selected.locked" type="info" size="sm">已锁定</FpTag>
          <FpTag v-else-if="selected" :type="isLow(selected) ? 'warning' : 'success'" size="sm">
            {{ isLow(selected) ? '低置信度' : '高置信度' }}
          </FpTag>
          <FpButton v-if="selected" size="sm" variant="ghost" @click="openRevisions">修订历史</FpButton>
        </div>

        <div v-if="selected" class="editor-body">
          <div>
            <div class="field-row">
              <span class="label">说话人</span>
              <span class="tiny">{{ lockedSeg ? '已锁定' : (isHostRole ? '识别错了直接改，整段会换到对应音轨' : '仅主持人可纠正说话人') }}</span>
            </div>
            <FpSelect
              :model-value="speakerPid"
              :options="speakerOptions"
              size="sm"
              :disabled="readonlySeg || !isHostRole"
              placeholder="选择说话人"
              @change="changeSpeaker"
            />
          </div>

          <div>
            <div class="field-row">
              <span class="label">识别原文</span>
              <FpSegmented v-model="source" :items="sourceItems" size="sm" />
            </div>
            <FpTextarea :model-value="rawText" readonly :rows="3" />
          </div>

          <div>
            <div class="field-row">
              <span class="label">自动校正</span>
              <span class="tiny">{{ lockedSeg ? '片段已锁定' : (!canEditSelected ? '只能编辑自己的片段' : '专有词表 v3 · 未被人工覆盖') }}</span>
            </div>
            <FpTextarea v-model="correctedText" :rows="3" :disabled="readonlySeg" />
          </div>

          <div>
            <div class="field-row">
              <span class="label">人工定稿</span>
              <span class="tiny">{{ !canEditSelected ? '只能编辑自己的片段' : (lockedSeg ? '已锁定，需主持人解锁' : '定稿后自动锁定，需解锁才能再改') }}</span>
            </div>
            <FpTextarea
              v-model="finalText"
              :rows="3"
              :disabled="readonlySeg"
              placeholder="确认无误可直接定稿，或在此改写"
            />
          </div>

          <div class="conf">
            <span>置信度</span>
            <div class="conf-bar">
              <i :class="{ warn: isLow(selected) }" :style="{ width: `${confPct || 0}%` }" />
            </div>
            <span class="mono">{{ confText }}</span>
          </div>

          <div class="time-tune">
            <span class="label">时间</span>
            <FpInput v-model="timeStart" size="sm" :disabled="readonlySeg" />
            <span class="text-dim">—</span>
            <FpInput v-model="timeEnd" size="sm" :disabled="readonlySeg" />
            <FpButton size="sm" variant="glass" :disabled="readonlySeg" @click="applyTime">应用</FpButton>
          </div>
        </div>

        <div v-else class="editor-empty">
          点击时间轴上的任意片段开始校对<br />
          绿色圆点表示已经人工定稿
        </div>

        <div v-if="selected" class="editor-foot">
          <FpButton size="sm" variant="ghost" @click="goPrev">
            <Icon name="skip-back" :size="14" />上一段
          </FpButton>
          <FpButton v-if="lockedSeg && isHostRole" size="sm" variant="glass" :loading="saving" @click="unlockSegment">
            <Icon name="unlock" :size="14" />解锁
          </FpButton>
          <FpButton
            v-else-if="!lockedSeg"
            size="sm"
            variant="primary"
            :loading="saving"
            :disabled="!canEditSelected"
            @click="saveSegment"
          >
            <Icon name="check" :size="14" />定稿
          </FpButton>
          <span v-if="selected && denyReason" class="tiny">{{ denyReason }}</span>
          <FpButton size="sm" variant="ghost" @click="goNext">
            下一段<Icon name="skip-forward" :size="14" />
          </FpButton>
        </div>
      </FpCard>
    </div>
  </template>

  <FpModal v-model:visible="glossaryOpen" title="专有词表">
    <template #header>
      <h3 class="modal-title">专有词表</h3>
    </template>
    <p class="modal-note">把常错的词换成正确写法；应用时只替换当前筛选范围内的未锁定片段。</p>
    <div class="glossary-add">
      <FpInput v-model="glossaryDraft.from" size="sm" placeholder="错误词" />
      <span class="text-dim">→</span>
      <FpInput v-model="glossaryDraft.to" size="sm" placeholder="正确词" />
      <FpButton size="sm" variant="glass" @click="addGlossaryRule">
        <Icon name="plus" :size="14" />添加
      </FpButton>
    </div>
    <div class="glossary-list">
      <div v-for="(rule, index) in glossary" :key="rule.from" class="glossary-row">
        <span class="glossary-from">{{ rule.from }}</span>
        <span class="text-dim">→</span>
        <span class="glossary-to">{{ rule.to }}</span>
        <FpButton size="sm" variant="ghost" @click="removeGlossaryRule(index)">
          <Icon name="trash" :size="14" />
        </FpButton>
      </div>
      <p v-if="!glossary.length" class="text-dim glossary-empty">还没有规则，先加一条试试。</p>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="glossaryOpen = false">关闭</FpButton>
      <FpButton
        variant="primary"
        :loading="batchBusy"
        :disabled="!glossary.length"
        @click="applyGlossary"
      >
        应用到当前筛选
      </FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="revisionOpen" title="修订历史">
    <template #header>
      <h3 class="modal-title">修订历史</h3>
    </template>
    <p class="modal-note">最近 20 次改动，可一键恢复到任意一版。</p>
    <div v-if="revisionLoading" class="state-panel">
      <span class="spinner" />
      <span>正在加载修订记录…</span>
    </div>
    <p v-else-if="!revisions.length" class="text-dim glossary-empty">这段还没有修订记录。</p>
    <div v-else class="rev-list">
      <div v-for="rev in revisions" :key="rev.seq" class="rev-row">
        <div class="rev-head">
          <strong>r{{ rev.revision }}</strong>
          <span>{{ rev.editorName || '未知编辑者' }} · {{ fmtWhen(rev.createdAt) }}</span>
          <FpButton
            size="sm"
            variant="ghost"
            :loading="batchBusy"
            :disabled="!canEditSelected || (lockedSeg && !isHostRole)"
            @click="restoreRevision(rev)"
          >
            恢复
          </FpButton>
        </div>
        <div class="rev-body">
          <span v-for="key in revFields(rev)" :key="key" class="rev-field">
            <em>{{ revLabel(key) }}</em>{{ revValue(rev, key) }}
          </span>
        </div>
      </div>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="revisionOpen = false">关闭</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="helpOpen" title="校对快捷键">
    <template #header>
      <h3 class="modal-title">校对快捷键</h3>
    </template>
    <div class="shortcut-list">
      <div><kbd>空格</kbd><span>播放 / 暂停试听</span></div>
      <div><kbd>J</kbd><span>下一段（也可用 ↓）</span></div>
      <div><kbd>K</kbd><span>上一段（也可用 ↑）</span></div>
      <div><kbd>Enter</kbd><span>定稿当前片段</span></div>
      <div><kbd>Ctrl</kbd><kbd>S</kbd><span>定稿当前片段</span></div>
      <div><kbd>Ctrl</kbd><kbd>Z</kbd><span>撤销上一次改动</span></div>
      <div><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>Z</kbd><span>重做</span></div>
      <div><kbd>Esc</kbd><span>退出多选 / 清空选择</span></div>
      <div><kbd>?</kbd><span>打开这个帮助</span></div>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="helpOpen = false">知道了</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.mix-audio-host { position: absolute; width: 0; height: 0; overflow: hidden; opacity: 0; pointer-events: none; }
.ruler { cursor: pointer; }

.work-mix { margin-bottom: 16px; }
.wm-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.wm-export-hint { font-size: 11px; color: var(--color-text-tertiary); }
.wm-state {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 10px 0 4px;
  color: var(--color-text-tertiary); font-size: 12px;
}
.wm-state.error { color: var(--color-danger); }

.mix-transport { display: flex; align-items: center; gap: 14px; margin-top: 4px; flex-wrap: wrap; }
.mix-transport .spacer { flex: 1; }
.play-btn {
  width: 52px; height: 52px; border: 0; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--color-accent); color: #fff; cursor: pointer;
  box-shadow: 0 8px 20px var(--accent-glow, rgba(0, 122, 255, 0.28));
  transition: transform var(--motion-standard) ease;
}
.play-btn:hover { transform: scale(1.04); }
.play-btn:active { transform: scale(0.97); }
.mix-time { display: flex; align-items: baseline; gap: 6px; }
.mix-time strong { font-size: 17px; color: var(--color-text-primary); }
.mix-time span { font-size: 12px; color: var(--color-text-tertiary); }
.wm-tip { font-size: 11px; color: var(--color-text-tertiary); }

.mix-scrub {
  position: relative; height: 8px; margin: 18px 0 20px;
  border-radius: 999px; background: var(--surface-3); cursor: pointer;
}
.mix-scrub:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 4px; }
.mix-fill {
  position: absolute; top: 0; bottom: 0; left: 0;
  border-radius: 999px; background: var(--color-accent);
}
.mix-knob {
  position: absolute; top: 50%; width: 13px; height: 13px;
  border-radius: 50%; background: #fff; transform: translate(-50%, -50%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
}

.wm-tracks {
  display: flex; flex-direction: column; gap: 10px;
  max-height: 340px; overflow-y: auto; scrollbar-width: thin;
}
.wm-track { display: flex; flex-direction: column; gap: 6px; }
.wm-track-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.wm-track-head .spacer { flex: 1; }
.wm-name {
  font-size: 12.5px; font-weight: 600; color: var(--color-text-primary);
  max-width: 170px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.wm-meta { font-size: 10.5px; color: var(--color-text-tertiary); white-space: nowrap; }
.wm-vol { width: 116px; accent-color: var(--color-accent); cursor: pointer; }
.wm-mute {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 10px; border-radius: var(--r-pill);
  border: 1px solid var(--color-border); background: transparent;
  color: var(--color-text-secondary); font: inherit; font-size: 11px; cursor: pointer;
  transition: background-color var(--motion-standard) ease, color var(--motion-standard) ease,
    border-color var(--motion-standard) ease;
}
.wm-mute:hover { background: var(--surface-3); color: var(--color-text-primary); }
.wm-mute.on {
  color: var(--color-danger);
  border-color: color-mix(in srgb, var(--color-danger) 45%, transparent);
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
}
.wm-line {
  position: relative; height: 22px;
  border-radius: 6px; background: rgba(120, 120, 128, 0.12); overflow: hidden;
}
.wm-seg { position: absolute; top: 5px; bottom: 5px; border-radius: 4px; opacity: 0.78; }
.wm-head { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--color-text-primary); }
</style>
