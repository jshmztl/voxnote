<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import TRTC from 'trtc-sdk-v5'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting, armedMeeting } from '../data/session'
import { displayName, fetchRtcCredential } from '../data/auth'
import { loadSettings, saveSettings } from '../data/settings'
import { avatarColor, fmtMeetingNo } from '../utils/meeting'
import { copyText } from '../utils/clipboard'

const route = useRoute()
const router = useRouter()

const meeting = ref(null)
const participants = ref([])
const subs = ref([])
const loading = ref(true)
const error = ref('')
const elapsed = ref(0)
const tab = ref('subs')
const captions = ref(true)
const denoiseOn = ref(Boolean(loadSettings().enhanceDenoise))
const recording = ref(true)
const inviteOpen = ref(false)
const leaveOpen = ref(false)
const deviceOpen = ref(false)
const deviceLoading = ref(false)
const micList = ref([])
const speakerList = ref([])
const currentMic = ref('')
const currentSpeaker = ref('')
const inviteLink = ref('')
const subListRef = ref(null)
const volumes = ref({})
const selfMuted = ref(false)
const connectionState = ref('')
const roomReady = ref(false)
const locking = ref(false)

const captionSize = loadSettings().captionSize || 16

let subCursor = 0
let subSeq = 0
/* 字幕指纹：本机写进去的那句会被事件流推回来，按指纹跳过；重连补历史也靠它去重 */
const seenCaptions = new Set()
let subPosting = Promise.resolve()

function captionKey(item) {
  return `${item.pid}|${item.t}|${item.text}`
}

function rememberCaption(item) {
  const key = captionKey(item)
  if (seenCaptions.has(key)) return false
  seenCaptions.add(key)
  /* 长会议只留最近一段指纹，避免集合无限膨胀 */
  if (seenCaptions.size > 3000) {
    let drop = 1000
    seenCaptions.forEach((value) => {
      if (drop > 0) {
        seenCaptions.delete(value)
        drop -= 1
      }
    })
  }
  return true
}

let trtc = null
let localUserId = ''
let captionUnsubscribe = null
let eventStream = null
let captionTimer = null
const remoteTimers = new Set()

/* 主持人按人分轨录音：pid → 一路独立的 MediaRecorder 与上传队列 */
const tracks = new Map()
const trackStats = ref({ live: 0, uploaded: 0, lost: 0 })

/* 每片 8 秒：断网最多丢这一片，不必等会议结束才传 */
const CHUNK_MS = 8000

const tabItems = [
  { label: '实时字幕', value: 'subs' },
  { label: '参会者', value: 'members' }
]

const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
const meetingNoText = computed(() => fmtMeetingNo(meeting.value && meeting.value.meetingNo) || '—')
const locked = computed(() => Boolean(meeting.value && meeting.value.locked))

/* 录音只有主持人这一侧真实存在：成员看到的只是「主持人已开启录音」这个状态 */
const recordingOn = computed(() =>
  isHost.value ? recording.value : Boolean(meeting.value && meeting.value.recording)
)

/* 会前预览选好的麦克风直接带进会议 */
const micId = computed(() => {
  const value = loadSettings().mic
  return value && value !== 'default' ? value : ''
})

const meta = computed(() => {
  if (!meeting.value) return []
  const items = [
    { text: `会议号 ${meetingNoText.value}`, mono: true },
    { text: fmtTime(elapsed.value), mono: true },
    { text: `${participants.value.length} 人 · 纯语音` },
    { text: meeting.value.languages || '中文（普通话）' }
  ]
  if (locked.value) items.push({ text: '已锁定' })
  if (connectionState.value) items.push({ text: connectionState.value })
  return items
})

const speakingId = computed(() => {
  let top = ''
  let max = 0
  Object.keys(volumes.value).forEach((id) => {
    const value = volumes.value[id] || 0
    if (value > max) {
      max = value
      top = id
    }
  })
  return max > 10 ? top : ''
})

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pById(id) {
  return (
    participants.value.find((item) => item.id === id) ||
    participants.value[0] || { name: '未知', role: '', c: '#8E8E93' }
  )
}

function volumeOf(pid) {
  const value = volumes.value[pid]
  return typeof value === 'number' ? value : 0
}

function volOn(pid, bar) {
  return bar <= Math.round((volumeOf(pid) / 100) * 7)
}

function volHeight(pid, bar) {
  if (!volOn(pid, bar)) return 26
  return 32 + Math.min(58, volumeOf(pid))
}

