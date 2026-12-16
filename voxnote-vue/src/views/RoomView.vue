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
/* 已经写进服务端的本机字幕指纹：轮询把自己写的那句再拉回来时按指纹跳过 */
let subSeq = 0
const postedCaptions = new Set()
let subPosting = Promise.resolve()

function captionKey(item) {
  return `${item.pid}|${item.t}|${item.text}`
}
let trtc = null
let localUserId = ''
let recorder = null
let recChunks = []
let recStartedAt = 0
/* 逐人分轨：每段录音单独一个资产，part 递增，offset 相对会议开始 */
let recPart = 0
let recOffsetMs = 0
let captionUnsubscribe = null

const tabItems = [
  { label: '实时字幕', value: 'subs' },
  { label: '参会者', value: 'members' }
]

const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
const meetingNoText = computed(() => fmtMeetingNo(meeting.value && meeting.value.meetingNo) || '—')
const locked = computed(() => Boolean(meeting.value && meeting.value.locked))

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
  })
  trtc.on(EVT.REMOTE_AUDIO_AVAILABLE, ({ userId }) => {
    upsertRemote(userId)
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
    recording.value = typeof arm.recording === 'boolean' ? arm.recording : Boolean(current.recording)
    captions.value = typeof arm.captions === 'boolean' ? arm.captions : true

    await enterRoom(current)

    if (recording.value) await startLocalRecording()
    if (captions.value) await startCaptionFeed()

    const feed = await API.fetchSubtitles(current.id, 0).catch(() => ({ items: [], cursor: 0 }))
    subCursor = feed.cursor || 0
    applySubtitles(feed.items || [], true)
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
    const fresh = data.items.filter((item) => !postedCaptions.has(captionKey(item)))
    if (fresh.length) applySubtitles(fresh, false)
    subCursor = typeof data.cursor === 'number' ? data.cursor : subCursor
  } catch (e) {
    /* 轮询失败静默，下一轮重试 */
  }
}

async function toggleMute() {
  if (!trtc || !roomReady.value) return
  const next = !selfMuted.value
  try {
    if (next) await trtc.muteLocalAudio()
    else await trtc.unmuteLocalAudio()
    selfMuted.value = next
    // 静音期间录音暂停，避免录进去一段空白
    if (recorder && recorder.state !== 'inactive') {
      if (next) recorder.pause()
      else recorder.resume()
    }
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
    /* 本地录音也绑着麦克风，切换后分段保存，避免继续录旧设备 */
    if (recorder) {
      await stopLocalRecording().catch(() => {})
      await startLocalRecording()
      showToast({ message: '麦克风已切换，录音已分段保存', tone: 'success' })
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

/* 本地录音：录自己的麦克风，文件留在本机，不产生云端费用 */
async function startLocalRecording() {
  if (recorder) return
  if (!window.voxnote || !window.voxnote.recording) {
    recording.value = false
    showToast({ message: '本地录音仅在桌面端可用', tone: 'warning' })
    return
  }
  try {
    /* 录音固定单声道：与上行音轨保持一致，后续做 16 kHz 识别也不用再降混 */
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        ...(micId.value ? { deviceId: { exact: micId.value } } : {})
      }
    })
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm'
    recChunks = []
    recStartedAt = Date.now()
    recOffsetMs = Math.round(elapsed.value * 1000)
    recPart += 1
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) recChunks.push(event.data)
    }
    recorder.start(2000)
    recording.value = true
  } catch (e) {
    recording.value = false
    showToast({ message: `录音启动失败：${e.message}`, tone: 'error' })
  }
}

async function stopLocalRecording() {
  if (!recorder) return null
  const active = recorder
  recorder = null
  const blob = await new Promise((resolve) => {
    active.onstop = () => resolve(new Blob(recChunks, { type: active.mimeType || 'audio/webm' }))
    active.stop()
  })
  active.stream.getTracks().forEach((track) => track.stop())
  recording.value = false

  const durationSec = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000))
  const buffer = await blob.arrayBuffer()
  const saved = await window.voxnote.recording.save(
    {
      meetingId: meeting.value.id,
      userId: localUserId,
      mimeType: blob.type,
      durationSec,
      startedAt: new Date(recStartedAt).toISOString()
    },
    buffer
  )
  recChunks = []

  /* 本地已落盘，再把这一段作为逐人资产传回服务端；失败不影响本地文件 */
  let asset = null
  if (meeting.value) {
    try {
      asset = await API.uploadAsset(meeting.value.id, blob, {
        pid: localUserId,
        part: recPart,
        offsetMs: recOffsetMs,
        durationMs: durationSec * 1000
      })
    } catch (e) {
      asset = null
    }
  }
  return { saved, asset }
}

async function toggleRecording() {
  if (recorder) {
    try {
      const result = await stopLocalRecording()
      const asset = result && result.asset
      const saved = result && result.saved
      if (asset) {
        showToast({
          message: `录音已保存并上传（${Math.max(1, Math.round(asset.sizeBytes / 1024))} KB）`,
          tone: 'success'
        })
      } else {
        showToast({
          message: saved ? '录音已保存在本机，上传到服务端失败' : '录音已停止',
          tone: 'warning'
        })
      }
    } catch (e) {
      showToast({ message: `保存录音失败：${e.message}`, tone: 'error' })
    }
    return
  }
  await startLocalRecording()
  if (recording.value) {
    showToast({ message: '录音已开始，停止后会作为你的音轨上传', tone: 'success' })
  }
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

  /* 串行写入，避免并发 POST 把字幕顺序写乱 */
  const key = captionKey(item)
  postedCaptions.add(key)
  subPosting = subPosting
    .then(() =>
      API.appendSubtitles(meeting.value.id, [
        { pid: item.pid, t: item.t, text: item.text, draft: item.draft }
      ])
    )
    .catch(() => {
      postedCaptions.delete(key)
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

/* 收尾：先把本地录音落盘并上传，再断开 TRTC */
async function finishRecording() {
  if (!recorder) return
  try {
    const result = await stopLocalRecording()
    const asset = result && result.asset
    const saved = result && result.saved
    if (asset) {
      showToast({
        message: `录音已保存并上传（${Math.max(1, Math.round(asset.sizeBytes / 1024))} KB）`,
        tone: 'success'
      })
    } else if (saved) {
      showToast({ message: '录音已保存在本机，上传失败', tone: 'warning' })
    }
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
  timers = [
    setInterval(() => { if (meeting.value) elapsed.value += 1 }, 1000),
    setInterval(pollSubtitles, 5000)
  ]
})

onBeforeUnmount(() => {
  timers.forEach((timer) => clearInterval(timer))
  timers = []
  if (recorder) stopLocalRecording().catch(() => {})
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
      <FpTag v-if="meeting && recording" type="danger" size="md">
        <span class="rec-dot-sm" />录音中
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
      <button type="button" class="ctrl rec" :class="{ on: recording }" @click="toggleRecording">
        <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
        <span>{{ recording ? '录音中' : '已停止' }}</span>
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
            background: recording ? 'var(--color-danger)' : 'var(--color-text-tertiary)',
            animation: recording ? 'blink 2s infinite' : 'none'
          }"
        />
        <span>
          {{ recording ? `录音中 · ${participants.length} 路音轨` : '录音已停止 · 参会者仍可继续' }}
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