function scrollSubs() {
  nextTick(() => {
    const el = subListRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function applySubtitles(items, replace) {
  const mapped = items.map((item) => {
    /* 服务端的字幕可能来自还没进过 TRTC 事件的参会者，先把人补进列表 */
    if (item.pid && item.pid !== localUserId) upsertRemote(item.pid)
    return {
      pid: item.pid,
      t: item.t,
      text: item.text,
      draft: !!item.draft,
      id: `sub-${subSeq++}`
    }
  })
  subs.value = replace ? mapped : subs.value.concat(mapped)
  if (subs.value.length > 40) subs.value = subs.value.slice(-40)
  scrollSubs()
}

function upsertRemote(userId) {
  if (!userId || userId === localUserId) return
  if (participants.value.some((item) => item.id === userId)) return
  participants.value.push({
    id: userId,
    name: `参会者 ${userId.slice(-4)}`,
    role: '参会者',
    c: avatarColor(userId),
    muted: false
  })
}

function attachTrtcEvents() {
  const EVT = TRTC.EVENT || {}
  trtc.on(EVT.REMOTE_USER_ENTER, ({ userId }) => {
    upsertRemote(userId)
    showToast({ message: `有人进入房间（${userId.slice(-4)}）`, tone: 'info' })
  })
  trtc.on(EVT.REMOTE_USER_EXIT, ({ userId }) => {
    participants.value = participants.value.filter((item) => item.id !== userId)
    delete volumes.value[userId]
    /* 人走了就收掉他这一路录音，资产随即定格 */
    if (tracks.has(userId)) stopTrack(userId).catch(() => {})
  })
  trtc.on(EVT.REMOTE_AUDIO_AVAILABLE, ({ userId }) => {
    upsertRemote(userId)
    /* 主持人这边一收到远端音轨就挂上独立录音器 */
    attachRemoteTrack(userId)
    scheduleRemoteAttach(userId)
  })
  trtc.on(EVT.AUDIO_VOLUME, (payload) => {
    const list = payload && Array.isArray(payload.result) ? payload.result : []
    const next = { ...volumes.value }
    list.forEach((info) => {
      if (!info) return
      next[info.userId || localUserId] = Number(info.volume) || 0
    })
    volumes.value = next
  })
  trtc.on(EVT.CONNECTION_STATE_CHANGED, (payload) => {
    const state = typeof payload === 'string' ? payload : (payload && payload.state) || ''
    connectionState.value = state === 'CONNECTED' || state === 'RECONNECTED' ? '' : '连接中…'
  })
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}超时`)), ms)
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

async function enterRoom(target) {
  const credential = await fetchRtcCredential()
  localUserId = credential.userId

  trtc = TRTC.create()
  attachTrtcEvents()
  trtc.enableAudioVolumeEvaluation(200)

  const numericRoomId = Number(String(target.roomId || target.id).replace(/\D/g, '')) || 1001
  // 信令不可达时 SDK 会一直重试，这里必须自己收口，否则页面永远停在“正在接入会议”
  await withTimeout(
    trtc.enterRoom({
      sdkAppId: credential.sdkAppId,
      userId: credential.userId,
      userSig: credential.userSig,
      roomId: numericRoomId,
      scene: 'rtc'
    }),
    20000,
    '进房'
  )
  /* standard = 48 kHz 单声道 40 kbps，语音场景不要立体声和高码率；
   * 3A（回声消除 / 自动增益 / 基础降噪）显式打开，不依赖浏览器默认值 */
  await withTimeout(
    trtc.startLocalAudio({
      publish: true,
      option: {
        profile: 'standard',
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression: denoiseOn.value,
        ...(micId.value ? { microphoneId: micId.value } : {})
      }
    }),
    25000,
    '打开麦克风'
  )
  roomReady.value = true

  /* 会前预览勾了「入会时静音」就直接以静音状态进房 */
  const startMuted = Boolean(loadSettings().autoMute)
  if (startMuted) {
    await trtc.muteLocalAudio().catch(() => {})
    selfMuted.value = true
  }

  participants.value = [
    {
      id: credential.userId,
      name: credential.displayName || displayName(),
      role: '主持人',
      c: '#0A84FF',
      muted: startMuted
    },
    ...participants.value
  ]
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const target = route.params.id
    if (!target) {
      router.replace('/')
      return
    }

    let current = await API.fetchMeeting(target)
    if (current.status === 'ready' || current.status === 'expired') {
      showToast({ message: '这场会议已经结束', tone: 'info' })
      router.replace(`/meetings/${current.id}`)
      return
    }

    /* 没有经过会前预览就不允许直接进房，避免导航直达开出一场空会议 */
    if (armedMeeting.get() !== current.id) {
      router.replace(`/prejoin/${current.id}`)
      return
    }

    if (current.status !== 'live') {
      /* 主持人进来即开始；参会者先等主持人开始，房间本身已经可用 */
      if (current.role === 'host') {
        const started = await API.startMeeting(current.id)
        current = started.meeting
      } else {
        showToast({ message: '主持人还未开始，已在会议中等待', tone: 'info' })
      }
    }
    meeting.value = current
    activeMeeting.set(current.id)
    elapsed.value = current.durationSec || 0
    inviteLink.value = current.invite || `https://voxnote.app/j/${current.inviteCode || current.id}`

    /* 会前预览勾选的录音 / 字幕优先于会议默认值 */
    const arm = armedMeeting.options() || {}
    captions.value = typeof arm.captions === 'boolean' ? arm.captions : true
    /* 成员端不录音，只把主持人的录音状态拿过来展示 */
    recording.value = isHost.value
      ? (typeof arm.recording === 'boolean' ? arm.recording : Boolean(current.recording))
      : Boolean(current.recording)

    await enterRoom(current)

    if (isHost.value) {
      if (recording.value) await startRecording()
      /* 主持人是否录音以本地开关为准，顺手把状态同步给成员端 */
      else await API.setRecording(current.id, false).catch(() => {})
    }
    if (captions.value) await startCaptionFeed()

    const feed = await API.fetchSubtitles(current.id, 0).catch(() => ({ items: [], cursor: 0 }))
    subCursor = feed.cursor || 0
    ;(feed.items || []).forEach((item) => rememberCaption(item))
    applySubtitles(feed.items || [], true)

    /* 实时字幕走事件流；连不上再降级成 5 秒轮询 */
    startEvents()
  } catch (e) {
    error.value = e.message
    meeting.value = null
    teardown()
  } finally {
    loading.value = false
  }
}

async function pollSubtitles() {
  if (!meeting.value || !roomReady.value) return
  try {
    const data = await API.fetchSubtitles(meeting.value.id, subCursor)
    if (!data || !Array.isArray(data.items)) return
    const fresh = data.items.filter((item) => rememberCaption(item))
    if (fresh.length) applySubtitles(fresh, false)
    subCursor = typeof data.cursor === 'number' ? data.cursor : subCursor
  } catch (e) {
    /* 轮询失败静默，下一轮重试 */
  }
}

/* SSE 事件流：字幕与录音状态由服务端主动推，延迟从 5 秒降到一次网络往返 */
function startEvents() {
  stopEvents()
  if (!meeting.value) return
  const meetingId = meeting.value.id
  let opened = false

  eventStream = API.subscribeEvents(meetingId, {
    after: subCursor,
    onCaption(item) {
      if (!rememberCaption(item)) return
      applySubtitles([item], false)
      subCursor += 1
    },
    onRecording(payload) {
      if (isHost.value || !meeting.value) return
      meeting.value = { ...meeting.value, recording: Boolean(payload.recording) }
    },
    onOpen() {
      opened = true
      stopPollingFallback()
    },
    onError(source) {
      /* 0/1 时 EventSource 自己会重连；彻底关掉（鉴权失效、接口 404）才降级轮询 */
      if (!opened || source.readyState === 2) fallbackToPolling()
    }
  })
}

function stopEvents() {
  if (eventStream) {
    eventStream.close()
    eventStream = null
  }
}

function fallbackToPolling() {
  stopEvents()
  if (captionTimer) return
  captionTimer = setInterval(pollSubtitles, 5000)
}

function stopPollingFallback() {
  if (!captionTimer) return
  clearInterval(captionTimer)
  captionTimer = null
}

async function toggleMute() {
  if (!trtc || !roomReady.value) return
  const next = !selfMuted.value
  try {
    if (next) await trtc.muteLocalAudio()
    else await trtc.unmuteLocalAudio()
    selfMuted.value = next
    participants.value = participants.value.map((item) =>
      item.id === localUserId ? { ...item, muted: next } : item
    )
    showToast({
      message: next ? '已静音，其他人听不到你' : '已取消静音',
      tone: next ? 'warning' : 'success'
    })
  } catch (e) {
    showToast({ message: `操作失败：${e.message}`, tone: 'error' })
  }
}

/* 降噪：切 WebRTC 3A 里的噪声抑制，作用在本地上行音轨上，不额外产生费用 */
async function toggleDenoise() {
  if (!trtc || !roomReady.value) return
  const next = !denoiseOn.value
  try {
    await trtc.updateLocalAudio({ option: { noiseSuppression: next } })
    denoiseOn.value = next
    saveSettings({ enhanceDenoise: next })
    showToast({ message: next ? '已开启降噪' : '已关闭降噪', tone: next ? 'success' : 'info' })
  } catch (e) {
    showToast({ message: `切换降噪失败：${e.message}`, tone: 'error' })
  }
}

/* 设备：会中换麦克风 / 扬声器，都落在真实设备上 */
async function openDevices() {
  deviceOpen.value = true
  deviceLoading.value = true
  try {
    const [mics, speakers] = await Promise.all([
      TRTC.getMicrophoneList(true),
      TRTC.getSpeakerList(true)
    ])
    micList.value = mics.map((item, index) => ({
      label: item.label || `麦克风 ${index + 1}`,
      value: item.deviceId
    }))
    speakerList.value = speakers.map((item, index) => ({
      label: item.label || `扬声器 ${index + 1}`,
      value: item.deviceId
    }))
    const savedMic = loadSettings().mic
    if (!currentMic.value) {
      currentMic.value = micList.value.some((item) => item.value === savedMic)
        ? savedMic
        : (micList.value[0] && micList.value[0].value) || ''
    }
    if (!currentSpeaker.value) {
      currentSpeaker.value = (speakerList.value[0] && speakerList.value[0].value) || ''
    }
  } catch (e) {
    showToast({ message: `读取设备失败：${e.message}`, tone: 'error' })
  } finally {
    deviceLoading.value = false
  }
}

async function switchMic(deviceId) {
  if (!trtc || !roomReady.value || !deviceId) return
  try {
    await trtc.updateLocalAudio({ option: { microphoneId: deviceId } })
    currentMic.value = deviceId
    saveSettings({ mic: deviceId })
    /* 主持人正在录自己的麦克风：换设备就另起一段，旧的一路当场定格 */
    if (isHost.value && recording.value && tracks.has(localUserId)) {
      await stopTrack(localUserId).catch(() => {})
      await startOwnTrack().catch(() => {})
      showToast({ message: '麦克风已切换，录音已另起一段', tone: 'success' })
      return
    }
    showToast({ message: '麦克风已切换', tone: 'success' })
  } catch (e) {
    showToast({ message: `切换麦克风失败：${e.message}`, tone: 'error' })
  }
}

async function switchSpeaker(deviceId) {
  if (!deviceId) return
  try {
    await TRTC.setCurrentSpeaker(deviceId)
    currentSpeaker.value = deviceId
    showToast({ message: '扬声器已切换', tone: 'success' })
  } catch (e) {
    showToast({ message: `切换扬声器失败：${e.message}`, tone: 'error' })
  }
}

/* ---------- 录音：只有主持人录，按人分轨，边录边传 ---------- */

/* pid → 已用分段号；麦克风切换这类场景会另起一段，不覆盖已有文件 */
const parts = new Map()

function nextPart(pid) {
  const value = (parts.get(pid) || 0) + 1
  parts.set(pid, value)
  return value
}

function refreshTrackStats() {
  let uploaded = 0
  let lost = 0
  tracks.forEach((state) => {
    uploaded += state.uploaded
    lost += state.lost
  })
  trackStats.value = { live: tracks.size, uploaded, lost }
}

/* 开一路录音：每 CHUNK_MS 切一片立刻上传，服务端按 (pid, part, seq) 串成同一个文件 */
function startTrack(pid, stream, { remote = false } = {}) {
  if (tracks.has(pid)) return null
  const meetingId = meeting.value && meeting.value.id
  if (!meetingId) return null
  if (typeof MediaRecorder === 'undefined') return null

  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm'
  const state = {
    pid,
    remote,
    stream,
    meetingId,
    part: nextPart(pid),
    offsetMs: Math.round(elapsed.value * 1000),
    startedAt: Date.now(),
    seq: 0,
    uploaded: 0,
    lost: 0,
    queue: Promise.resolve(),
    chunks: [],
    recorder: null
  }

  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
  recorder.ondataavailable = (event) => {
    if (!event.data || !event.data.size) return
    /* 本机麦克风额外留一份，停止时落盘做本地备份 */
    if (!remote) state.chunks.push(event.data)
    enqueueChunk(state, event.data)
  }
  recorder.start(CHUNK_MS)
  state.recorder = recorder
  tracks.set(pid, state)
  refreshTrackStats()
  return state
}

/* 上传队列串行：一片一片发，断网只丢当前这片，不阻塞后面的分片 */
function enqueueChunk(state, blob) {
  const seq = state.seq
  state.seq += 1
  state.queue = state.queue.then(async () => {
    try {
      await API.uploadAssetChunk(state.meetingId, blob, {
        pid: state.pid,
        part: state.part,
        offsetMs: state.offsetMs,
        durationMs: CHUNK_MS,
        seq
      })
      state.uploaded += 1
    } catch (e) {
      state.lost += 1
    }
    refreshTrackStats()
  })
}

async function stopTrack(pid) {
  const state = tracks.get(pid)
  if (!state) return null
  tracks.delete(pid)
  const recorder = state.recorder
  state.recorder = null
  if (recorder && recorder.state !== 'inactive') {
    await new Promise((resolve) => {
      recorder.onstop = resolve
      recorder.stop()
    })
  }
  /* 远端音轨归 TRTC 管，停掉会把别人的声音一起掐了 */
  if (!state.remote) state.stream.getTracks().forEach((track) => track.stop())
  await state.queue
  refreshTrackStats()

  if (state.chunks.length && window.voxnote && window.voxnote.recording) {
    try {
      const blob = new Blob(state.chunks, { type: 'audio/webm' })
      const buffer = await blob.arrayBuffer()
      await window.voxnote.recording.save(
        {
          meetingId: state.meetingId,
          userId: localUserId,
          mimeType: blob.type,
          durationSec: Math.max(1, Math.round((Date.now() - state.startedAt) / 1000)),
          startedAt: new Date(state.startedAt).toISOString()
        },
        buffer
      )
    } catch (e) {
      /* 本地备份失败不影响已经传上去的分片 */
    }
    state.chunks = []
  }
  return state
}

/* 远端参会者：SDK 已经解码出音轨，拿来单独编码上传，不额外订阅 */
function attachRemoteTrack(pid) {
  if (!isHost.value || !recording.value) return null
  if (!pid || pid === localUserId || tracks.has(pid)) return null
  if (!trtc || !roomReady.value || !meeting.value) return null
  const track = trtc.getAudioTrack(pid)
  if (!track) return null
  return startTrack(pid, new MediaStream([track]), { remote: true })
}

/* 已经在房间里的远端用户不会补发 REMOTE_AUDIO_AVAILABLE，开录后补挂几次 */
function scheduleRemoteAttach(pid) {
  if (!isHost.value || !recording.value || !pid || pid === localUserId) return
  ;[1500, 4000, 8000].forEach((delay) => {
    const timer = setTimeout(() => {
      remoteTimers.delete(timer)
      attachRemoteTrack(pid)
    }, delay)
    remoteTimers.add(timer)
  })
}

/* 主持人自己这一路：单独采集麦克风，固定单声道，后续做 16 kHz 识别不用再降混 */
async function startOwnTrack() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      ...(micId.value ? { deviceId: { exact: micId.value } } : {})
    }
  })
  return startTrack(localUserId, stream)
}

async function startRecording() {
  if (!isHost.value || !meeting.value) return
  if (tracks.size) return
  if (typeof MediaRecorder === 'undefined') {
    recording.value = false
    showToast({ message: '当前环境不支持录音', tone: 'warning' })
    return
  }
  try {
    await startOwnTrack()
    recording.value = true
    participants.value.forEach((item) => {
      if (item.id !== localUserId) scheduleRemoteAttach(item.id)
    })
    await API.setRecording(meeting.value.id, true).catch(() => {})
    showToast({ message: '录音已开始，按参会者分轨边录边传', tone: 'success' })
  } catch (e) {
    recording.value = false
    showToast({ message: `录音启动失败：${e.message}`, tone: 'error' })
  }
}

async function stopRecording({ silent = false } = {}) {
  const list = Array.from(tracks.keys())
  const stopped = await Promise.all(list.map((pid) => stopTrack(pid).catch(() => null)))
  recording.value = false
  if (meeting.value) await API.setRecording(meeting.value.id, false).catch(() => {})
  if (silent) return
  const uploaded = stopped.reduce((sum, item) => sum + (item ? item.uploaded : 0), 0)
  const lost = stopped.reduce((sum, item) => sum + (item ? item.lost : 0), 0)
  showToast(
    lost
      ? { message: `录音已停止，已上传 ${uploaded} 个分片，${lost} 个因网络丢失`, tone: 'warning' }
      : { message: `录音已停止，共上传 ${uploaded} 个分片`, tone: 'success' }
  )
}

async function toggleRecording() {
  if (!isHost.value) {
    showToast({ message: '录音由主持人统一开启', tone: 'info' })
    return
  }
  if (tracks.size) {
    await stopRecording()
    return
  }
  await startRecording()
}

/* 实时字幕：桌面端用本机离线识别，逐句落到字幕列表并同步给其他参会者 */
function appendCaption(data) {
  if (!data || !data.text) return
  const text = String(data.text).trim()
  if (!text) return
  const item = {
    id: `sub-${subSeq++}`,
    pid: localUserId,
    t: Math.round(elapsed.value * 10) / 10,
    text,
    draft: Number(data.confidence) < 0.6
  }
  subs.value = subs.value.concat([item]).slice(-40)
  scrollSubs()

  /* 串行写入，避免并发 POST 把字幕顺序写乱；写失败就把指纹放开，事件流补齐时还能再显示 */
  const key = captionKey(item)
  rememberCaption(item)
  subPosting = subPosting
    .then(() =>
      API.appendSubtitles(meeting.value.id, [
        { pid: item.pid, t: item.t, text: item.text, draft: item.draft }
      ])
    )
    .catch(() => {
      seenCaptions.delete(key)
    })
}

async function startCaptionFeed() {
  if (!window.voxnote || !window.voxnote.captions) {
    showToast({ message: '当前环境不支持本地字幕识别', tone: 'warning' })
    return
  }
  try {
    await window.voxnote.captions.start()
    if (!captionUnsubscribe) captionUnsubscribe = window.voxnote.captions.onResult(appendCaption)
  } catch (e) {
    showToast({ message: `字幕开启失败：${e.message}`, tone: 'error' })
  }
}

async function stopCaptionFeed() {
  if (captionUnsubscribe) {
    captionUnsubscribe()
    captionUnsubscribe = null
  }
  if (window.voxnote && window.voxnote.captions) {
    await window.voxnote.captions.stop().catch(() => {})
  }
}

async function setCaptions(next) {
  captions.value = next
  if (next) await startCaptionFeed()
  else await stopCaptionFeed()
}

async function copyLink() {
  const ok = await copyText(inviteLink.value)
  showToast(
    ok
      ? { message: '邀请链接已复制', tone: 'success' }
      : { message: '复制失败，请手动选择链接', tone: 'error' }
  )
  inviteOpen.value = false
}

async function copyMeetingNo() {
  const no = meeting.value && meeting.value.meetingNo
  if (!no) {
    showToast({ message: '这场会议没有会议号', tone: 'warning' })
    return
  }
  const ok = await copyText(String(no))
  showToast(
    ok
      ? { message: `会议号 ${fmtMeetingNo(no)} 已复制`, tone: 'success' }
      : { message: '复制失败，请手动记录会议号', tone: 'error' }
  )
}

/* 锁定会议：锁定后其他人拿会议号也进不来，已在会中的不受影响 */
async function toggleLock() {
  if (!meeting.value || !isHost.value) return
  locking.value = true
  try {
    const next = !locked.value
    const data = await API.lockMeeting(meeting.value.id, next)
    meeting.value = { ...meeting.value, ...data.meeting }
    showToast({
      message: next ? '会议已锁定，其他人无法加入' : '已解除锁定',
      tone: next ? 'warning' : 'success'
    })
  } catch (e) {
    showToast({ message: `操作失败：${e.message}`, tone: 'error' })
  } finally {
    locking.value = false
  }
}

function teardown() {
  stopCaptionFeed()
  stopEvents()
  stopPollingFallback()
  remoteTimers.forEach((timer) => clearTimeout(timer))
  remoteTimers.clear()
  if (!trtc) return
  const current = trtc
  trtc = null
  roomReady.value = false
  Promise.resolve()
    .then(() => current.exitRoom())
    .catch(() => {})
    .then(() => current.destroy())
    .catch(() => {})
}

/* 收尾：把剩下的分片传完再断开 TRTC，退出前不留下半截音轨 */
async function finishRecording() {
  if (!tracks.size) return
  try {
    await stopRecording({ silent: true })
  } catch (e) {
    showToast({ message: `保存录音失败：${e.message}`, tone: 'error' })
  }
}

/* 暂时离开：会议继续，允许再回来 */
async function leaveMeeting() {
  leaveOpen.value = false
  const current = meeting.value
  await finishRecording()
  teardown()
  armedMeeting.clear()
  if (current) activeMeeting.set(current.id)
  showToast({ message: '已离开会议，会议仍在进行', tone: 'info' })
  router.push('/')
}

/* 结束会议：主持人收尾，会议进入已完成状态 */
async function endMeeting() {
  leaveOpen.value = false
  const current = meeting.value
  await finishRecording()
  teardown()
  armedMeeting.clear()
  if (!current) {
    router.push('/')
    return
  }
  try {
    await API.endMeeting(current.id, elapsed.value)
    showToast({ message: '会议已结束，录音与文字稿已保存', tone: 'success' })
  } catch (e) {
    showToast({ message: `结束会议失败：${e.message}`, tone: 'error' })
  }
  activeMeeting.set(current.id)
  router.push(`/meetings/${current.id}`)
}

let timers = []
onMounted(() => {
  load()
  timers = [setInterval(() => { if (meeting.value) elapsed.value += 1 }, 1000)]
})

onBeforeUnmount(() => {
  timers.forEach((timer) => clearInterval(timer))
  timers = []
  if (tracks.size) stopRecording({ silent: true }).catch(() => {})
  teardown()
})
</script>

<template>
  <PageHeader
    eyebrow="STEP 02 · 会议中"
    :title="meeting ? meeting.title : '会议室'"
    :meta="meta"
  >
    <template #actions>
      <FpTag v-if="meeting && recordingOn" type="danger" size="md">
        <span class="rec-dot-sm" />{{ isHost ? '录音中' : '主持人录音中' }}
      </FpTag>
      <FpButton v-if="meeting" variant="ghost" size="sm" @click="copyMeetingNo">
        <Icon name="copy" :size="15" />{{ meetingNoText }}
      </FpButton>
      <FpButton
        v-if="meeting && isHost"
        variant="glass"
        size="sm"
        :loading="locking"
        @click="toggleLock"
      >
        <Icon :name="locked ? 'unlock' : 'lock'" :size="15" />{{ locked ? '解除锁定' : '锁定会议' }}
      </FpButton>
      <FpButton variant="glass" :disabled="!meeting" @click="inviteOpen = true">
        <Icon name="link" :size="16" />邀请
      </FpButton>
      <FpButton variant="danger" :disabled="!meeting" @click="leaveOpen = true">
        <Icon name="phone-off" :size="16" />{{ isHost ? '结束' : '离开' }}
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在接入会议…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>无法进入会议</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push('/')">返回会议列表</FpButton>
    </div>
  </div>

  <template v-else-if="meeting">
    <div class="room-grid">
      <section class="tiles">
        <article
          v-for="(p, index) in participants"
          :key="p.id"
          class="tile reveal"
          :class="{ speaking: p.id === speakingId, muted: p.muted, self: index === 0 }"
          :style="{ animationDelay: `${index * 0.035}s` }"
        >
          <div class="tile-top">
            <div class="avatar" :style="{ '--c': p.c }">{{ p.name.charAt(0) }}</div>
            <div class="tile-id">
              <strong>{{ p.name }}</strong>
              <span>{{ p.role }}</span>
            </div>
          </div>
          <div class="tile-bottom">
            <div class="tile-tags">
              <FpTag v-if="p.id === speakingId" type="primary" size="sm">发言中</FpTag>
              <FpTag v-else-if="p.muted" type="danger" size="sm">已静音</FpTag>
              <FpTag v-else-if="p.tag" size="sm" effect="plain">{{ p.tag }}</FpTag>
              <FpTag v-else size="sm" effect="plain">在线</FpTag>
            </div>
            <div class="vol-bars">
              <i
                v-for="bar in 7"
                :key="bar"
                :class="{ on: volOn(p.id, bar) }"
                :style="{ height: `${volHeight(p.id, bar)}%` }"
              />
            </div>
          </div>
        </article>
      </section>

      <FpCard class="glass-card is-flush subs-panel reveal" :bordered="false" shadow="never">
        <div class="subs-head">
          <FpSegmented v-model="tab" :items="tabItems" size="sm" />
          <div class="subs-switch">
            <span class="text-dim">字幕</span>
            <FpSwitch :model-value="captions" size="sm" @update:model-value="setCaptions" />
          </div>
        </div>

        <div v-if="tab === 'subs'" ref="subListRef" class="subs-list" :style="{ fontSize: `${captionSize}px` }">
          <template v-if="captions">
            <div v-for="item in subs" :key="item.id" class="sub-item">
              <div class="avatar" :style="{ '--c': pById(item.pid).c }">
                {{ pById(item.pid).name.charAt(0) }}
              </div>
              <div>
                <div class="sub-meta">
                  <strong>{{ pById(item.pid).name }}</strong>
                  <time>{{ fmtTime(item.t) }}</time>
                </div>
                <div class="sub-text" :class="{ draft: item.draft }">{{ item.text }}</div>
              </div>
            </div>
            <FpEmpty
              v-if="!subs.length"
              description="还没有字幕，开口说话就会生成"
              :image-size="56"
            />
          </template>
          <FpEmpty v-else description="字幕已关闭" :image-size="64" />
        </div>

        <div v-else class="subs-list">
          <div v-for="item in participants" :key="item.id" class="member-row">
            <div class="avatar sm" :style="{ '--c': item.c }">{{ item.name.charAt(0) }}</div>
            <div class="member-id">
              <strong>{{ item.name }}</strong>
              <span>{{ item.role }}</span>
            </div>
            <span class="ico-slot" :style="{ color: item.muted ? 'var(--color-text-tertiary)' : 'var(--color-accent)' }">
              <Icon :name="item.muted ? 'mic-off' : 'mic'" :size="15" />
            </span>
          </div>
        </div>

      </FpCard>
    </div>

    <div class="ctrlbar">
      <button type="button" class="ctrl" :class="{ active: selfMuted }" :disabled="!roomReady" @click="toggleMute">
        <span class="ctrl-ico"><Icon :name="selfMuted ? 'mic-off' : 'mic'" :size="20" /></span>
        <span>{{ selfMuted ? '已静音' : '静音' }}</span>
      </button>
      <button type="button" class="ctrl" :class="{ active: denoiseOn }" :disabled="!roomReady" @click="toggleDenoise">
        <span class="ctrl-ico"><Icon name="headphones" :size="20" /></span>
        <span>降噪</span>
      </button>
      <button type="button" class="ctrl" :disabled="!roomReady" @click="openDevices">
        <span class="ctrl-ico"><Icon name="sliders" :size="20" /></span>
        <span>设备</span>
      </button>
      <button
        v-if="isHost"
        type="button"
        class="ctrl rec"
        :class="{ on: recording }"
        @click="toggleRecording"
      >
        <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
        <span>{{ recording ? '录音中' : '录音' }}</span>
      </button>
      <button v-else type="button" class="ctrl" disabled>
        <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
        <span>{{ recordingOn ? '主持人录音中' : '未录音' }}</span>
      </button>
      <button type="button" class="ctrl" :class="{ active: captions }" @click="setCaptions(!captions)">
        <span class="ctrl-ico"><Icon name="captions" :size="20" /></span>
        <span>字幕</span>
      </button>
      <button type="button" class="ctrl" @click="inviteOpen = true">
        <span class="ctrl-ico"><Icon name="link" :size="20" /></span>
        <span>邀请</span>
      </button>
      <span class="ctrl-bar-sep" />
      <div class="ctrl-status">
        <span
          class="rec-dot"
          :style="{
            background: recordingOn ? 'var(--color-danger)' : 'var(--color-text-tertiary)',
            animation: recordingOn ? 'blink 2s infinite' : 'none'
          }"
        />
        <span v-if="isHost">
          {{ recording ? `录音中 · ${trackStats.live} 路音轨` : '录音已停止 · 参会者仍可继续' }}
        </span>
        <span v-else>
          {{ recordingOn ? '主持人正在录音 · 你这边无需上传' : '本场未录音' }}
        </span>
      </div>
      <button type="button" class="ctrl danger" @click="leaveOpen = true">
        <span class="ctrl-ico"><Icon name="phone-off" :size="20" /></span>
        <span>{{ isHost ? '结束' : '离开' }}</span>
      </button>
    </div>
  </template>

  <FpModal v-model:visible="inviteOpen" title="邀请参会者">
    <template #header>
      <h3 class="modal-title">邀请参会者</h3>
    </template>
    <div class="invite-no">
      <div>
        <span class="label">会议号</span>
        <strong class="invite-no-value mono">{{ meetingNoText }}</strong>
      </div>
      <FpButton size="sm" variant="glass" @click="copyMeetingNo">
        <Icon name="copy" :size="14" />复制
      </FpButton>
    </div>
    <div class="label">邀请链接</div>
    <FpInput v-model="inviteLink" readonly />
    <p class="modal-note" style="margin: 12px 0 0">
      {{ locked ? '当前已锁定会议，需先解除锁定对方才能加入。' : '对方把链接粘贴到首页的「加入会议」即可入会。' }}
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="inviteOpen = false">关闭</FpButton>
      <FpButton variant="primary" @click="copyLink">复制链接</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="deviceOpen" title="会议设备">
    <template #header>
      <h3 class="modal-title">会议设备</h3>
    </template>
    <div v-if="deviceLoading" class="state-panel">
      <span class="spinner" />
      <span>正在读取设备…</span>
    </div>
    <template v-else>
      <div class="invite-no">
        <div>
          <span class="label">麦克风</span>
          <strong class="invite-no-value mono">{{ micList.length }} 个可用设备</strong>
        </div>
      </div>
      <FpSelect
        :model-value="currentMic"
        :options="micList"
        size="sm"
        placeholder="选择麦克风"
        @update:model-value="switchMic"
      />
      <div class="invite-no" style="margin-top: 16px">
        <div>
          <span class="label">扬声器</span>
          <strong class="invite-no-value mono">{{ speakerList.length }} 个可用设备</strong>
        </div>
      </div>
      <FpSelect
        :model-value="currentSpeaker"
        :options="speakerList"
        size="sm"
        placeholder="选择扬声器"
        @update:model-value="switchSpeaker"
      />
    </template>
    <template #footer>
      <FpButton variant="ghost" @click="deviceOpen = false">关闭</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="leaveOpen" :title="isHost ? '结束会议' : '离开会议'">
    <template #header>
      <h3 class="modal-title">{{ isHost ? '结束这场会议？' : '离开会议？' }}</h3>
    </template>
    <p v-if="isHost" class="modal-note">
      结束会议会停止录音与字幕，所有参会者一起退出。
    </p>
    <p v-else class="modal-note">
      离开后会议继续进行，可以用会议号重新加入。
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="leaveOpen = false">取消</FpButton>
      <FpButton v-if="isHost" variant="glass" @click="leaveMeeting">暂时离开</FpButton>
      <FpButton variant="danger" @click="isHost ? endMeeting() : leaveMeeting()">
        {{ isHost ? '结束会议' : '离开会议' }}
      </FpButton>
    </template>
  </FpModal>
</template>
