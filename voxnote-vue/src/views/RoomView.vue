<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import TRTC from 'trtc-sdk-v5'
import PageHeader from '../components/PageHeader.vue'
import AsrModelSources from '../components/AsrModelSources.vue'
import AsrSetupModal from '../components/AsrSetupModal.vue'
import { API, API_BASE } from '../data/api'
import {
  hasSeenMeetingAsrPrompt,
  markMeetingAsrPrompt,
  markStartupAsrPrompt
} from '../data/asrSetup'
import { authToken } from '../data/http'
import { activeMeeting, armedMeeting } from '../data/session'
import { enterLiveRoom, leaveLiveRoom, registerLeaveHandler } from '../data/liveRoom'
import { avatarSrc, displayName, fetchRtcCredential } from '../data/auth'
import { loadSettings, saveSettings } from '../data/settings'
import { normalizeBubbleStyle } from '../data/bubbleStyles'
import { createObsBridge } from '../data/obsBridge'
import { createEnhancedMic, normalizeDenoiseMode, DENOISE_LABELS, DENOISE_MODES } from '../data/denoise'
import { recordDiagnostic } from '../data/diagnostics'
import { avatarColor, fmtMeetingNo, inviteUrl } from '../utils/meeting'
import { effectivePostModel } from '../utils/asr'
import { copyText } from '../utils/clipboard'
import { playTestTone } from '../utils/audio'
import { qrSvg } from '../utils/qrcode'
import * as OpenCC from 'opencc-js'

/* Qwen3-ASR 对部分口音/音频会输出繁体（如“開放時間”），统一转简体后再上屏与广播 */
const toSimplified = (() => {
  try {
    const convert = OpenCC.Converter({ from: 't', to: 'cn' })
    return (text) => convert(String(text || ''))
  } catch (e) {
    return (text) => String(text || '')
  }
})()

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
/* 降噪三档：off / standard / enhanced（本地 WASM）。会中点击控制条按钮循环切换 */
const denoiseMode = ref(normalizeDenoiseMode(loadSettings()))
const denoiseOn = computed(() => denoiseMode.value !== 'off')
const denoiseEngine = ref('')
const recording = ref(true)
const inviteOpen = ref(false)
const leaveOpen = ref(false)
/* 结束会议确认弹窗：主持人可在结束前自行选择会后识别模型 */
const endPostStatus = ref(null)
const endPostChoice = ref('auto')
const endPostLoading = ref(false)
const deviceOpen = ref(false)
const deviceLoading = ref(false)
const micList = ref([])
const speakerList = ref([])
const currentMic = ref('')
const currentSpeaker = ref('')
const inviteLink = ref('')
/* 邀请二维码跟着实际访问地址走，手机扫码即可打开落地页 */
const inviteQr = computed(() => qrSvg(inviteLink.value, { cellSize: 4, margin: 1 }))
const subListRef = ref(null)
/* 字幕自动跟随：用户往上翻看历史时暂停跟随并显示「回到最新」提示，避免看起来像卡住不动 */
const subsFollowPaused = ref(false)
const subsUnread = ref(0)
const volumes = ref({})
const selfMuted = ref(false)
const connectionState = ref('')
/* 成员端看到的主持人临时离线提示：短暂网络波动先等待重连，不立即结束会议 */
const hostReconnecting = ref(false)
/* 网络质量：TRTC 每 2 秒上报一次，连续几次同向变化才判定，避免单次抖动误报 */
const netQuality = ref(0)
const netLoss = ref(0)
const netRtt = ref(0)
let badNetSamples = 0
let goodNetSamples = 0
let netWarned = false
/* roomReady = 已经进房，界面可以先出来；micReady = 麦克风也打开了，控制条才可用 */
const roomReady = ref(false)
const micReady = ref(false)
const micOpening = ref(false)
const locking = ref(false)
/* 接入过程分阶段提示，让“卡住”变成“有进展” */
const joinStage = ref('正在接入会议…')
/* OBS 联动：只做 OBS → 声笺 单向，OBS 只录画面，音频仍由声笺分轨负责 */
const obsStatus = ref('idle')
const obsRecording = ref(false)
const recordingPaused = ref(false)
/* 议程与计时：倒计时以服务端下发的 startedAtMs 为准，本地每秒刷新 */
const agenda = ref({ items: [], index: -1, startedAtMs: 0 })
const agendaNow = ref(Date.now())
const muteAllOpen = ref(false)
const mutingAll = ref(false)
/* 成员端看到的主持人暂停录音状态（录音仍开启，只是暂停出分片） */
const remoteRecordingPaused = ref(false)
let lastRecState = ''

const captionSize = ref(loadSettings().captionSize || 16)
/* 字幕位置与提示音来自设置页 */
const captionPos = ref(loadSettings().captionPosition === 'top' ? 'top' : 'bottom')
/* 字幕气泡皮肤：设置页切换后立即生效，样式本体见 app.css 的 [data-bubble-style] 规则 */
const captionBubble = ref(normalizeBubbleStyle(loadSettings().captionBubble))
/* OBS 联动的配置指纹：端口 / 密码 / 开关任一变化都要用新配置重连 */
function obsConfigKey(cfg) {
  return `${cfg && cfg.obsSync ? '1' : '0'}|${Number(cfg && cfg.obsPort) || 4455}|${(cfg && cfg.obsPassword) || ''}`
}
let lastObsConfigKey = ''
let obsRestartTimer = null

/* 会中打开设置抽屉改动后立刻生效（不必退出会议重进）：
 * 字幕字号 / 位置同步到字幕区；OBS 端口 / 密码 / 开关变化时重建 OBS 连接 */
function onSettingsUpdated(event) {
  const next = (event && event.detail) || loadSettings()
  captionSize.value = Number(next.captionSize) || 16
  captionPos.value = next.captionPosition === 'top' ? 'top' : 'bottom'
  captionBubble.value = normalizeBubbleStyle(next.captionBubble)
  const key = obsConfigKey(next)
  if (key !== lastObsConfigKey) {
    lastObsConfigKey = key
    /* 输入密码时每个字符都会触发保存，稍等片刻再按最终配置重连，避免半截密码反复报错 */
    if (obsRestartTimer) clearTimeout(obsRestartTimer)
    obsRestartTimer = setTimeout(() => {
      obsRestartTimer = null
      if (obsBridge) stopObsSync()
      startObsSync()
    }, 700)
  }
}
let toneCtx = null

/* 提示音：入会 / 离会 / 静音各一声，设置页关掉「提示音」后完全静默 */
function playTone(kind) {
  if (!loadSettings().sounds) return
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    if (!toneCtx) toneCtx = new Ctx()
    const now = toneCtx.currentTime
    /* 录音四类提示音：开始 / 继续为两声上行，暂停为下行，停止为收尾低音；入会 / 离会 / 静音保持单音 */
    const notes =
      {
        leave: [[420, 0, 0.18]],
        mute: [[300, 0, 0.18]],
        join: [[660, 0, 0.18]],
        'rec-recording': [[660, 0, 0.12], [880, 0.14, 0.16]],
        'rec-resumed': [[660, 0, 0.12], [880, 0.14, 0.16]],
        'rec-paused': [[520, 0, 0.14], [380, 0.16, 0.18]],
        'rec-stopped': [[440, 0, 0.14], [280, 0.16, 0.22]]
      }[kind] || [[660, 0, 0.18]]
    notes.forEach(([freq, offset, duration]) => {
      const osc = toneCtx.createOscillator()
      const gain = toneCtx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const start = now + offset
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
      osc.connect(gain)
      gain.connect(toneCtx.destination)
      osc.start(start)
      osc.stop(start + duration + 0.02)
    })
  } catch (e) {
    /* 音频上下文不可用时静默 */
  }
}

/* 字幕延迟：字幕携带的会议时间戳与本机进行计时之差，超过 5 秒提示 */
const captionLag = ref(0)
const lagVisible = computed(() => captions.value && captionLag.value > 5)
let lastCaptionAt = 0

/* 实时字幕（Qwen3-ASR 本地模型，主持人端统一识别）：
 * 草稿经 SSE caption_draft 全员实时可见（只广播不落库），句末定稿经 caption 广播并入库；
 * 客户端按 draftId 把对应草稿原地替换为正式字幕；定稿为空/失败时收到 caption_discard 撤稿 */
const activeDrafts = new Map() // draftId -> { id, pid, seq }
const settledDraftIds = new Set()
let subCursor = 0
let subSeq = 0
/* 字幕去重：优先按服务端 seq 去重（相同文本重复出现也不会误丢），
 * 同时保留指纹兜底兼容旧服务端 / 本机定稿回推 */
const seenCaptions = new Set()
const seenCaptionSeqs = new Set()
/* 当前会议已见过的最大字幕 seq：EventSource 自动重连会复用它建连时的旧 after 游标，
 * 服务端因此重放整段历史；按 seq 单调前进可挡住旧字幕回灌，避免冲掉当前最新字幕 */
let highestCaptionSeq = 0
let captionPostChain = Promise.resolve()
let captionEventOff = null
let captionModelOff = null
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
let pendingCaptionAfterSetup = false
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
const captionEngineState = ref({ state: 'idle', message: '' })
/* 主持人端字幕音频采集：pid -> { ctx, source, processor, sink, stream, ... } */
const captionTaps = new Map()
let captionTapTimer = null
const captionTapTimers = new Set()
let captionOwnStream = null

function captionKey(item) {
  return `${item.pid}|${item.t}|${item.text}`
}

function trimSeenSet(set, limit = 4000, dropCount = 1000) {
  if (set.size <= limit) return
  let drop = dropCount
  set.forEach((value) => {
    if (drop > 0) {
      set.delete(value)
      drop -= 1
    }
  })
}

function rememberCaption(item) {
  const seq = item && item.seq !== undefined && item.seq !== null ? Number(item.seq) : NaN
  const hasSeq = Number.isFinite(seq)
  if (hasSeq && seenCaptionSeqs.has(seq)) return false
  const key = captionKey(item)
  if (seenCaptions.has(key)) {
    if (hasSeq) {
      seenCaptionSeqs.add(seq)
      trimSeenSet(seenCaptionSeqs)
    }
    return false
  }
  seenCaptions.add(key)
  if (hasSeq) seenCaptionSeqs.add(seq)
  trimSeenSet(seenCaptions)
  trimSeenSet(seenCaptionSeqs)
  return true
}

let trtc = null
let localUserId = ''
let eventStream = null
let captionTimer = null
let heartbeatTimer = null
/* SSE 活性看门狗：服务端每 15 秒发一次具名 ping；超过 45 秒完全没收到任何事件
 * 就认为长连接已经半开 / 僵死，主动重建并用 HTTP 按游标补齐字幕 */
const SSE_PING_STALE_MS = 45000
const SSE_WATCHDOG_MS = 8000
let sseWatchdogTimer = null
let lastSseActivityAt = 0
let subPollBusy = false
const remoteTimers = new Set()
let memberTimer = null
let obsBridge = null

/* 主持人按人分轨录音：pid → 一路独立的 MediaRecorder 与上传队列 */
const tracks = new Map()
const trackStats = ref({ live: 0, uploaded: 0, lost: 0, pending: 0 })

/* 每片 8 秒：断网最多丢这一片，不必等会议结束才传 */
const CHUNK_MS = 8000
/* 上传失败按 2/5/10/20/30 秒退避重试；退避用尽就暂停这一路，分片留在队列里等网络恢复续传 */
const CHUNK_RETRY_STEPS = [2000, 5000, 10000, 20000, 30000]
/* 停止录音后给剩余分片的收尾时间，超过才记为丢失 */
const FLUSH_MAX_MS = 15000

const tabItems = [
  { label: '实时字幕', value: 'subs' },
  { label: '参会者', value: 'members' }
]

const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
const endPostModels = computed(() =>
  endPostStatus.value && Array.isArray(endPostStatus.value.models) ? endPostStatus.value.models : []
)
const endPostHasInstalled = computed(() => endPostModels.value.some((item) => item.installed))
const meetingNoText = computed(() => fmtMeetingNo(meeting.value && meeting.value.meetingNo) || '—')
const locked = computed(() => Boolean(meeting.value && meeting.value.locked))

/* 当前议题与倒计时：超时显示 +mm:ss 并转为警示色 */
const currentAgenda = computed(() => {
  const state = agenda.value
  if (!state || !state.items || state.index < 0 || state.index >= state.items.length) return null
  const item = state.items[state.index]
  const totalMs = Math.max(1, Number(item.durationMin) || 0) * 60000
  const elapsedMs = Math.max(0, agendaNow.value - (Number(state.startedAtMs) || 0))
  const remainingMs = totalMs - elapsedMs
  const over = remainingMs < 0
  const abs = Math.abs(remainingMs)
  const mm = Math.floor(abs / 60000)
  const ss = Math.floor((abs % 60000) / 1000)
  return {
    item,
    index: state.index,
    total: state.items.length,
    over,
    text: `${over ? '+' : ''}${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  }
})

/* 录音只有主持人这一侧真实存在：成员看到的只是「主持人已开启录音」这个状态 */
const recordingOn = computed(() =>
  isHost.value ? recording.value : Boolean(meeting.value && meeting.value.recording)
)

/* ---------- 桌面端会中能力：全局快捷键、置顶悬浮窗、托盘常驻（网页版自动跳过） ---------- */
const desktopShell =
  typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.shortcuts && window.voxnote.float && window.voxnote.tray)
const floatOpen = ref(false)
let shellStarted = false
let shellCleanups = []

/* 悬浮窗发言人：当前音量大于阈值（10）的参会者，按「发言强度（音量）降序 → 主持人优先」排序，
 * 最多 3 位（主发言人 + 最多 2 位同时发言者）；托盘与悬浮窗共用同一份会中状态 */
const shellSpeakers = computed(() => {
  const list = []
  Object.keys(volumes.value).forEach((id) => {
    const volume = Number(volumes.value[id]) || 0
    if (volume <= 10) return
    const person = pById(id)
    const name = person.name || '参会者'
    list.push({
      pid: id,
      name,
      initial: name.charAt(0),
      avatar: person.avatar || '',
      c: person.c || avatarColor(id),
      role: person.role || '',
      host: person.role === '主持人',
      volume: Math.min(100, Math.round(volume))
    })
  })
  list.sort((a, b) => b.volume - a.volume || Number(b.host) - Number(a.host))
  return list.slice(0, 3)
})

const shellState = computed(() => {
  const m = meeting.value
  const current = currentAgenda.value
  return {
    title: m ? m.title : '会议进行中',
    elapsed: elapsed.value,
    muted: selfMuted.value,
    recording: recordingOn.value,
    recordingPaused: recordingPaused.value,
    isHost: isHost.value,
    agenda: current ? `${current.index + 1}/${current.total} · ${current.item.title} ${current.text}` : '',
    speakers: shellSpeakers.value
  }
})

async function startDesktopShell() {
  if (!desktopShell || shellStarted) return
  shellStarted = true
  const v = window.voxnote
  if (loadSettings().shortcuts !== false) {
    try {
      const result = await v.shortcuts.register()
      const items = (result && result.items) || []
      try {
        localStorage.setItem('voxnote-shortcut-status', JSON.stringify(items))
      } catch (e) {
        /* 本地记录失败不影响注册结果 */
      }
      const failed = items.filter((item) => !item.ok)
      if (failed.length) {
        showToast({
          message: `快捷键被占用：${failed.map((item) => item.accelerator).join('、')}`,
          tone: 'warning'
        })
      }
    } catch (e) {
      /* 注册失败不影响会议 */
    }
  }
  shellCleanups.push(
    v.shortcuts.on((payload) => {
      const id = payload && payload.id
      if (id === 'mute') toggleMute()
      else if (id === 'captions') setCaptions(!captions.value)
      else if (id === 'recording' && isHost.value) {
        /* 主持人快捷键：没在录音就开始录音，正在录音则暂停 / 继续 */
        if (tracks.size) togglePauseRecording()
        else toggleRecording()
      }
    })
  )
  shellCleanups.push(
    v.float.onAction((payload) => {
      const action = payload && payload.action
      if (action === 'mute') toggleMute()
      else if (action === 'closed') floatOpen.value = false
      else if (action === 'opened') floatOpen.value = true
    })
  )
  shellCleanups.push(
    v.tray.onAction((payload) => {
      const action = payload && payload.action
      if (action === 'mute') toggleMute()
      else if (action === 'leave-host') leaveOpen.value = true
      else if (action === 'leave') leaveMeeting()
    })
  )
  if (typeof v.window.onQuitRequested === 'function') {
    shellCleanups.push(v.window.onQuitRequested(handleQuitRequested))
  }
  try {
    await v.tray.enable(shellState.value)
  } catch (e) {
    /* 托盘创建失败时会议照常进行 */
  }
}

function stopDesktopShell() {
  if (!desktopShell || !shellStarted) return
  shellStarted = false
  shellCleanups.forEach((fn) => {
    try {
      fn()
    } catch (e) {
      /* 清理失败忽略 */
    }
  })
  shellCleanups = []
  window.voxnote.shortcuts.unregister().catch(() => {})
  window.voxnote.float.close().catch(() => {})
  window.voxnote.tray.disable().catch(() => {})
  floatOpen.value = false
}

async function toggleFloat() {
  if (!desktopShell) return
  try {
    if (floatOpen.value) {
      await window.voxnote.float.close()
      floatOpen.value = false
    } else {
      const result = await window.voxnote.float.open(shellState.value)
      if (result && result.opened === false) throw new Error(result.error || '悬浮窗不可用')
      floatOpen.value = true
    }
  } catch (e) {
    floatOpen.value = false
    showToast({ message: '悬浮窗不可用，已返回主窗口', tone: 'warning' })
  }
}

watch(shellState, (state) => {
  if (!desktopShell || !shellStarted) return
  /* 托盘菜单重建由主进程按关键字段去重；悬浮窗状态（含当前发言人）随时保持最新，
   * 这样主窗口最小化/隐藏后自动呼出的悬浮窗一出现就有正确的发言人信息 */
  window.voxnote.tray.update(state).catch(() => {})
  window.voxnote.float.update(state).catch(() => {})
})

/* 会前预览选好的麦克风直接带进会议 */
const micId = computed(() => {
  const value = loadSettings().mic
  return value && value !== 'default' ? value : ''
})

/* 丢包分级：1 级极好、2 级好、3 级较差、4 级很差、5 级极差
 * 3 级以下不打扰，3 级起在标题栏显示，并带上行丢包率作为依据 */
const netQualityText = computed(() => {
  if (!roomReady.value) return ''
  const loss = Number(netLoss.value) || 0
  const lossPct = loss >= 10 ? Math.round(loss) : loss.toFixed(1)
  const lossText = loss >= 1 ? ` · 丢包 ${lossPct}%` : ''
  if (netQuality.value >= 5) return `网络极差${lossText}`
  if (netQuality.value === 4) return `网络很差${lossText}`
  if (netQuality.value === 3) return `网络较差${lossText}`
  if (loss >= 5) return `丢包 ${lossPct}%`
  return ''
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
  if (netQualityText.value) items.push({ text: netQualityText.value })
  if (!isHost.value && hostReconnecting.value) items.push({ text: '主持人网络重连中…' })
  /* OBS 联动状态：只有主持人这一侧能看到连接情况 */
  if (isHost.value) {
    if (obsRecording.value) {
      items.push({ text: recordingPaused.value ? 'OBS 录制已暂停' : 'OBS 同步录制中' })
    } else if (obsStatus.value === 'connected') {
      items.push({ text: 'OBS 已连接' })
    } else if (obsStatus.value === 'connecting') {
      items.push({ text: 'OBS 连接中…' })
    } else if (obsStatus.value === 'error') {
      items.push({ text: 'OBS 连接失败' })
    }
  }
  if (isHost.value && recording.value && recordingPaused.value && !obsRecording.value) {
    items.push({ text: '录音已暂停' })
  }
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
    participants.value[0] || { name: '未知', role: '', c: '#8E8E93', avatar: '' }
  )
}

function isSelfSub(item) {
  return Boolean(item && item.pid && item.pid === localUserId)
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

/* 字幕列表滚动：默认跟随最新一条；用户往上翻看历史时暂停跟随并显示未读提示，
 * 滑回底部或点击「回到最新」后恢复自动跟随。
 * 注意：程序化设置 scrollTop 也会触发 scroll 事件，但此时距底部 < 阈值，不会误暂停。 */
let subsFollow = true
const SUBS_BOTTOM_GAP = 56
function onSubsScroll() {
  const el = subListRef.value
  if (!el) return
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < SUBS_BOTTOM_GAP
  if (nearBottom) {
    if (!subsFollow) {
      subsFollow = true
      subsFollowPaused.value = false
      subsUnread.value = 0
    }
  } else if (subsFollow) {
    subsFollow = false
    subsFollowPaused.value = true
  }
}
function noteNewSubs(count = 1) {
  if (!subsFollow && count > 0) subsUnread.value += count
}
function scrollSubs(force = false) {
  const shouldFollow = force || subsFollow
  if (!shouldFollow) return
  nextTick(() => {
    const el = subListRef.value
    if (!el) return
    if (!force && !subsFollow) return
    el.scrollTop = el.scrollHeight
    subsFollow = true
    subsFollowPaused.value = false
    subsUnread.value = 0
  })
}
function jumpToLatest() {
  subsFollow = true
  subsFollowPaused.value = false
  subsUnread.value = 0
  scrollSubs(true)
}
watch(tab, (value) => {
  if (value === 'subs') jumpToLatest()
})

function applySubtitles(items, replace) {
  let next = replace ? [] : subs.value.slice()
  let freshCount = 0
  if (replace) activeDrafts.clear()
  for (const item of items) {
    /* 服务端的字幕可能来自还没进过 TRTC 事件的参会者，先把人补进列表 */
    if (item.pid && item.pid !== localUserId) upsertRemote(item.pid)
    updateLag(item)
    const row = {
      pid: item.pid,
      t: item.t,
      text: item.text,
      draft: !!item.draft,
      id: `sub-${subSeq++}`
    }
    let replaceIndex = -1
    const draftId = item.draftId || ''
    if (!replace && draftId) {
      settledDraftIds.add(draftId)
      const info = activeDrafts.get(draftId)
      if (info) {
        activeDrafts.delete(draftId)
        replaceIndex = next.findIndex((sub) => sub.id === info.id)
      }
    }
    if (!replace && replaceIndex < 0) {
      /* 兼容不带 draftId 的定稿（旧版客户端 / 直接 POST /subtitles）：替换同一发言人最新的草稿 */
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].draft && next[i].pid === item.pid) {
          replaceIndex = i
          break
        }
      }
      if (replaceIndex >= 0) {
        for (const [key, info] of activeDrafts) {
          if (info.id === next[replaceIndex].id) activeDrafts.delete(key)
        }
      }
    }
    if (replaceIndex >= 0) {
      next[replaceIndex] = row
      if (!replace) freshCount += 1
    } else {
      next.push(row)
      if (!replace) freshCount += 1
    }
  }
  if (!replace) noteNewSubs(freshCount)
  subs.value = next.slice(-40)
  scrollSubs()
}

/* 收到一条字幕就刷新一次延迟；长时间没有新字幕时定期清零，避免提示一直挂着 */
function updateLag(item) {
  const t = Number(item && item.t)
  if (!Number.isFinite(t)) return
  lastCaptionAt = Date.now()
  captionLag.value = Math.round(Math.max(0, elapsed.value - t) * 10) / 10
}

function upsertRemote(userId) {
  if (!userId || userId === localUserId) return
  if (participants.value.some((item) => item.id === userId)) return
  participants.value.push({
    id: userId,
    name: `参会者 ${userId.slice(-4)}`,
    avatar: '',
    role: '参会者',
    c: avatarColor(userId),
    muted: false
  })
}

/* 参会者名字只在服务端成员表里：拉一次详情，把 TRTC userId 对应的真实姓名补上。
 * 多人同时进会时合并成一次请求，避免每个事件都打一次接口 */
function scheduleMemberRefresh() {
  if (memberTimer) clearTimeout(memberTimer)
  memberTimer = setTimeout(() => {
    memberTimer = null
    refreshMembers()
  }, 600)
}

async function refreshMembers() {
  const id = meeting.value && meeting.value.id
  if (!id) return
  try {
    const detail = await API.fetchMeetingDetail(id)
    const list = (detail && detail.participants) || []
    list.forEach((item) => {
      if (!item || !item.id) return
      const color = item.c || item.color
      const existing = participants.value.find((person) => person.id === item.id)
      if (existing) {
        if (item.name) existing.name = item.name
        if (item.role) existing.role = item.role
        if (color) existing.c = color
        if (typeof item.avatar === 'string') existing.avatar = item.avatar
        return
      }
      participants.value.push({
        id: item.id,
        name: item.name || `参会者 ${item.id.slice(-4)}`,
        avatar: item.avatar || '',
        role: item.role || '参会者',
        c: color || avatarColor(item.id),
        muted: false
      })
    })
  } catch (e) {
    /* 拉不到就保留占位名，不影响录音、字幕和音频链路 */
  }
}

function attachTrtcEvents() {
  const EVT = TRTC.EVENT || {}
  trtc.on(EVT.REMOTE_USER_ENTER, ({ userId }) => {
    upsertRemote(userId)
    playTone('join')
    /* 名字以服务端成员表为准，拉一次把占位名换成真实姓名 */
    scheduleMemberRefresh()
    showToast({ message: '有参会者进入房间', tone: 'info' })
  })
  trtc.on(EVT.REMOTE_USER_EXIT, ({ userId }) => {
    participants.value = participants.value.filter((item) => item.id !== userId)
    delete volumes.value[userId]
    playTone('leave')
    /* 人走了就收掉他这一路录音与字幕采集，资产随即定格 */
    if (tracks.has(userId)) stopTrack(userId).catch(() => {})
    disposeCaptionTap(userId)
  })
  trtc.on(EVT.REMOTE_AUDIO_AVAILABLE, ({ userId }) => {
    upsertRemote(userId)
    /* 主持人这边一收到远端音轨就挂上独立录音器，字幕开启时同步挂一路 PCM 采集 */
    attachRemoteTrack(userId)
    scheduleRemoteAttach(userId)
    attachCaptionTap(userId)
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
  /* 网络质量：连续 3 次（约 6 秒）劣化才判定为真差，恢复也要连续 3 次，
   * 提示音与 toast 都走 netToast 的 30 秒间隔，避免弱网下反复弹窗 */
  trtc.on(EVT.NETWORK_QUALITY, (payload) => {
    if (!joinedOnce || !payload) return
    const up = Number(payload.uplinkNetworkQuality) || 0
    netQuality.value = up
    netLoss.value = Number(payload.uplinkLoss) || 0
    netRtt.value = Number(payload.uplinkRTT) || 0
    recordDiagnostic('network', `等级 ${up} · 丢包 ${netLoss.value}% · RTT ${netRtt.value} ms`)
    if (up >= 3) {
      badNetSamples += 1
      goodNetSamples = 0
    } else if (up >= 1) {
      goodNetSamples += 1
      badNetSamples = 0
    }
    /* 4 级（很差）起才提示：3 级只上标题栏，足够让人察觉又不吵 */
    if (badNetSamples >= 3 && !netWarned && up >= 4) {
      netWarned = true
      reportEvent('network', {
        detail: `上行网络劣化：等级 ${up}，丢包 ${netLoss.value}%，RTT ${netRtt.value} ms`
      })
      netToast({ message: '网络质量下降，声音可能断续，可换个网络或靠近路由器', tone: 'warning' })
    }
    if (netWarned && goodNetSamples >= 3) {
      netWarned = false
      netToast({ message: '网络已恢复稳定', tone: 'success' })
    }
  })
  trtc.on(EVT.CONNECTION_STATE_CHANGED, (payload) => {
    const state = typeof payload === 'string' ? payload : (payload && payload.state) || ''
    /* 还没成功进过房时，SDK 的断开/重连只是首次接入过程中的状态，不算“掉线”，
     * 由 enterRoom 的超时统一收口，否则会一边进不去一边反复弹重连提示 */
    if (!joinedOnce) return
    /* 断开与重连中的处理一样：进入自愈流程，抖动由 beginReconnect 内部去噪 */
    if (state === 'DISCONNECTED' || state === 'RECONNECTING') {
      beginReconnect()
      return
    }
    connectionState.value = ''
    finishReconnect()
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

async function enterRoom(target, { rejoin = false } = {}) {
  const credential = await fetchRtcCredential()
  localUserId = credential.userId

  trtc = TRTC.create()
  attachTrtcEvents()
  trtc.enableAudioVolumeEvaluation(200)

  const numericRoomId = Number(String(target.roomId || target.id).replace(/\D/g, '')) || 1001
  const startedAt = Date.now()
  // 信令不可达时 SDK 会一直重试，这里必须自己收口，否则页面永远停在“正在接入会议”
  await withTimeout(
    trtc.enterRoom({
      sdkAppId: credential.sdkAppId,
      userId: credential.userId,
      userSig: credential.userSig,
      roomId: numericRoomId,
      scene: 'rtc'
    }),
    12000,
    '进房'
  )
  console.info(`[room] 进房耗时 ${Date.now() - startedAt} ms`)
  /* 进房成功就先让房间显示出来，麦克风在后台打开：
   * 采集初始化要 1~3 秒，不该把整个界面一起卡住 */
  roomReady.value = true
  joinedOnce = true
  /* 标记「会议进行中」：此后离开会议页的导航会被守卫拦下并确认 */
  enterLiveRoom({ id: target.id, title: target.title, isHost: Boolean(isHost.value) })

  if (rejoin) {
    /* 重进房时房间里的远端参会者由 SDK 重新发 REMOTE_USER_ENTER，这里补挂一次录音 */
    participants.value.forEach((item) => {
      if (item.id !== localUserId) scheduleRemoteAttach(item.id)
    })
    return
  }

  const startMuted =
    Boolean(loadSettings().autoMute) || (!isHost.value && Boolean(meeting.value && meeting.value.muted))
  participants.value = [
    {
      id: credential.userId,
      name: credential.displayName || displayName(),
      avatar: avatarSrc(),
      role: isHost.value ? '主持人' : '参会者',
      c: 'var(--color-accent)',
      muted: startMuted
    },
    ...participants.value
  ]
}

/* 增强降噪链路：一路 clone 给 TRTC 发布，原始流给主持人分轨录音，
 * 这样通话、录音、字幕识别听到的是同一份处理后的声音 */
let enhancedMic = null

async function disposeEnhancedMic() {
  if (!enhancedMic) return
  const mic = enhancedMic
  enhancedMic = null
  denoiseEngine.value = ''
  try {
    await mic.destroy()
  } catch (e) {
    /* 释放失败按已释放处理，避免卡住后续重开 */
  }
}

async function ensureEnhancedMic() {
  if (denoiseMode.value !== 'enhanced') {
    await disposeEnhancedMic()
    return
  }
  if (enhancedMic) return
  const mic = await createEnhancedMic({ deviceId: micId.value })
  enhancedMic = mic
  denoiseEngine.value = mic.engine
}

/* 起本地音频：增强档用本地 WASM 处理后的自定义音轨，
 * off / standard 仍交给 SDK 自带 3A（自定义音轨不会经过 TRTC 的音频处理） */
async function startLocalAudioOnce({ mute }) {
  await ensureEnhancedMic()
  const processed = enhancedMic ? enhancedMic.stream.getAudioTracks()[0] : null
  const option = {
    profile: 'standard',
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: denoiseMode.value === 'standard'
  }
  if (processed) {
    option.audioTrack = processed.clone()
  } else if (micId.value) {
    option.microphoneId = micId.value
  }
  await withTimeout(
    trtc.startLocalAudio({ publish: true, mute, option }),
    25000,
    '打开麦克风'
  )
  /* 本地音频（重新）建立：字幕采集据此换用新的本地上行音轨 */
  localAudioEpoch += 1
}

/* 打开麦克风：进房之后再采集，静音入会直接在 startLocalAudio 里带 mute，
 * 避免先开麦再说一句的瞬间漏音；重连回来保持当前静音状态。
 * 增强降噪失败时自动降级为标准降噪重试一次，不阻塞入会。 */
async function openMic({ rejoin = false } = {}) {
  if (!trtc) return
  const startMuted = rejoin
    ? selfMuted.value
    : Boolean(loadSettings().autoMute) || (!isHost.value && Boolean(meeting.value && meeting.value.muted))
  const startedAt = Date.now()
  micOpening.value = true
  try {
    let failure = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await startLocalAudioOnce({ mute: startMuted })
        failure = null
        break
      } catch (e) {
        failure = e
        if (denoiseMode.value !== 'enhanced') break
        await trtc.stopLocalAudio().catch(() => {})
        await disposeEnhancedMic()
        denoiseMode.value = 'standard'
        saveSettings({ denoiseMode: 'standard', enhanceDenoise: false })
        showToast({ message: '增强降噪不可用，已回退标准降噪', tone: 'warning' })
      }
    }
    if (failure) throw failure
    console.info(
      `[room] 打开麦克风耗时 ${Date.now() - startedAt} ms` +
        (denoiseEngine.value ? ` · 增强降噪 ${denoiseEngine.value}` : '')
    )
    if (startMuted) selfMuted.value = true
    micReady.value = true
  } catch (e) {
    showToast({ message: `麦克风打开失败：${e.message}`, tone: 'error' })
    throw e
  } finally {
    micOpening.value = false
  }
}

/* ---------- 断线自愈 ----------
 * SDK 先自己重连，20 秒还没结果就由我们退避重进房（1/2/4/8/16/30 秒），
 * 60 秒仍未恢复就收尾退出，避免页面永远卡在“重连中”。
 * 弱网抖动很常见：只有首次进房成功后才会启用自愈；3 秒内自愈当没发生，10 秒以上才提示。 */
const RECONNECT_GIVEUP_MS = 60000
const RECONNECT_STEPS = [1000, 2000, 4000, 8000, 16000, 30000]
/* 交给 SDK 自愈的时间：抖动时它往往一两秒就回来，不要抢着销毁重建 */
const SDK_SELF_HEAL_MS = 20000
/* 短于这个时长算抖动，不提示、不记事件 */
const NET_QUIET_MS = 3000
/* 断到这个时长才值得记账 */
const NET_NOTICE_MS = 10000
/* 断到这个时长才值得弹提示打扰用户，短抖动只在标题栏显示状态 */
const NET_RESTORE_TOAST_MS = 30000
/* 两条网络提示之间的最小间隔，避免 toast 刷屏 */
const NET_TOAST_GAP_MS = 30000
let reconnectTimer = null
let reconnectStartedAt = 0
let reconnectAttempt = 0
let lastNetToastAt = 0
/* 至少成功进过一次房，才谈得上“掉线重连”；首次进房阶段的抖动交给超时收口 */
let joinedOnce = false

function netToast(payload) {
  const now = Date.now()
  if (now - lastNetToastAt < NET_TOAST_GAP_MS) return
  lastNetToastAt = now
  showToast(payload)
}

function beginReconnect() {
  if (!meeting.value || !joinedOnce || reconnectStartedAt) return
  reconnectStartedAt = Date.now()
  reconnectAttempt = 0
  recordDiagnostic('reconnect', '连接中断，进入自愈流程')
  /* 抖动时只更新标题栏状态，不弹提示；真断久了才由 finishReconnect 或退出时提示 */
  connectionState.value = '重连中…'
  /* 远端音轨已经随断线消失，先把这几路收尾，重进房后重新挂新的音轨；
   * 主持人自己的麦克风是独立采集的，录音不中断 */
  tracks.forEach((state, pid) => {
    if (state.remote) stopTrack(pid).catch(() => {})
  })
  reconnectTimer = setTimeout(forceReenter, SDK_SELF_HEAL_MS)
}

function finishReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (!reconnectStartedAt) return
  const ms = Date.now() - reconnectStartedAt
  const reentered = reconnectAttempt > 0
  reconnectStartedAt = 0
  reconnectAttempt = 0
  connectionState.value = ''
  /* 连接恢复：录音里没传上去的分片从断点继续 */
  resumeUploads()

  /* 3 秒内自愈当抖动：不打扰、不记账 */
  if (ms < NET_QUIET_MS) return
  const seconds = Math.round(ms / 1000)
  recordDiagnostic('reconnect', `连接恢复，中断 ${seconds} 秒${reentered ? '（已重进房）' : ''}`)
  /* 只有断得够久才提示恢复；短抖动只记账不打扰 */
  if (ms >= NET_RESTORE_TOAST_MS) {
    netToast({ message: `网络已恢复，中断 ${seconds} 秒`, tone: 'success' })
  }
  /* 重进房的场景在 forceReenter 里已经记过，这里只补 SDK 自愈的记录 */
  if (!reentered && ms >= NET_NOTICE_MS) {
    reportEvent('reconnect', { detail: `网络中断 ${seconds} 秒后恢复` })
  }
}

function giveUpReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = null
  reconnectStartedAt = 0
  reconnectAttempt = 0
  connectionState.value = '连接已断开'
  const id = meeting.value && meeting.value.id
  finishRecording().catch(() => {})
  teardown()
  armedMeeting.clear()
  showToast({ message: '网络中断超过 60 秒，已退出会议', tone: 'warning' })
  if (id) {
    activeMeeting.set(id)
    router.push(`/meetings/${id}`)
  } else {
    router.push('/')
  }
}

async function forceReenter() {
  reconnectTimer = null
  if (!meeting.value || !reconnectStartedAt) return
  if (Date.now() - reconnectStartedAt > RECONNECT_GIVEUP_MS) {
    giveUpReconnect()
    return
  }

  const attempt = reconnectAttempt + 1
  reconnectAttempt = attempt
  connectionState.value = `重连中…（第 ${attempt} 次）`
  try {
    /* 丢掉旧实例，避免同一页面挂着两个 SDK 连接 */
    const old = trtc
    trtc = null
    roomReady.value = false
    micReady.value = false
    if (old) {
      await Promise.resolve().then(() => old.exitRoom()).catch(() => {})
      await Promise.resolve().then(() => old.destroy()).catch(() => {})
    }
    /* 重进房后参会者列表以 SDK 事件为准，先清掉可能已经离开的人 */
    participants.value = participants.value.filter((item) => item.id === localUserId)
    volumes.value = {}
    await enterRoom(meeting.value, { rejoin: true })
    await openMic({ rejoin: true })
    reportEvent('reconnect', { detail: `第 ${attempt} 次重进房成功` })
  } catch (e) {
    /* 失败按退避序列等下一轮，60 秒还没成就退出；这里只记账，不再弹提示 */
    reportEvent('reconnect', { detail: `第 ${attempt} 次重进房失败：${e.message}` })
  }

  if (!reconnectStartedAt) return
  const delay = RECONNECT_STEPS[Math.min(reconnectAttempt, RECONNECT_STEPS.length - 1)]
  reconnectTimer = setTimeout(forceReenter, delay)
}

async function load() {
  loading.value = true
  error.value = ''
  joinStage.value = '正在获取会议信息…'
  try {
    const target = route.params.id
    if (!target) {
      router.replace('/')
      return
    }

    let current = await API.fetchMeeting(target)
    /* 已结束（含异常结束、识别中、识别完成、已过期）的会议不再进入房间，统一回到详情页 */
    const endedStatuses = ['ready', 'expired', 'ended_unexpected', 'processing', 'partial_ready', 'ended']
    if (endedStatuses.includes(current.status)) {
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
    lastRecState = current.recording ? 'recording' : 'stopped'
    elapsed.value = current.durationSec || 0
    inviteLink.value = inviteUrl(current.inviteCode || current.id)

    /* 会前预览勾选的录音 / 字幕优先于会议默认值 */
    const arm = armedMeeting.options() || {}
    captions.value = typeof arm.captions === 'boolean' ? arm.captions : true
    /* 成员端不录音，只把主持人的录音状态拿过来展示 */
    recording.value = isHost.value
      ? (typeof arm.recording === 'boolean' ? arm.recording : Boolean(current.recording))
      : Boolean(current.recording)

    joinStage.value = '正在接入会议…'
    await enterRoom(current)
    /* 桌面端：进房成功后注册快捷键并启用托盘，离会时在 teardown 统一释放 */
    startDesktopShell()
    diagLog('meeting_joined', {
      meetingId: current.id,
      role: current.role,
      recording: Boolean(recording.value),
      captions: Boolean(captions.value),
      visibility: document.visibilityState
    })
    /* 进房成功就把界面放出来，麦克风在后台继续开，不再让用户对着“正在接入会议”干等 */
    loading.value = false
    const micTask = openMic().catch(() => null)

    /* 录音与字幕都要用同一支麦克风，等采集就绪再启动，避免抢设备 */
    await micTask
    if (isHost.value) {
      if (recording.value) await startRecording()
      /* 主持人是否录音以本地开关为准，顺手把状态同步给成员端 */
      else await API.setRecording(current.id, false).catch(() => {})
      /* 设置里开了 OBS 联动就接上；连不上不影响会中任何功能 */
      startObsSync()
    }
    scheduleMemberRefresh()
    let modelInfo = null
    if (window.voxnote && window.voxnote.captions && window.voxnote.captions.modelStatus) {
      modelInfo = await window.voxnote.captions.modelStatus().catch(() => null)
      if (modelInfo) captionModel.value = modelInfo
    }
    /* 首次参加会议：本机还没有任何语音识别模型时弹出引导（会议中 / 会议后模型可自行选择并下载） */
    let firstMeetingSetup = false
    if (modelInfo && window.voxnote && window.voxnote.captions && !hasSeenMeetingAsrPrompt()) {
      markMeetingAsrPrompt()
      markStartupAsrPrompt()
      const anyInstalled =
        Array.isArray(modelInfo.models) && modelInfo.models.some((item) => item.installed)
      if (!anyInstalled) {
        firstMeetingSetup = true
        asrSetupContext.value = isHost.value ? 'meeting' : 'member'
        pendingCaptionAfterSetup = Boolean(isHost.value && captions.value)
        if (isHost.value) captions.value = false
        captionModelOpen.value = false
        asrSetupOpen.value = true
      }
    }
    if (captions.value) {
      if (isHost.value && window.voxnote && window.voxnote.captions) {
        if (modelInfo && captionTarget.value.installed) {
          await startCaptionFeed()
        } else if (!firstMeetingSetup) {
          /* 会前勾选了字幕但本机还没有模型：引导下载，下载完成后自动开启 */
          captions.value = false
          openCaptionModelDialog()
        }
      }
      /* 成员端只显示字幕面板（由主持人电脑统一识别，经 SSE 实时广播），不需要模型 */
    }
    /* 主持人把当前字幕开关状态同步给全员（模型缺失没开起来 / 会前就关着时，成员端也跟着收起） */
    if (isHost.value) publishCaptionsState()

    const feed = await API.fetchSubtitles(current.id, 0).catch(() => ({ items: [], cursor: 0 }))
    subCursor = feed.cursor || 0
    highestCaptionSeq = 0
    ;(feed.items || []).forEach((item) => {
      const seq = Number(item && item.seq)
      if (Number.isFinite(seq) && seq > highestCaptionSeq) highestCaptionSeq = seq
      rememberCaption(item)
    })
    applySubtitles(feed.items || [], true)

    /* 实时字幕走事件流；连不上再降级成 5 秒轮询 */
    startEvents()
    startHeartbeat()
    reportEvent('join')
  } catch (e) {
    /* 进房、开麦、签发凭证这些失败多半是到语音服务的网络不通，给出可操作的提示 */
    const raw = String((e && e.message) || '进入会议失败')
    error.value = /进房|麦克风|凭证|网络|账号服务/.test(raw)
      ? `${raw}，请检查网络或代理后重试`
      : raw
    diagLog('meeting_enter_failed', { error: raw.slice(0, 200) })
    meeting.value = null
    teardown()
  } finally {
    loading.value = false
  }
}

/* 接收一条远端字幕：丢弃旧 seq 的重放；本机已显示的定稿被 SSE 推回时按指纹跳过，
 * 但仍推进 highestCaptionSeq，保证后续字幕继续单调接收 */
function ingestCaptionItem(item) {
  const seq = Number(item && item.seq)
  if (Number.isFinite(seq)) {
    if (seq <= highestCaptionSeq) return false
    highestCaptionSeq = seq
  }
  return rememberCaption(item)
}

async function pollSubtitles() {
  if (subPollBusy || !meeting.value || !roomReady.value) return
  subPollBusy = true
  try {
    const data = await API.fetchSubtitles(meeting.value.id, subCursor)
    if (!data || !Array.isArray(data.items)) return
    const fresh = data.items.filter((item) => ingestCaptionItem(item))
    if (fresh.length) applySubtitles(fresh, false)
    if (typeof data.cursor === 'number') subCursor = Math.max(subCursor, data.cursor)
  } catch (e) {
    /* 轮询失败静默，下一轮重试 */
  } finally {
    subPollBusy = false
  }
}

function markSseActivity() {
  lastSseActivityAt = Date.now()
}

function stopEventWatchdog() {
  if (!sseWatchdogTimer) return
  clearInterval(sseWatchdogTimer)
  sseWatchdogTimer = null
}

function startEventWatchdog() {
  stopEventWatchdog()
  sseWatchdogTimer = setInterval(() => {
    if (!meeting.value || !roomReady.value || captionTimer) return
    if (!eventStream) {
      restartEvents('missing')
      return
    }
    const silentMs = Date.now() - lastSseActivityAt
    if (silentMs > SSE_PING_STALE_MS) {
      diagLog('sse_stale_reconnect', {
        meetingId: meeting.value.id,
        role: currentRole(),
        silentMs,
        cursor: subCursor
      })
      restartEvents('stale_watchdog')
    }
  }, SSE_WATCHDOG_MS)
}

function restartEvents(reason) {
  if (!meeting.value || !roomReady.value) return
  diagLog('sse_restart', {
    meetingId: meeting.value.id,
    role: currentRole(),
    reason,
    cursor: subCursor
  })
  startEvents()
  /* 立即走一次 HTTP 补齐，不必等新长连接把 backlog 推完 */
  pollSubtitles()
}

/* 回到前台 / 网络恢复 / 重新聚焦时调用：补拉漏掉的字幕，并检查长连接是否已经僵死 */
function resumeSubtitleSync(reason) {
  if (!meeting.value || !roomReady.value) return
  pollSubtitles()
  if (captionTimer) return
  if (!eventStream || Date.now() - lastSseActivityAt > SSE_PING_STALE_MS - 5000) {
    restartEvents(reason)
  }
}

/* SSE 事件流：字幕与录音状态由服务端主动推，延迟从 5 秒降到一次网络往返。
 * 断线 / 半开连接由 EventSource 自动重连 + onOpen 补拉 + 看门狗三保险恢复。 */
function startEvents() {
  stopEvents()
  stopPollingFallback()
  if (!meeting.value) return
  const meetingId = meeting.value.id
  let opened = false
  lastSseActivityAt = Date.now()

  eventStream = API.subscribeEvents(meetingId, {
    after: subCursor,
    onCaption(item) {
      markSseActivity()
      const cursorValue = Number(item && item.cursor)
      const hasCursor = Number.isFinite(cursorValue)
      if (hasCursor) subCursor = Math.max(subCursor, cursorValue)
      if (!ingestCaptionItem(item)) return
      if (!hasCursor) subCursor += 1
      applySubtitles([item], false)
    },
    onCaptionDraft(item) {
      markSseActivity()
      applyCaptionDraft(item)
    },
    onCaptionDiscard(item) {
      markSseActivity()
      applyCaptionDiscard(item)
    },
    onCursor(payload) {
      markSseActivity()
      const cursor = Number(payload && payload.cursor)
      if (Number.isFinite(cursor)) subCursor = Math.max(subCursor, cursor)
    },
    onPing() {
      markSseActivity()
    },
    onCaptions(payload) {
      markSseActivity()
      if (!payload) return
      applyHostCaptionsState(payload.captions)
    },
    onRecording(payload) {
      markSseActivity()
      if (!payload) return
      /* 录音开始 / 暂停 / 继续 / 停止：全员按状态变化播放提示音（不入分轨） */
      const state = payload.state || (payload.recording ? 'recording' : 'stopped')
      if (state && state !== lastRecState) {
        lastRecState = state
        playTone(`rec-${state}`)
      }
      if (isHost.value || !meeting.value) return
      remoteRecordingPaused.value = state === 'paused'
      meeting.value = { ...meeting.value, recording: Boolean(payload.recording) }
    },
    onAgenda(payload) {
      markSseActivity()
      applyAgenda(payload)
    },
    onMember(payload) {
      markSseActivity()
      if (!payload) return
      /* 全员静音：除主持人外全部静音；被静音端提示后可自行解除 */
      if (payload.action === 'mute-all') {
        if (!isHost.value) {
          if (trtc) trtc.updateLocalAudio({ mute: true }).catch(() => {})
          selfMuted.value = true
          showToast({ message: '主持人已将你静音，可自行解除', tone: 'warning' })
        }
        participants.value = participants.value.map((item) => {
          if (item.id === localUserId) return isHost.value ? item : { ...item, muted: true }
          if (item.role === '主持人') return item
          return { ...item, muted: true }
        })
        return
      }
      const mine = payload.userId === localUserId
      if (mine) {
        if (payload.action === 'mute') {
          /* v5 没有 muteLocalAudio，静音统一走 updateLocalAudio({ mute }) */
          if (trtc) trtc.updateLocalAudio({ mute: true }).catch(() => {})
          selfMuted.value = true
          participants.value = participants.value.map((item) =>
            item.id === localUserId ? { ...item, muted: true } : item
          )
          showToast({ message: '主持人已将你静音', tone: 'warning' })
        } else if (payload.action === 'kick') {
          showToast({ message: '你已被主持人移出会议', tone: 'warning' })
          leaveMeeting()
        }
        return
      }
      if (payload.action === 'mute') {
        participants.value = participants.value.map((item) =>
          item.id === payload.userId ? { ...item, muted: true } : item
        )
      } else if (payload.action === 'kick') {
        participants.value = participants.value.filter((item) => item.id !== payload.userId)
        if (tracks.has(payload.userId)) stopTrack(payload.userId).catch(() => {})
      }
    },
    onMeeting(payload) {
      markSseActivity()
      if (!payload) return
      /* 主持人短暂离线：先提示网络重连中，恢复后再提示继续；超时才结束会议 */
      if (typeof payload.hostOffline === 'boolean') {
        const was = hostReconnecting.value
        hostReconnecting.value = payload.hostOffline
        if (was !== payload.hostOffline) {
          diagLog('host_offline_state', {
            meetingId: meetingId,
            role: currentRole(),
            offline: payload.hostOffline
          })
        }
        if (!isHost.value) {
          if (payload.hostOffline && !was) {
            showToast({ message: '主持人网络不稳定，正在等待重连…', tone: 'warning' })
          } else if (!payload.hostOffline && was) {
            showToast({ message: '主持人已重新连接，会议继续', tone: 'success' })
          }
        }
      }
      /* 锁定状态由服务端广播，主持人 / 参会者保持同步 */
      if (typeof payload.locked === 'boolean' && meeting.value) {
        meeting.value = { ...meeting.value, locked: payload.locked }
      }
      /* 实时字幕开关：成员加入 / 重连后同步主持人的字幕状态 */
      if (typeof payload.captions === 'boolean') applyHostCaptionsState(payload.captions)
      /* 主持人正常结束会议：成员端收到 ready 后收尾离场，主持人自己走 endMeeting 流程 */
      if (payload.status === 'ready') {
        if (isHost.value) return
        const endedId = meeting.value && meeting.value.id
        diagLog('meeting_ended_ready', { meetingId: endedId || meetingId })
        teardown()
        armedMeeting.clear()
        showToast({ message: '主持人已结束会议，可以查看会议记录', tone: 'info' })
        if (endedId) {
          activeMeeting.set(endedId)
          router.push(`/meetings/${endedId}`)
        } else {
          router.push('/')
        }
        return
      }
      if (payload.status !== 'ended_unexpected') return
      const id = meeting.value && meeting.value.id
      diagLog('meeting_ended_unexpected', {
        meetingId: id || meetingId,
        reason: payload.reason || '',
        offlineSec: Number(payload.offlineSec) || 0,
        role: currentRole()
      })
      finishRecording().catch(() => {})
      teardown()
      armedMeeting.clear()
      const offlineSec = Number(payload.offlineSec) || 120
      showToast({
        message:
          payload.reason === 'host_offline'
            ? `主持人掉线超过 ${offlineSec} 秒，会议已结束`
            : '会议达到 4 小时上限，已自动结束',
        tone: 'warning'
      })
      if (id) {
        activeMeeting.set(id)
        router.push(`/meetings/${id}`)
      } else {
        router.push('/')
      }
    },
    onOpen() {
      markSseActivity()
      const reconnected = opened
      opened = true
      diagLog('sse_open', { meetingId, role: currentRole(), reconnected, cursor: subCursor })
      stopPollingFallback()
      /* EventSource 自动重连会复用建连时的旧 after 游标，这里用 HTTP 按当前游标补拉，
       * 保证断线期间 / 半开期间漏掉的定稿字幕不会丢 */
      if (reconnected) pollSubtitles()
    },
    onError(source) {
      const readyState = source && source.readyState
      diagLog('sse_error', {
        meetingId,
        readyState,
        silentMs: lastSseActivityAt ? Date.now() - lastSseActivityAt : -1
      })
      /* 首次建连失败或连接被彻底关闭（鉴权失效、接口 404）→ 降级 5 秒轮询；
       * 其余情况交给 EventSource 自动重连，若长时间没有心跳则由看门狗强制重建 */
      if (!opened || readyState === 2) fallbackToPolling()
      else if (lastSseActivityAt && Date.now() - lastSseActivityAt > SSE_PING_STALE_MS) {
        restartEvents('error_stale')
      }
    }
  })
  startEventWatchdog()
}

function stopEvents() {
  stopEventWatchdog()
  if (eventStream) {
    diagLog('sse_closed', { meetingId: (meeting.value && meeting.value.id) || '' })
    eventStream.close()
    eventStream = null
  }
}

function fallbackToPolling() {
  stopEvents()
  if (captionTimer) return
  captionTimer = setInterval(pollSubtitles, 5000)
  pollSubtitles()
}

function stopPollingFallback() {
  if (!captionTimer) return
  clearInterval(captionTimer)
  captionTimer = null
}

async function toggleMute() {
  if (!trtc || !micReady.value) return
  const next = !selfMuted.value
  try {
    /* v5 的静音 / 取消静音都走 updateLocalAudio({ mute })，不再有 muteLocalAudio */
    await trtc.updateLocalAudio({ mute: next })
    selfMuted.value = next
    participants.value = participants.value.map((item) =>
      item.id === localUserId ? { ...item, muted: next } : item
    )
    playTone(next ? 'mute' : 'join')
    reportEvent(next ? 'mute' : 'unmute')
    /* 静音状态同步到服务端：重连 / 重新入会时沿用 */
    if (meeting.value) API.setMyMuted(meeting.value.id, next).catch(() => {})
    showToast({
      message: next ? '已静音，其他人听不到你' : '已取消静音',
      tone: next ? 'warning' : 'success'
    })
  } catch (e) {
    showToast({ message: `操作失败：${e.message}`, tone: 'error' })
  }
}

/* 降噪三档循环：关闭 → 标准 → 增强 → 关闭。
 * 增强档在本地用 WASM（GTCRN，失败回退 RNNoise）处理后，把自定义音轨交给 TRTC，
 * 不启用 TRTC 的付费 AI 降噪；切换档位会重建本地上行链路，主持人录音另起一段。 */
async function toggleDenoise() {
  if (!micReady.value) return
  const index = DENOISE_MODES.indexOf(denoiseMode.value)
  const next = DENOISE_MODES[(index + 1) % DENOISE_MODES.length]
  await applyDenoiseMode(next)
}

async function applyDenoiseMode(next) {
  if (!DENOISE_MODES.includes(next) || next === denoiseMode.value) return
  const prev = denoiseMode.value

  /* 麦克风还没打开：只记偏好，下次打开时生效 */
  if (!trtc || !micReady.value) {
    denoiseMode.value = next
    saveSettings({ denoiseMode: next, enhanceDenoise: next === 'enhanced' })
    showToast({ message: `降噪档位：${DENOISE_LABELS[next]}（下次入会生效）`, tone: 'info' })
    return
  }

  const wasMuted = selfMuted.value
  try {
    if (next === 'enhanced') {
      await trtc.stopLocalAudio().catch(() => {})
      await disposeEnhancedMic()
      denoiseMode.value = next
      await startLocalAudioOnce({ mute: wasMuted })
    } else if (prev === 'enhanced') {
      /* 自定义音轨没法原地换回默认麦克风，只能重开一次本地音频 */
      await trtc.stopLocalAudio().catch(() => {})
      await disposeEnhancedMic()
      denoiseMode.value = next
      await startLocalAudioOnce({ mute: wasMuted })
    } else {
      await trtc.updateLocalAudio({ option: { noiseSuppression: next === 'standard' } })
      denoiseMode.value = next
    }

    micReady.value = true
    saveSettings({ denoiseMode: next, enhanceDenoise: next === 'enhanced' })
    /* 切档后本地上行音轨换了：字幕里自己那一路的采集立刻换到新音轨上 */
    if (isHost.value && captions.value) attachOwnCaptionTap()

    /* 主持人正在录自己这一路：链路重建过，另起一段继续录 */
    if (isHost.value && recording.value && tracks.has(localUserId)) {
      await stopTrack(localUserId).catch(() => {})
      await startOwnTrack().catch(() => {})
    }

    const suffix =
      next === 'enhanced' && denoiseEngine.value ? ` · 本地 ${denoiseEngine.value.toUpperCase()}` : ''
    showToast({
      message: `降噪档位：${DENOISE_LABELS[next]}${suffix}`,
      tone: next === 'off' ? 'info' : 'success'
    })
    reportEvent('device', { detail: `切换降噪档位为${DENOISE_LABELS[next]}` })
  } catch (e) {
    denoiseMode.value = prev
    /* 尽量恢复到切换前的链路，避免切档失败后没有声音 */
    try {
      await trtc.stopLocalAudio().catch(() => {})
      await disposeEnhancedMic()
      await startLocalAudioOnce({ mute: wasMuted })
      micReady.value = true
    } catch (restoreError) {
      micReady.value = false
    }
    showToast({ message: `切换降噪失败：${e.message}`, tone: 'error' })
  }
}

/* 设备：会中换麦克风 / 扬声器，都落在真实设备上 */
async function loadDeviceLists() {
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
}

async function openDevices() {
  deviceOpen.value = true
  deviceLoading.value = true
  try {
    await loadDeviceLists()
  } catch (e) {
    showToast({ message: `读取设备失败：${e.message}`, tone: 'error' })
  } finally {
    deviceLoading.value = false
  }
}

/* 热插拔：插拔耳机 / 拔掉 USB 麦克风后自动重选，避免会中突然没有声音 */
let deviceTimer = null

function scheduleDeviceRefresh() {
  if (deviceTimer) return
  deviceTimer = setTimeout(() => {
    deviceTimer = null
    recordDiagnostic('device', '检测到设备热插拔，重新枚举输入输出')
    refreshDeviceLists()
  }, 600)
}

async function refreshDeviceLists() {
  if (!roomReady.value) return
  try {
    await loadDeviceLists()
  } catch (e) {
    return
  }
  const micGone = currentMic.value && !micList.value.some((item) => item.value === currentMic.value)
  const speakerGone =
    currentSpeaker.value && !speakerList.value.some((item) => item.value === currentSpeaker.value)

  if (micGone) {
    const fallback = (micList.value[0] && micList.value[0].value) || ''
    currentMic.value = fallback
    if (fallback && trtc && micReady.value) {
      await applyMicDevice(fallback).catch(() => {})
      reportEvent('device', { detail: '麦克风被拔掉，已自动切换到可用设备' })
      showToast({ message: '麦克风已断开，已自动切换到可用设备', tone: 'warning' })
    }
  }
  if (speakerGone) {
    const fallback = (speakerList.value[0] && speakerList.value[0].value) || ''
    currentSpeaker.value = fallback
    if (fallback) {
      await TRTC.setCurrentSpeaker(fallback).catch(() => {})
      reportEvent('device', { detail: '扬声器被拔掉，已自动切换到默认设备' })
      showToast({ message: '扬声器已断开，已自动切换到默认设备', tone: 'warning' })
    }
  }
}

/* 扬声器测试：把测试音真正送到选中的输出设备上 */
async function testSpeaker() {
  const mode = await playTestTone(currentSpeaker.value)
  if (mode === 'none') {
    showToast({ message: '当前环境不支持播放测试音', tone: 'warning' })
    return
  }
  showToast({
    message: mode === 'sink' ? '正在播放测试音，能听到就说明输出正常' : '当前环境只能从默认扬声器播放',
    tone: mode === 'sink' ? 'success' : 'warning'
  })
}

/* 把麦克风切到指定设备：增强档要整条 WASM 链路跟着换。
 * 自定义音轨不走 updateLocalAudio，统一停掉再按新设备重新起，避免 SDK 状态错乱。 */
async function applyMicDevice(deviceId) {
  if (denoiseMode.value === 'enhanced') {
    const wasMuted = selfMuted.value
    const mic = await createEnhancedMic({ deviceId })
    const old = enhancedMic
    await trtc.stopLocalAudio().catch(() => {})
    enhancedMic = mic
    denoiseEngine.value = mic.engine
    await startLocalAudioOnce({ mute: wasMuted })
    micReady.value = true
    if (old) {
      try {
        await old.destroy()
      } catch (e) {
        /* 旧链路已释放 */
      }
    }
    return
  }
  await trtc.updateLocalAudio({ option: { microphoneId: deviceId } })
}

async function switchMic(deviceId) {
  if (!trtc || !micReady.value || !deviceId) return
  try {
    await applyMicDevice(deviceId)
    currentMic.value = deviceId
    saveSettings({ mic: deviceId })
    reportEvent('device', { detail: '切换了输入设备' })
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
  let pending = 0
  tracks.forEach((state) => {
    uploaded += state.uploaded
    lost += state.lost
    pending += state.pending.length
  })
  trackStats.value = { live: tracks.size, uploaded, lost, pending }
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
    /* 墙钟起点：与 OBS 录制起点对齐用，会后合成画面时靠它算偏移 */
    startedAtMs: Date.now(),
    startedAt: Date.now(),
    /* 暂停区间：录音暂停时 MediaRecorder 不产出音频，这段时长不能算进音轨时长 */
    pausedAt: 0,
    pausedMs: 0,
    seq: 0,
    uploaded: 0,
    lost: 0,
    /* 已上传分片的累计录制时长（扣除暂停）：服务端据此算音轨时长 */
    sentMs: 0,
    /* 待传分片：按 seq 有序，失败退避重试，网络恢复后从断点继续 */
    pending: [],
    pumping: false,
    stalled: false,
    retryTimer: null,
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
  /* 暂停期间新挂上来的音轨（如刚入会的远端成员）也要保持暂停 */
  if (recordingPaused.value) {
    recorder.pause()
    state.pausedAt = Date.now()
  }
  state.recorder = recorder
  tracks.set(pid, state)
  refreshTrackStats()
  return state
}

/* 分片串行上传且保序：服务端按 (pid, part, seq) 幂等落盘，
 * 所以重传同一片不会写重，但顺序不能乱——断点没传上去就停在这里等。
 * 所有分片都上传（包括静音段），保证导出音轨与本地录音、时间轴严格等长，便于逐轨对照 */
function enqueueChunk(state, blob) {
  const seq = state.seq
  state.seq += 1
  /* 按真实录制时间记账（扣除暂停）：最后不足 8 秒的尾片不再被算成整 8 秒 */
  state.sentMs = recordedMs(state)
  state.pending.push({ blob, seq, tries: 0, durationMs: state.sentMs })
  pumpUploads(state)
}

/* 这一路实际录制了多久：墙钟起点到现在，扣除暂停时间。
 * 停止录音后等待上传收尾的时间不计入，避免等待时间把时长拉长 */
function recordedMs(state, now = Date.now()) {
  const paused = state.pausedMs + (state.pausedAt ? Math.max(0, now - state.pausedAt) : 0)
  return Math.max(0, now - state.startedAt - paused)
}

function pumpUploads(state) {
  if (state.pumping || state.stalled) return
  state.pumping = true
  runQueue(state)
}

async function runQueue(state) {
  try {
    while (state.pending.length) {
      const item = state.pending[0]
      try {
        const meta = {
          pid: state.pid,
          part: state.part,
          offsetMs: state.offsetMs,
          startedAtMs: state.startedAtMs,
          durationMs: item.durationMs,
          seq: item.seq
        }
        await API.uploadAssetChunk(state.meetingId, item.blob, meta)
        state.pending.shift()
        state.uploaded += 1
        refreshTrackStats()
      } catch (e) {
        item.tries += 1
        if (item.tries > CHUNK_RETRY_STEPS.length) {
          /* 这一路先停住：分片留在队列里，网络恢复后继续，不按丢失计 */
          state.stalled = true
          refreshTrackStats()
          return
        }
        scheduleRetry(state, CHUNK_RETRY_STEPS[item.tries - 1])
        return
      }
    }
  } finally {
    state.pumping = false
  }
}

function scheduleRetry(state, delay) {
  if (state.retryTimer) return
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null
    state.stalled = false
    pumpUploads(state)
  }, delay)
}

/* 网络恢复 / 重进房成功：重置重试次数，从断点继续传 */
function resumeUploads() {
  tracks.forEach((state) => {
    if (state.retryTimer) {
      clearTimeout(state.retryTimer)
      state.retryTimer = null
    }
    state.stalled = false
    state.pending.forEach((item) => {
      item.tries = 0
    })
    pumpUploads(state)
  })
}

/* 停止录音时的收尾：尽量把队列传完，超过 FLUSH_MAX_MS 才把剩余分片记为丢失 */
async function flushUploads(state) {
  state.stalled = false
  if (state.retryTimer) {
    clearTimeout(state.retryTimer)
    state.retryTimer = null
  }
  state.pending.forEach((item) => {
    item.tries = 0
  })
  pumpUploads(state)
  const deadline = Date.now() + FLUSH_MAX_MS
  while ((state.pumping || state.pending.length) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (state.stalled) {
      state.stalled = false
      state.pending.forEach((item) => {
        item.tries = 0
      })
      pumpUploads(state)
    }
  }
  if (state.pending.length) {
    state.lost += state.pending.length
    state.pending = []
    refreshTrackStats()
  }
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
  /* 真实录制时长在 MediaRecorder 停下这一刻定格：后面的上传收尾等待不算录制时间 */
  const stoppedAt = Date.now()
  /* 远端音轨归 TRTC 管，停掉会把别人的声音一起掐了 */
  if (!state.remote) state.stream.getTracks().forEach((track) => track.stop())
  /* 收尾时把待传分片尽量补齐，实在传不完才计丢失 */
  await flushUploads(state)
  refreshTrackStats()

  if (state.chunks.length && window.voxnote && window.voxnote.recording) {
    try {
      const blob = new Blob(state.chunks, { type: 'audio/webm' })
      const buffer = await blob.arrayBuffer()
      /* 与上报给服务端的最后一个 durationMs 用同一个值，本地录音与导出音轨时长严格一致 */
      const localMs = state.sentMs || recordedMs(state, stoppedAt)
      await window.voxnote.recording.save(
        {
          meetingId: state.meetingId,
          userId: localUserId,
          mimeType: blob.type,
          durationSec: Math.max(1, Math.round(localMs / 1000)),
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

/* ---------- OBS 联动（单向：OBS → 声笺）----------
 * OBS 只录画面，音频仍由声笺按人分轨负责，这样不受 OBS 六条音轨的限制。
 * OBS 开始 → 声笺开始；暂停/恢复 → 各路 MediaRecorder 跟着暂停/恢复；
 * 停止 → 收尾上传。OBS 没开或密码错时静默降级为手动录音。 */
function pauseAllTracks() {
  tracks.forEach((state) => {
    const recorder = state.recorder
    if (recorder && recorder.state === 'recording') {
      recorder.pause()
      state.pausedAt = Date.now()
    }
  })
  recordingPaused.value = true
}

function resumeAllTracks() {
  tracks.forEach((state) => {
    const recorder = state.recorder
    if (recorder && recorder.state === 'paused') {
      recorder.resume()
      if (state.pausedAt) {
        state.pausedMs += Date.now() - state.pausedAt
        state.pausedAt = 0
      }
    }
  })
  recordingPaused.value = false
}

async function handleObsState(payload) {
  const action = payload && payload.action
  if (!action) return

  if (action === 'started') {
    obsRecording.value = true
    /* 只是连上后补查到的“正在录制”，录音已经在跑就不重复开 */
    if (payload.snapshot && tracks.size) return
    reportEvent('obs_record', {
      detail: payload.path ? `OBS 开始录制：${payload.path}` : 'OBS 开始录制，声笺同步开录'
    })
    if (!tracks.size) await startRecording({ fromObs: true })
    return
  }

  if (action === 'paused') {
    if (!tracks.size) return
    pauseAllTracks()
    reportEvent('obs_record', { detail: 'OBS 暂停录制，声笺同步暂停' })
    return
  }

  if (action === 'resumed') {
    if (!tracks.size) return
    resumeAllTracks()
    reportEvent('obs_record', { detail: 'OBS 恢复录制，声笺同步恢复' })
    return
  }

  if (action === 'stopped') {
    obsRecording.value = false
    recordingPaused.value = false
    if (!tracks.size) return
    reportEvent('obs_record', { detail: 'OBS 停止录制，声笺同步收尾' })
    await stopRecording({ silent: true })
    showToast({ message: 'OBS 已停止录制，音轨已完成上传', tone: 'success' })
  }
}

function startObsSync() {
  const cfg = loadSettings()
  lastObsConfigKey = obsConfigKey(cfg)
  if (!cfg.obsSync || !isHost.value || obsBridge) return
  obsBridge = createObsBridge({
    port: Number(cfg.obsPort) || 4455,
    password: cfg.obsPassword || '',
    onState: (payload) => {
      handleObsState(payload).catch(() => {})
    },
    onStatus: (next, detail) => {
      obsStatus.value = next
      if (next === 'connected') {
        showToast({ message: '已连上 OBS，录制状态将自动同步', tone: 'info' })
      } else if (next === 'error' && detail) {
        /* 联动不可用时只提醒一次，录音仍可手动开启 */
        showToast({ message: `OBS 联动不可用：${detail}`, tone: 'warning' })
      }
    }
  })
  obsBridge.start()
}

function stopObsSync() {
  if (obsRestartTimer) {
    clearTimeout(obsRestartTimer)
    obsRestartTimer = null
  }
  if (!obsBridge) return
  obsBridge.stop()
  obsBridge = null
  obsStatus.value = 'idle'
  obsRecording.value = false
  recordingPaused.value = false
}

/* 主持人自己这一路：增强降噪时直接用处理后的音轨（与上行发布同一份声音），
 * 否则单独采集麦克风，固定单声道，后续做 16 kHz 识别不用再降混 */
async function startOwnTrack() {
  if (denoiseMode.value === 'enhanced') {
    await ensureEnhancedMic().catch(() => {})
  }
  if (enhancedMic) {
    return startTrack(localUserId, enhancedMic.stream)
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      /* 显式打开回声消除：录音 / 字幕兜底采集时尽量少把扬声器里别人的声音收进来 */
      echoCancellation: true,
      ...(micId.value ? { deviceId: { exact: micId.value } } : {})
    }
  })
  return startTrack(localUserId, stream)
}

async function startRecording({ fromObs = false } = {}) {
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
    recordingPaused.value = false
    participants.value.forEach((item) => {
      if (item.id !== localUserId) scheduleRemoteAttach(item.id)
    })
    await API.setRecording(meeting.value.id, true).catch(() => {})
    /* 首次进房时 SSE 可能还没连上：本机补一次开始提示音，事件流连上后不会重复播放 */
    if (lastRecState !== 'recording') {
      lastRecState = 'recording'
      playTone('rec-recording')
    }
    showToast({
      message: fromObs ? 'OBS 开始录制，声笺已同步开始录音' : '录音已开始，按参会者分轨边录边传',
      tone: 'success'
    })
  } catch (e) {
    recording.value = false
    showToast({ message: `录音启动失败：${e.message}`, tone: 'error' })
  }
}

async function stopRecording({ silent = false } = {}) {
  const list = Array.from(tracks.keys())
  const stopped = await Promise.all(list.map((pid) => stopTrack(pid).catch(() => null)))
  recording.value = false
  recordingPaused.value = false
  if (meeting.value) await API.setRecording(meeting.value.id, false).catch(() => {})
  if (silent) return
  /* 与开始提示音同理：SSE 没连上时本机兜底播放停止提示音 */
  if (lastRecState !== 'stopped') {
    lastRecState = 'stopped'
    playTone('rec-stopped')
  }
  const uploaded = stopped.reduce((sum, item) => sum + (item ? item.uploaded : 0), 0)
  const lost = stopped.reduce((sum, item) => sum + (item ? item.lost : 0), 0)
  showToast(
    lost
      ? { message: `录音已停止，已上传 ${uploaded} 个分片，${lost} 个重试后仍未上传`, tone: 'warning' }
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

/* 手动暂停 / 继续录音：暂停期间各路 MediaRecorder 停发分片，不产生新资产段；
 * 继续后沿用同一路音轨与偏移接着录，时间轴按已上传时长拼接 */
function togglePauseRecording() {
  if (!isHost.value) {
    showToast({ message: '录音由主持人统一控制', tone: 'info' })
    return
  }
  if (!tracks.size) {
    showToast({ message: '当前没有进行中的录音', tone: 'info' })
    return
  }
  const resuming = recordingPaused.value
  const nextState = resuming ? 'resumed' : 'paused'
  if (resuming) {
    resumeAllTracks()
    reportEvent('recording', { detail: '主持人恢复录音' })
    showToast({ message: '录音已恢复，继续按人分轨上传', tone: 'success' })
  } else {
    pauseAllTracks()
    reportEvent('recording', { detail: '主持人暂停录音，暂停期间不产生新分片' })
    showToast({ message: '录音已暂停，暂停期间不产生新分片', tone: 'warning' })
  }
  /* 本机先播一次提示音，SSE 广播回来时状态相同就不再重复 */
  if (lastRecState !== nextState) {
    lastRecState = nextState
    playTone(`rec-${nextState}`)
  }
}

/* ---------- 实时字幕：模型下载引导 + 主持人端识别（Qwen3-ASR 本地模型，0.6B / 1.7B） ---------- */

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
    if (captionModelOpen.value && meeting.value && isHost.value) {
      captionModelOpen.value = false
      captions.value = true
      startCaptionFeed()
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
  if (isHost.value && pendingCaptionAfterSetup && meeting.value) {
    pendingCaptionAfterSetup = false
    captions.value = true
    nextTick(() => startCaptionFeed())
  } else {
    pendingCaptionAfterSetup = false
    if (isHost.value) showToast({ message: '语音识别模型已启用，可随时用字幕开关开启', tone: 'success' })
  }
  if (isHost.value) publishCaptionsState()
}

function handleAsrSetupDismiss() {
  if (pendingCaptionAfterSetup) {
    pendingCaptionAfterSetup = false
    captions.value = false
    if (isHost.value) publishCaptionsState()
  }
}

/* ---------- 草稿 / 撤稿（SSE 广播与主持人本机事件共用） ---------- */

function applyCaptionDraft(item) {
  if (!item || !item.draftId || !item.text) return
  if (settledDraftIds.has(item.draftId)) return
  const seq = Number(item.seq) || 0
  const existing = activeDrafts.get(item.draftId)
  if (existing) {
    if (seq && seq < existing.seq) return
    existing.seq = seq
    if (item.pid && item.pid !== localUserId) upsertRemote(item.pid)
    subs.value = subs.value.map((sub) =>
      sub.id === existing.id ? { ...sub, pid: item.pid, t: item.t, text: item.text, draft: true } : sub
    )
    scrollSubs()
    return
  }
  if (settledDraftIds.size > 800) settledDraftIds.clear()
  if (item.pid && item.pid !== localUserId) upsertRemote(item.pid)
  const id = `draft-${item.draftId}`
  activeDrafts.set(item.draftId, { id, pid: item.pid, seq })
  noteNewSubs(1)
  subs.value = subs.value.concat([{ id, pid: item.pid, t: item.t, text: item.text, draft: true }]).slice(-40)
  scrollSubs()
}

function applyCaptionDiscard(item) {
  if (!item || !item.draftId) return
  settledDraftIds.add(item.draftId)
  const info = activeDrafts.get(item.draftId)
  if (!info) return
  activeDrafts.delete(item.draftId)
  subs.value = subs.value.filter((sub) => sub.id !== info.id)
}

/* 成员端跟随主持人的实时字幕开关：开 → 显示字幕面板；关 → 收起并撤掉未定稿草稿 */
function applyHostCaptionsState(on) {
  if (isHost.value) return
  on = Boolean(on)
  if (on === captions.value) return
  captions.value = on
  if (on) {
    jumpToLatest()
  } else {
    for (const info of activeDrafts.values()) {
      subs.value = subs.value.filter((sub) => sub.id !== info.id)
    }
    activeDrafts.clear()
  }
}

/* 主持人把「实时字幕开 / 关」同步给全员：服务端落库并 SSE 广播，
 * 成员端不用安装识别模型，字幕面板也会跟着显示 / 收起 */
function publishCaptionsState() {
  const meetingId = meeting.value && meeting.value.id
  if (!meetingId || !isHost.value) return
  API.setCaptions(meetingId, Boolean(captions.value)).catch(() => {})
}

/* 主持人端：主进程识别引擎的事件（草稿/定稿/撤稿/状态） */
function handleCaptionEngineEvent(evt) {
  if (!evt || !evt.type) return
  if (evt.type === 'status') {
    captionEngineState.value = { state: evt.state, message: evt.message || '' }
    if (evt.state === 'error') {
      showToast({ message: evt.message || '识别引擎异常', tone: 'error' })
      captions.value = false
      stopCaptionTaps()
      publishCaptionsState()
    }
    return
  }
  if (evt.type === 'draft') {
    const text = toSimplified(evt.text)
    if (!text) return
    applyCaptionDraft({ ...evt, text })
    postCaptionEvent({ kind: 'draft', draftId: evt.draftId, pid: evt.pid, t: evt.t, text, seq: evt.seq })
    return
  }
  if (evt.type === 'final') {
    /* 本机先显示，SSE 推回时按指纹跳过；HTTP 发送与草稿共用一条串行队列保证顺序 */
    const text = toSimplified(evt.text)
    if (!text) return
    const finalEvt = { ...evt, text }
    if (rememberCaption(finalEvt)) applySubtitles([finalEvt], false)
    postCaptionEvent({ kind: 'final', draftId: evt.draftId, pid: evt.pid, t: evt.t, text })
    return
  }
  if (evt.type === 'discard') {
    applyCaptionDiscard(evt)
    postCaptionEvent({ kind: 'discard', draftId: evt.draftId, pid: evt.pid })
  }
}

function postCaptionEvent(event) {
  const meetingId = meeting.value && meeting.value.id
  if (!meetingId) return
  captionPostChain = captionPostChain
    .then(() => API.postCaptionStream(meetingId, event))
    .catch(() => {
      /* 单条事件发送失败不阻塞后续；草稿/定稿丢失最多影响一句 */
    })
}

/* ---------- 主持人端音频采集：每个参会者一路 16k PCM，每 320ms 一包送给主进程 ---------- */

const CAPTION_TARGET_RATE = 16000
const CAPTION_CHUNK_SAMPLES = 5120

function sendCaptionPcm(pid, pcm) {
  if (!window.voxnote || !window.voxnote.captions) return
  try {
    window.voxnote.captions.feed(pid, Math.round(elapsed.value * 10) / 10, pcm)
  } catch (e) {
    /* 单包失败忽略 */
  }
}

function appendTapSamples(tap, input) {
  let position = tap.frac
  while (position < input.length) {
    const index = Math.floor(position)
    const next = Math.min(index + 1, input.length - 1)
    const sample = index + 1 < input.length ? input[index] + (input[next] - input[index]) * (position - index) : input[next]
    tap.pending[tap.pendingLen] = sample
    tap.pendingLen += 1
    if (tap.pendingLen >= CAPTION_CHUNK_SAMPLES) {
      const pcm = new Int16Array(CAPTION_CHUNK_SAMPLES)
      for (let i = 0; i < CAPTION_CHUNK_SAMPLES; i += 1) {
        const value = Math.max(-1, Math.min(1, tap.pending[i]))
        pcm[i] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff)
      }
      tap.pendingLen = 0
      sendCaptionPcm(tap.pid, pcm)
    }
    position += tap.ratio
  }
  tap.frac = position - input.length
}

/* 本地上行音轨的代次：切降噪 / 换麦克风会重启 TRTC 本地音频，代次 +1，用来触发自己的字幕采集换新音轨 */
let localAudioEpoch = 0

function createCaptionTap(pid, stream, { own = false, dedicated = false } = {}) {
  if (captionTaps.has(pid)) return
  const Ctor = window.AudioContext || window.webkitAudioContext
  if (!Ctor || !stream) return
  const sourceTrack = stream.getAudioTracks()[0] || null
  if (!sourceTrack) return
  let ctx
  try {
    ctx = new Ctor()
  } catch (e) {
    return
  }
  const source = ctx.createMediaStreamSource(stream)
  const processor = ctx.createScriptProcessor(4096, 1, 1)
  const sink = ctx.createGain()
  sink.gain.value = 0
  const tap = {
    pid,
    ctx,
    source,
    processor,
    sink,
    stream,
    sourceTrack,
    own,
    /* dedicated = 只为字幕单独打开、可以由我们停掉的麦克风流（TRTC / 录音的音轨不能停） */
    dedicated,
    epoch: localAudioEpoch,
    ratio: ctx.sampleRate / CAPTION_TARGET_RATE,
    pending: new Float32Array(CAPTION_CHUNK_SAMPLES),
    pendingLen: 0,
    frac: 0
  }
  processor.onaudioprocess = (event) => {
    if (ctx.state !== 'running') return
    appendTapSamples(tap, event.inputBuffer.getChannelData(0))
  }
  source.connect(processor)
  processor.connect(sink)
  sink.connect(ctx.destination)
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  captionTaps.set(pid, tap)
}

function disposeCaptionTap(pid) {
  const tap = captionTaps.get(pid)
  if (!tap) return
  captionTaps.delete(pid)
  try {
    tap.processor.disconnect()
    tap.source.disconnect()
    tap.sink.disconnect()
  } catch (e) {
    /* 已断开时忽略 */
  }
  try {
    tap.ctx.close()
  } catch (e) {
    /* 忽略 */
  }
  /* 只为字幕单独打开的本机麦克风流要关掉；TRTC / 录音的音轨不能停 */
  if (tap.own && tap.dedicated && captionOwnStream && tap.stream === captionOwnStream) {
    captionOwnStream.getTracks().forEach((track) => track.stop())
    captionOwnStream = null
  }
}

function stopCaptionTapTimer() {
  if (captionTapTimer) {
    clearInterval(captionTapTimer)
    captionTapTimer = null
  }
  captionTapTimers.forEach((timer) => clearTimeout(timer))
  captionTapTimers.clear()
}

function stopCaptionTaps() {
  stopCaptionTapTimer()
  for (const pid of Array.from(captionTaps.keys())) disposeCaptionTap(pid)
}

function attachCaptionTap(pid) {
  if (!isHost.value || !captions.value) return
  if (!pid || pid === localUserId) return
  if (!trtc || !roomReady.value) return
  const track = trtc.getAudioTrack(pid)
  if (!track || track.readyState !== 'live') return
  const existing = captionTaps.get(pid)
  /* 同一个人的音轨没换就保留原采集（避免反复重建）；换了新音轨（重发 / 重连）才重建 */
  if (existing && existing.sourceTrack === track) return
  if (existing) disposeCaptionTap(pid)
  createCaptionTap(pid, new MediaStream([track]))
}

/* 主持人自己这一路的字幕采集：
 * 优先用 TRTC 处理后的本地上行音轨（带 AEC 回声消除，能把扬声器里别人的声音压掉，
 * 避免别人说话被自己的麦克风收进来、错算到自己头上）；
 * 拿不到时退回录音流 / 增强降噪流 / 单独开一路带 3A 的麦克风。
 * 本地音频重启（切降噪、换麦克风）后 TRTC 音轨会换新，所以每次都核对代次与音轨状态，不能一直用旧流 */
async function attachOwnCaptionTap() {
  if (!isHost.value || !captions.value || !localUserId) return
  const existing = captionTaps.get(localUserId)
  if (existing) {
    const alive = existing.sourceTrack && existing.sourceTrack.readyState === 'live'
    /* processed 音轨每次取都是新 clone，用 epoch 判断本地音频是否重启过：没重启且原音轨还活着就不动 */
    if (alive && existing.epoch === localAudioEpoch) return
    disposeCaptionTap(localUserId)
  }
  let chosen = null
  if (trtc && roomReady.value) {
    try {
      const processed = trtc.getAudioTrack({ processed: true })
      if (processed && processed.readyState === 'live') chosen = { track: processed, dedicated: false }
    } catch (e) {
      /* 取不到就走后面的兜底 */
    }
  }
  if (!chosen) {
    const own = tracks.get(localUserId)
    const ownTrack = own && own.stream ? own.stream.getAudioTracks()[0] : null
    if (ownTrack && ownTrack.readyState === 'live') chosen = { track: ownTrack, dedicated: false }
  }
  if (!chosen && enhancedMic && enhancedMic.stream) {
    const enhancedTrack = enhancedMic.stream.getAudioTracks()[0]
    if (enhancedTrack && enhancedTrack.readyState === 'live') chosen = { track: enhancedTrack, dedicated: false }
  }
  if (!chosen) {
    const cached = captionOwnStream ? captionOwnStream.getAudioTracks()[0] : null
    if (!cached || cached.readyState !== 'live') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            ...(micId.value ? { deviceId: { exact: micId.value } } : {})
          }
        })
        if (captionOwnStream) captionOwnStream.getTracks().forEach((track) => track.stop())
        captionOwnStream = stream
      } catch (e) {
        showToast({ message: '字幕无法采集麦克风音频，请检查麦克风权限', tone: 'warning' })
        return
      }
    }
    chosen = { track: captionOwnStream.getAudioTracks()[0], dedicated: true }
  }
  if (!chosen || !chosen.track || chosen.track.readyState !== 'live') return
  createCaptionTap(localUserId, new MediaStream([chosen.track]), { own: true, dedicated: chosen.dedicated })
}

function startCaptionTaps() {
  stopCaptionTapTimer()
  if (!isHost.value) return
  attachOwnCaptionTap()
  participants.value.forEach((item) => {
    if (item.id !== localUserId) attachCaptionTap(item.id)
  })
  /* 已经在房间里的远端用户不会补发 REMOTE_AUDIO_AVAILABLE，补挂几次；之后定时补齐新入会的人 */
  ;[1200, 3000, 6000].forEach((delay) => {
    const timer = setTimeout(() => {
      captionTapTimers.delete(timer)
      attachOwnCaptionTap()
      participants.value.forEach((item) => {
        if (item.id !== localUserId) attachCaptionTap(item.id)
      })
    }, delay)
    captionTapTimers.add(timer)
  })
  captionTapTimer = setInterval(() => {
    /* 自己的音轨可能因切降噪 / 换设备重启过，这里一起核对、换新 */
    attachOwnCaptionTap()
    participants.value.forEach((item) => {
      if (item.id !== localUserId) attachCaptionTap(item.id)
    })
  }, 5000)
}

/* 实时字幕热词：把校对词表里的“正确词”喂给模型做上下文提示 */
function captionVocabulary() {
  try {
    const rules = JSON.parse(localStorage.getItem('voxnote-glossary') || '[]')
    return (Array.isArray(rules) ? rules : [])
      .map((rule) => (rule && rule.to) || '')
      .filter(Boolean)
      .slice(0, 80)
  } catch (e) {
    return []
  }
}

async function startCaptionFeed() {
  if (!window.voxnote || !window.voxnote.captions) {
    showToast({ message: '当前环境不支持本地字幕识别', tone: 'warning' })
    return
  }
  /* 只有主持人端跑识别（按人分轨）；其他参会者只需要显示字幕面板，不需要模型 */
  if (!isHost.value) return
  if (!captionEventOff) captionEventOff = window.voxnote.captions.onEvent(handleCaptionEngineEvent)
  try {
    captionEngineState.value = { state: 'starting', message: '正在加载语音识别模型…' }
    const info = await window.voxnote.captions.start({ vocabulary: captionVocabulary() })
    startCaptionTaps()
    /* 告诉服务端与参会者：主持人这边字幕已经开起来了，成员端字幕面板自动显示 */
    publishCaptionsState()
    const gpu = info && info.backend && info.backend !== 'cpu' && info.backend !== 'accel'
    showToast({
      message: gpu ? `实时字幕已开启（${info.device || info.backend} 加速）` : '实时字幕已开启（CPU 识别）',
      tone: 'success'
    })
  } catch (e) {
    captionEngineState.value = { state: 'error', message: (e && e.message) || '启动失败' }
    captions.value = false
    publishCaptionsState()
    showToast({ message: `字幕开启失败：${(e && e.message) || e}`, tone: 'error' })
  }
}

async function stopCaptionFeed() {
  stopCaptionTaps()
  if (window.voxnote && window.voxnote.captions) {
    await window.voxnote.captions.stop().catch(() => {})
  }
  if (captionEventOff) {
    captionEventOff()
    captionEventOff = null
  }
  captionEngineState.value = { state: 'idle', message: '' }
  /* 引擎停止时会先把正在说的句子定稿；还没定稿的草稿在这里清掉 */
  for (const info of activeDrafts.values()) {
    subs.value = subs.value.filter((sub) => sub.id !== info.id)
  }
  activeDrafts.clear()
}

async function setCaptions(next) {
  next = Boolean(next)
  captions.value = next
  if (next) jumpToLatest()
  if (!window.voxnote || !window.voxnote.captions) return
  if (!isHost.value) return
  if (next) {
    const status = await window.voxnote.captions.modelStatus().catch(() => null)
    if (status) captionModel.value = status
    if (!status || !captionTarget.value.installed) {
      /* 首次开启/模型已被删除：先引导选择并下载模型，完成后自动开启字幕 */
      captions.value = false
      openCaptionModelDialog()
      publishCaptionsState()
      return
    }
    await startCaptionFeed()
  } else {
    await stopCaptionFeed()
    publishCaptionsState()
  }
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

/* 议程：状态来自服务端（初始帧 + SSE 广播），倒计时本地每秒刷新 */
function applyAgenda(state) {
  if (!state || !Array.isArray(state.items)) return
  const rawIndex = Number(state.index)
  agenda.value = {
    items: state.items,
    index: Number.isFinite(rawIndex) && rawIndex >= 0 && rawIndex < state.items.length ? rawIndex : -1,
    startedAtMs: Number(state.startedAtMs) || 0
  }
  agendaNow.value = Date.now()
}

async function setAgenda(index) {
  if (!meeting.value || !isHost.value) return
  try {
    const state = await API.setAgendaIndex(meeting.value.id, index)
    applyAgenda(state)
  } catch (e) {
    showToast({ message: `切换议程失败：${e.message}`, tone: 'error' })
  }
}

function startAgenda() {
  setAgenda(0)
}

function switchAgenda(direction) {
  const state = agenda.value
  if (!state.items.length) return
  const next = state.index + direction
  if (next < 0 || next >= state.items.length) {
    showToast({ message: direction > 0 ? '已经是最后一项议程' : '已经是第一项议程', tone: 'info' })
    return
  }
  setAgenda(next)
}

/* 全员静音：二次确认后由服务端广播，除主持人外全部静音 */
async function confirmMuteAll() {
  if (!meeting.value || !isHost.value) return
  mutingAll.value = true
  try {
    await API.muteAll(meeting.value.id)
    muteAllOpen.value = false
    showToast({ message: '已静音除你之外的所有参会者', tone: 'success' })
  } catch (e) {
    showToast({ message: `操作失败：${e.message}`, tone: 'error' })
  } finally {
    mutingAll.value = false
  }
}

/* 会中事件上报：录音缺口归因靠这些记录，失败不影响会议本身 */
function reportEvent(type, body) {
  const current = meeting.value
  if (!current || !current.id) return
  API.reportEvent(current.id, { pid: localUserId, t: elapsed.value, type, body }).catch(() => {})
}

/* 主持人心跳：桌面端交给主进程独立上报（不受渲染层卡顿 / 后台请求挂起影响）；
 * 浏览器端退回渲染层定时请求，服务端连续收不到才会先提示重连、超时再结束会议 */
function startRendererHeartbeat(id) {
  diagLog('heartbeat_mode', { meetingId: id, mode: 'renderer' })
  API.heartbeat(id).catch((e) => diagLog('heartbeat_renderer_fail', { meetingId: id, error: String((e && e.message) || e).slice(0, 160) }))
  heartbeatTimer = setInterval(
    () =>
      API.heartbeat(id).catch((e) =>
        diagLog('heartbeat_renderer_fail', { meetingId: id, error: String((e && e.message) || e).slice(0, 160) })
      ),
    15000
  )
}

function startHeartbeat() {
  stopHeartbeat()
  const id = meeting.value && meeting.value.id
  if (!id || !isHost.value) return
  const bridge = window.voxnote && window.voxnote.meeting
  const token = authToken()
  if (bridge && typeof bridge.startHeartbeat === 'function' && token) {
    diagLog('heartbeat_mode', { meetingId: id, mode: 'main' })
    const fallback = () => {
      if (meeting.value && meeting.value.id === id && isHost.value && !heartbeatTimer) {
        diagLog('heartbeat_main_fallback', { meetingId: id })
        startRendererHeartbeat(id)
      }
    }
    bridge
      .startHeartbeat({ meetingId: id, baseUrl: API_BASE, token })
      .then((res) => {
        if (!res || res.ok === false) fallback()
      })
      .catch(fallback)
    return
  }
  startRendererHeartbeat(id)
}

function stopHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer)
  heartbeatTimer = null
  const bridge = window.voxnote && window.voxnote.meeting
  if (bridge && typeof bridge.stopHeartbeat === 'function') {
    bridge.stopHeartbeat().catch(() => {})
  }
}

/* 渲染层诊断事件：写入客户端 logs/client.log，不阻塞会议流程 */
function diagLog(event, fields = {}) {
  const bridge = window.voxnote && window.voxnote.diag
  if (bridge && typeof bridge.log === 'function') {
    try {
      bridge.log(event, fields)
    } catch (e) {
      /* 诊断日志失败忽略 */
    }
  }
}

function currentRole() {
  return isHost.value ? 'host' : 'member'
}

/* 主持人管理：静音 / 移出，被操作端通过事件流收到通知 */
async function manageMember(person, action) {
  if (!meeting.value || !isHost.value) return
  try {
    await API.manageMember(meeting.value.id, { action, userId: person.id })
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  }
}

function handleOffline() {
  diagLog('network_offline', { meetingId: (meeting.value && meeting.value.id) || '', role: currentRole() })
  beginReconnect()
}

/* 网络恢复：先续传录音分片，重连状态交给 SDK 自己回调 */
function handleOnline() {
  diagLog('network_online', { meetingId: (meeting.value && meeting.value.id) || '', role: currentRole() })
  resumeUploads()
  /* 网络恢复后立刻补拉字幕并检查 SSE 长连接是否还活着 */
  resumeSubtitleSync('network_online')
}

function handleVisibilityDiag() {
  diagLog('visibility_change', {
    visibility: document.visibilityState,
    meetingId: (meeting.value && meeting.value.id) || '',
    role: currentRole()
  })
  if (document.visibilityState === 'visible') resumeSubtitleSync('visibility_visible')
}

function handleFocusDiag() {
  diagLog('window_focus', { meetingId: (meeting.value && meeting.value.id) || '' })
  resumeSubtitleSync('window_focus')
}

function handleBlurDiag() {
  diagLog('window_blur', { meetingId: (meeting.value && meeting.value.id) || '' })
}

function handlePageHideDiag() {
  diagLog('page_hide', { meetingId: (meeting.value && meeting.value.id) || '', role: currentRole() })
}

function teardown() {
  const leavingId = (meeting.value && meeting.value.id) || ''
  if (leavingId) diagLog('meeting_teardown', { meetingId: leavingId, role: currentRole() })
  /* 先解除「会议进行中」标记：离场后自己的跳转不会被路由守卫再拦一次 */
  leaveLiveRoom()
  stopDesktopShell()
  stopCaptionFeed()
  stopEvents()
  stopPollingFallback()
  stopHeartbeat()
  stopObsSync()
  if (memberTimer) {
    clearTimeout(memberTimer)
    memberTimer = null
  }
  /* 离开会议或结束时必须停掉自愈，否则会一直重进房 */
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = null
  reconnectStartedAt = 0
  reconnectAttempt = 0
  hostReconnecting.value = false
  captionModelOpen.value = false
  stopCaptionTaps()
  remoteTimers.forEach((timer) => clearTimeout(timer))
  remoteTimers.clear()
  reportEvent('leave')
  if (!trtc) return
  const current = trtc
  trtc = null
  roomReady.value = false
  micReady.value = false
  micOpening.value = false
  joinedOnce = false
  /* 增强降噪的 AudioContext 与 worklet 一并释放，重进房时按需重建 */
  disposeEnhancedMic().catch(() => {})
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

/* 暂时离开：会议继续，允许再回来；target 由「确认离开」弹窗传入（默认回会议列表） */
async function leaveMeeting(target = '/') {
  leaveOpen.value = false
  const current = meeting.value
  diagLog('meeting_leave_click', { meetingId: (current && current.id) || '', role: currentRole() })
  await finishRecording()
  teardown()
  armedMeeting.clear()
  if (current) activeMeeting.set(current.id)
  showToast({ message: '已离开会议，会议仍在进行', tone: 'info' })
  router.push(target || '/')
}

/* 结束会议：主持人收尾，会议进入已完成状态 */
/* 主持人会中退出程序：主进程先发 window:quit-requested，这里把会议正常结束（/end + 排队会后识别），
 * 再回传 confirmQuit 让主进程真正退出；即使收尾超时，主进程也会在 10 秒后兜底退出 */
async function handleQuitRequested() {
  const current = meeting.value
  leaveOpen.value = false
  diagLog('quit_requested', { meetingId: (current && current.id) || '', role: currentRole() })
  try {
    if (current && isHost.value) {
      /* 先通知服务端正常结束，避免掉线巡检在收尾期间误判；尾片仍可在结束后补传 */
      const endTask = API.endMeeting(current.id, elapsed.value).catch((e) => {
        diagLog('quit_end_failed', { meetingId: current.id, error: String((e && e.message) || e).slice(0, 160) })
      })
      await finishRecording()
      await endTask
      await API.rerunAsr(current.id).catch(() => {})
      diagLog('quit_end_sent', { meetingId: current.id })
    } else if (current) {
      await finishRecording()
    }
  } catch (e) {
    /* 收尾失败不阻塞退出，主进程兜底会按时关闭 */
  }
  teardown()
  if (current) {
    armedMeeting.clear()
    activeMeeting.set(current.id)
  }
  const bridge = window.voxnote && window.voxnote.window
  if (bridge && typeof bridge.confirmQuit === 'function') {
    await bridge.confirmQuit().catch(() => {})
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
  if (!isHost.value || !window.voxnote || !window.voxnote.captions || !window.voxnote.captions.selectModel) return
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

watch(leaveOpen, (open) => {
  if (!open || !isHost.value) return
  endPostStatus.value = null
  loadEndPostModels()
})

async function endMeeting() {
  leaveOpen.value = false
  const current = meeting.value
  diagLog('meeting_end_click', { meetingId: (current && current.id) || '', role: currentRole() })
  /* 结束前把用户在确认弹窗里选择的会后识别模型写回本机偏好 */
  await applyEndPostChoice()
  await finishRecording()
  teardown()
  armedMeeting.clear()
  if (!current) {
    router.push('/')
    return
  }
  try {
    await API.endMeeting(current.id, elapsed.value)
    diagLog('meeting_end_sent', { meetingId: current.id, durationSec: elapsed.value })
    /* 录音资产都在服务端，结束后直接把会后识别任务排上，由主持人这台设备领任务 */
    try {
      await API.rerunAsr(current.id)
      let postReady = true
      if (window.voxnote && window.voxnote.asr && window.voxnote.asr.modelStatus) {
        const status = await window.voxnote.asr.modelStatus().catch(() => null)
        postReady = Boolean(effectivePostModel(status))
      }
      showToast({
        message: postReady
          ? '会议已结束，会后识别已排队'
          : '会议已结束；尚未安装会后识别模型，请到「设置 → 语音识别模型」下载后自动继续',
        tone: postReady ? 'success' : 'warning'
      })
    } catch (e) {
      showToast({ message: '会议已结束，录音与文字稿已保存', tone: 'success' })
    }
  } catch (e) {
    diagLog('meeting_end_failed', { meetingId: current.id, error: String((e && e.message) || e).slice(0, 160) })
    showToast({ message: `结束会议失败：${e.message}`, tone: 'error' })
  }
  activeMeeting.set(current.id)
  router.push(`/meetings/${current.id}`)
}

let timers = []
onMounted(() => {
  /* 离开会议页前的确认弹窗点「离开会议」后，由这里完成保存录音、断开连接再跳转 */
  registerLeaveHandler((target) => leaveMeeting(target))
  window.addEventListener('voxnote:settings-updated', onSettingsUpdated)
  bindCaptionModelEvents()
  refreshCaptionModel()
  load()
  timers = [
    setInterval(() => {
      if (!meeting.value) return
      elapsed.value += 1
      agendaNow.value = Date.now()
      /* 15 秒没有新字幕就认为没有延迟可报，避免提示常挂 */
      if (lastCaptionAt && Date.now() - lastCaptionAt > 15000) captionLag.value = 0
    }, 1000)
  ]
  window.addEventListener('offline', handleOffline)
  window.addEventListener('online', handleOnline)
  document.addEventListener('visibilitychange', handleVisibilityDiag)
  window.addEventListener('focus', handleFocusDiag)
  window.addEventListener('blur', handleBlurDiag)
  window.addEventListener('pagehide', handlePageHideDiag)
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', scheduleDeviceRefresh)
  }
})

onBeforeUnmount(() => {
  registerLeaveHandler(null)
  window.removeEventListener('voxnote:settings-updated', onSettingsUpdated)
  timers.forEach((timer) => clearInterval(timer))
  timers = []
  window.removeEventListener('offline', handleOffline)
  window.removeEventListener('online', handleOnline)
  document.removeEventListener('visibilitychange', handleVisibilityDiag)
  window.removeEventListener('focus', handleFocusDiag)
  window.removeEventListener('blur', handleBlurDiag)
  window.removeEventListener('pagehide', handlePageHideDiag)
  if (navigator.mediaDevices && navigator.mediaDevices.removeEventListener) {
    navigator.mediaDevices.removeEventListener('devicechange', scheduleDeviceRefresh)
  }
  if (deviceTimer) {
    clearTimeout(deviceTimer)
    deviceTimer = null
  }
  if (tracks.size) stopRecording({ silent: true }).catch(() => {})
  disposeEnhancedMic().catch(() => {})
  if (captionModelOff) {
    captionModelOff()
    captionModelOff = null
  }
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
      <FpTag v-if="meeting && hostReconnecting && !isHost" type="warning" size="md">
        主持人网络重连中…
      </FpTag>
      <FpTag
        v-if="meeting && recordingOn"
        :type="isHost && recordingPaused ? 'warning' : 'danger'"
        size="md"
      >
        <span class="rec-dot-sm" />{{ isHost ? (recordingPaused ? '录音已暂停' : '录音中') : (remoteRecordingPaused ? '主持人已暂停录音' : '主持人录音中') }}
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
    <span>{{ joinStage }}</span>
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
    <div v-if="agenda.items.length" class="agenda-bar glass-card reveal">
      <div class="agenda-left">
        <span class="badge neutral mono">议程</span>
        <template v-if="currentAgenda">
          <strong class="agenda-title">
            {{ currentAgenda.index + 1 }}/{{ currentAgenda.total }} · {{ currentAgenda.item.title }}
          </strong>
          <span class="agenda-time mono" :class="{ over: currentAgenda.over }">{{ currentAgenda.text }}</span>
          <span v-if="currentAgenda.over" class="agenda-over-tip">已超时</span>
        </template>
        <span v-else class="agenda-idle">共 {{ agenda.items.length }} 项 · 尚未开始</span>
      </div>
      <div v-if="isHost" class="agenda-actions">
        <FpButton v-if="!currentAgenda" size="sm" variant="glass" @click="startAgenda">开始议程</FpButton>
        <template v-else>
          <FpButton size="sm" variant="ghost" :disabled="currentAgenda.index === 0" @click="switchAgenda(-1)">
            上一项
          </FpButton>
          <FpButton
            size="sm"
            variant="glass"
            :disabled="currentAgenda.index >= currentAgenda.total - 1"
            @click="switchAgenda(1)"
          >
            下一项
          </FpButton>
        </template>
      </div>
    </div>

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
            <UserAvatar :name="p.name" :src="p.avatar" :color="p.c" />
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
          <FpTag v-if="lagVisible" type="warning" size="sm">
            字幕延迟 {{ captionLag.toFixed(1) }} s
          </FpTag>
          <div class="subs-switch">
            <span class="text-dim">字幕</span>
            <FpSwitch :model-value="captions" size="sm" @update:model-value="setCaptions" />
          </div>
        </div>

        <div
          v-if="isHost && captionEngineState.message && ['starting', 'warming'].includes(captionEngineState.state)"
          class="caption-engine-tip"
        >
          <span class="spinner" />{{ captionEngineState.message }}
        </div>

        <div
          v-if="tab === 'subs'"
          ref="subListRef"
          class="subs-list"
          :class="`pos-${captionPos}`"
          :data-bubble-style="captionBubble"
          :style="{ fontSize: `${captionSize}px` }"
          @scroll.passive="onSubsScroll"
        >
          <template v-if="captions">
            <div
              v-for="item in subs"
              :key="item.id"
              class="sub-row"
              :class="{ self: isSelfSub(item), draft: item.draft }"
            >
              <UserAvatar
                v-if="!isSelfSub(item)"
                class="sub-avatar"
                size="sm"
                :name="pById(item.pid).name"
                :src="pById(item.pid).avatar"
                :color="pById(item.pid).c"
              />
              <div class="sub-body">
                <div class="sub-meta">
                  <strong>{{ isSelfSub(item) ? '我' : pById(item.pid).name }}</strong>
                  <time>{{ fmtTime(item.t) }}</time>
                </div>
                <div class="sub-bubble">
                  <span class="sub-bubble-text">{{ item.text }}</span>
                  <span v-if="item.draft" class="sub-typing" aria-label="识别中">
                    <i /><i /><i />
                  </span>
                </div>
              </div>
              <UserAvatar
                v-if="isSelfSub(item)"
                class="sub-avatar"
                size="sm"
                :name="pById(item.pid).name"
                :src="pById(item.pid).avatar"
                :color="pById(item.pid).c"
              />
            </div>
            <FpEmpty
              v-if="!subs.length"
              description="还没有字幕，开口说话就会生成"
              :image-size="56"
            />
          </template>
          <FpEmpty v-else description="字幕已关闭" :image-size="64" />
        </div>

        <Transition name="subs-jump">
          <button
            v-if="tab === 'subs' && captions && subsFollowPaused"
            type="button"
            class="subs-jump"
            @click="jumpToLatest"
          >
            <Icon name="chevron-down" :size="14" />
            <span>{{ subsUnread > 0 ? `${subsUnread} 条新字幕` : '回到最新' }}</span>
          </button>
        </Transition>

        <div v-if="tab !== 'subs'" class="subs-list">
          <div v-for="item in participants" :key="item.id" class="member-row">
            <UserAvatar size="sm" :name="item.name" :src="item.avatar" :color="item.c" />
            <div class="member-id">
              <strong>{{ item.name }}</strong>
              <span>{{ item.role }}</span>
            </div>
            <span class="ico-slot" :style="{ color: item.muted ? 'var(--color-text-tertiary)' : 'var(--color-accent)' }">
              <Icon :name="item.muted ? 'mic-off' : 'mic'" :size="15" />
            </span>
            <div v-if="isHost && item.id !== localUserId" class="member-actions">
              <button type="button" class="link-btn" @click="manageMember(item, 'mute')">静音</button>
              <button type="button" class="link-btn danger" @click="manageMember(item, 'kick')">移出</button>
            </div>
          </div>
        </div>

      </FpCard>
    </div>

    <div class="ctrlbar">
      <button type="button" class="ctrl" :class="{ active: selfMuted }" :disabled="!micReady" @click="toggleMute">
        <span class="ctrl-ico"><Icon :name="selfMuted ? 'mic-off' : 'mic'" :size="20" /></span>
        <span>{{ micOpening ? '打开麦克风…' : selfMuted ? '已静音' : '静音' }}</span>
      </button>
      <button type="button" class="ctrl" :class="{ active: denoiseOn }" :disabled="!micReady" @click="toggleDenoise">
        <span class="ctrl-ico"><Icon name="headphones" :size="20" /></span>
        <span>{{ denoiseMode === 'enhanced' ? '增强降噪' : denoiseMode === 'off' ? '降噪关' : '降噪' }}</span>
      </button>
      <button type="button" class="ctrl" :disabled="!micReady" @click="openDevices">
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
      <button
        v-if="isHost && recording"
        type="button"
        class="ctrl"
        :class="{ active: recordingPaused }"
        @click="togglePauseRecording"
      >
        <span class="ctrl-ico"><Icon :name="recordingPaused ? 'play' : 'pause'" :size="20" /></span>
        <span>{{ recordingPaused ? '继续' : '暂停' }}</span>
      </button>
      <button v-else-if="!isHost" type="button" class="ctrl" disabled>
        <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
        <span>{{ recordingOn ? (remoteRecordingPaused && !isHost ? '主持人暂停中' : '主持人录音中') : '未录音' }}</span>
      </button>
      <button v-if="isHost" type="button" class="ctrl" @click="muteAllOpen = true">
        <span class="ctrl-ico"><Icon name="mic-off" :size="20" /></span>
        <span>全员静音</span>
      </button>
      <button type="button" class="ctrl" :class="{ active: captions }" @click="setCaptions(!captions)">
        <span class="ctrl-ico"><Icon name="captions" :size="20" /></span>
        <span>字幕</span>
      </button>
      <button v-if="desktopShell" type="button" class="ctrl" :class="{ active: floatOpen }" @click="toggleFloat">
        <span class="ctrl-ico"><Icon name="picture-in-picture" :size="20" /></span>
        <span>悬浮窗</span>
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
            background: recordingOn
              ? (isHost && recordingPaused ? 'var(--color-warning)' : 'var(--color-danger)')
              : 'var(--color-text-tertiary)',
            animation: recordingOn && !(isHost && recordingPaused) ? 'blink 2s infinite' : 'none'
          }"
        />
        <span v-if="isHost">
          {{
            recording
              ? (recordingPaused
                  ? `录音已暂停 · ${trackStats.live} 路音轨${trackStats.pending ? ` · 待传 ${trackStats.pending}` : ''}`
                  : `录音中 · ${trackStats.live} 路音轨${trackStats.pending ? ` · 待传 ${trackStats.pending}` : ''}`)
              : '录音已停止 · 参会者仍可继续'
          }}
        </span>
        <span v-else>
          {{ recordingOn ? (remoteRecordingPaused ? '主持人已暂停录音 · 你这边无需上传' : '主持人正在录音 · 你这边无需上传') : '本场未录音' }}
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
    <div v-if="inviteQr" class="invite-qr" v-html="inviteQr" />
    <p class="modal-note" style="margin: 12px 0 0">
      手机扫码直接进入；{{ locked ? '当前已锁定会议，需先解除锁定对方才能加入。' : '也可以用会议号在首页「加入会议」入会。' }}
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
      <div class="device-actions">
        <FpButton size="sm" variant="glass" @click="testSpeaker">
          <Icon name="volume-2" :size="14" />测试扬声器
        </FpButton>
      </div>
    </template>
    <template #footer>
      <FpButton variant="ghost" @click="deviceOpen = false">关闭</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="muteAllOpen" title="全员静音">
    <template #header>
      <h3 class="modal-title">静音所有参会者？</h3>
    </template>
    <p class="modal-note">
      将静音除你之外的所有参会者。被静音的参会者会收到提示，之后仍可自行解除静音。
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="muteAllOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="mutingAll" @click="confirmMuteAll">全员静音</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="leaveOpen" :title="isHost ? '结束会议' : '离开会议'">
    <template #header>
      <h3 class="modal-title">{{ isHost ? '结束这场会议？' : '离开会议？' }}</h3>
    </template>
    <p v-if="isHost" class="modal-note">
      结束会议会停止录音与字幕，所有参会者一起退出。结束后会由这台电脑执行会后识别。
    </p>
    <p v-else class="modal-note">
      离开后会议继续进行，可以用会议号重新加入。
    </p>
    <div v-if="isHost" class="end-post">
      <div class="end-post-head">
        <span>会后识别模型</span>
        <em>由本机识别录音，可自行选择模型</em>
      </div>
      <div v-if="endPostLoading && !endPostStatus" class="end-post-loading">正在读取本机模型…</div>
      <div v-else-if="endPostStatus" class="end-post-options">
        <button
          type="button"
          class="end-post-option"
          :class="{ active: endPostChoice === 'auto' }"
          @click="endPostChoice = 'auto'"
        >
          <span class="end-post-radio" aria-hidden="true" />
          <span class="end-post-option-main">
            <span class="end-post-option-title">
              <strong>自动选择</strong>
              <FpTag size="sm" type="primary">推荐</FpTag>
            </span>
            <span class="end-post-option-desc">
              按电脑硬件自动选择：可用 GPU 且内存充足时优先 1.7B，否则 0.6B
            </span>
          </span>
        </button>
        <button
          v-for="model in endPostModels"
          :key="`end-post-${model.id}`"
          type="button"
          class="end-post-option"
          :class="{ active: endPostChoice === model.id }"
          :disabled="!model.installed"
          @click="endPostChoice = model.id"
        >
          <span class="end-post-radio" aria-hidden="true" />
          <span class="end-post-option-main">
            <span class="end-post-option-title">
              <strong>{{ model.displayName }}</strong>
              <FpTag size="sm" :type="model.installed ? 'success' : undefined">
                {{ model.installed ? '已安装' : '未安装' }}
              </FpTag>
            </span>
            <span class="end-post-option-desc">
              {{ model.id.includes('1.7') ? '识别更准确，耗时更长' : '速度快、占用低' }}
            </span>
          </span>
        </button>
      </div>
      <p v-if="endPostStatus && !endPostHasInstalled" class="end-post-tip">
        本机还没有可用的会后识别模型；可先用「自动选择」结束会议，再到「设置 → 语音识别模型」下载，任务会自动继续。
      </p>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="leaveOpen = false">取消</FpButton>
      <FpButton v-if="isHost" variant="glass" @click="leaveMeeting">暂时离开</FpButton>
      <FpButton variant="danger" @click="isHost ? endMeeting() : leaveMeeting()">
        {{ isHost ? '结束会议' : '离开会议' }}
      </FpButton>
    </template>
  </FpModal>

  <FpModal
    v-model:visible="captionModelOpen"
    :before-close="handleCaptionModalBeforeClose"
    title="下载语音识别模型"
  >
    <template #header>
      <h3 class="modal-title">开启实时字幕前选择语音识别模型</h3>
    </template>
    <p class="modal-note">
      实时字幕由主持人电脑上的本地模型识别，所有参会者都能实时看到带发言人头像与姓名的气泡字幕。
      请在下方选择会议中要使用的模型：0.6B 响应更快、适合实时字幕；1.7B 识别更准、占用更高。
      点击主按钮后，应用会自动下载到本地模型目录、校验大小与 SHA-256 并安装，完成后自动加载模型并开启字幕；
      网络不稳定时，可展开「手动下载」，把下载好的文件放到应用本地模型目录后扫描导入。
    </p>
    <div class="caption-model-choice">
      <div class="caption-model-choice-label">会议中 · 实时字幕模型</div>
      <div class="caption-model-options">
        <button
          v-for="model in captionModels"
          :key="`caption-pick-${model.id}`"
          type="button"
          class="caption-model-option"
          :class="{ active: captionPickModel.id === model.id }"
          :disabled="captionModelImporting || captionModelBusy"
          @click="chooseCaptionModel(model.id)"
        >
          <span class="caption-model-radio" aria-hidden="true" />
          <span class="caption-model-option-main">
            <span class="caption-model-option-title">
              <strong>{{ model.displayName }}</strong>
              <FpTag v-if="model.id === 'qwen3-asr-0.6b'" size="sm" type="primary">推荐实时字幕</FpTag>
              <FpTag size="sm" :type="model.installed ? 'success' : 'warning'">
                {{ model.installed ? '已安装' : `约 ${formatModelSize(model.sizeBytes)}` }}
              </FpTag>
            </span>
            <span class="caption-model-option-desc">
              {{ model.id.includes('1.7') ? '识别更准确，占用内存 / 显存更高' : '响应更快、占用更低' }}
            </span>
          </span>
        </button>
      </div>
      <div class="caption-model-choice-hint">
        {{ captionPickModel.displayName }} · 约 {{ formatModelSize(captionPickModel.sizeBytes || 850423456) }}
        （{{ captionPickModel.fileName || 'Qwen3-ASR-0.6B-Q8_0.gguf' }}）
        <template v-if="captionPickModel.installed"> · 已安装，点击下方按钮直接启用</template>
      </div>
    </div>
    <div v-if="captionModelImporting" class="caption-model-progress">
      <div class="update-progress-track">
        <div class="update-progress-bar" :style="{ width: `${captionModelPercent}%` }" />
      </div>
      <div class="update-progress-text">{{ captionModelStatusText }}</div>
    </div>
    <FpAlert
      v-if="captionModelError || (captionModelProgress && captionModelProgress.phase === 'failed')"
      :key="captionModelError || captionModelProgress.message"
      class="caption-model-error-banner"
      type="error"
      title="模型下载失败"
      closable
      @close="dismissCaptionModelError"
    >
      {{ captionModelError || captionModelProgress.message }}
    </FpAlert>

    <div v-if="captionManualOpen" class="caption-model-manual">
      <FpAlert type="info" title="手动下载兜底">
        在下方地址任选一个下载模型，把下载好的 .gguf 或整包 .zip 放到应用的本地模型目录，再点「扫描并导入」。
        该目录位于应用数据目录下，清理浏览器下载目录不会影响它。
      </FpAlert>
      <div class="caption-model-path">
        <div class="caption-model-path-copy">
          <span>应用本地模型目录</span>
          <code>{{ captionPickModel.manualDir || captionModel.manualDir || '正在读取路径…' }}</code>
        </div>
        <div class="caption-model-path-actions">
          <FpButton size="sm" variant="glass" @click="openCaptionModelFolder">
            <Icon name="folder" :size="14" />打开目录
          </FpButton>
          <FpButton size="sm" variant="glass" @click="copyCaptionModelDir">
            <Icon name="copy" :size="14" />复制路径
          </FpButton>
        </div>
      </div>
      <AsrModelSources :sources="captionPickModel.sources || []" />
      <div class="caption-model-manual-actions">
        <FpButton size="sm" variant="primary" :loading="captionModelBusy && !captionModelImporting" :disabled="captionModelImporting" @click="scanCaptionManual">
          <Icon name="search" :size="14" />扫描并导入
        </FpButton>
        <FpButton size="sm" variant="ghost" :disabled="captionModelImporting" @click="importCaptionModel">
          <Icon name="upload" :size="14" />选择其他位置文件
        </FpButton>
      </div>
    </div>
    <button
      v-else
      type="button"
      class="caption-model-manual-toggle"
      @click="captionManualOpen = true"
    >
      <Icon name="folder" :size="13" />网络有问题？切换为手动下载
    </button>

    <template #footer>
      <FpButton
        variant="ghost"
        :disabled="captionModelImporting || captionModelBusy"
        @click="captionModelOpen = false"
      >
        暂不开启
      </FpButton>
      <FpButton v-if="captionModelDownloading" variant="ghost" @click="cancelCaptionDownload">
        <Icon name="x" :size="15" />取消下载
      </FpButton>
      <FpButton
        variant="primary"
        :loading="captionModelImporting || captionModelBusy"
        :disabled="captionModelImporting || captionModelBusy"
        @click="downloadCaptionModel"
      >
        <Icon v-if="!captionModelImporting && !captionModelBusy" name="download" :size="15" />
        {{
          captionModelDownloading
            ? '正在下载模型…'
            : captionModelImporting
              ? '正在校验并安装…'
              : captionPickModel.installed
                ? `使用 ${captionPickModel.displayName} 并开启`
                : '下载模型并开启'
        }}
      </FpButton>
    </template>
  </FpModal>

  <AsrSetupModal
    v-model:visible="asrSetupOpen"
    :context="asrSetupContext"
    :preset-caption-id="captionTarget.id"
    :preset-post-id="(captionModel && captionModel.postModelId) || 'auto'"
    @done="handleAsrSetupDone"
    @dismiss="handleAsrSetupDismiss"
  />
</template>

<style scoped>
.agenda-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  margin-bottom: 14px;
  border-radius: var(--r-lg);
}
.agenda-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.agenda-title {
  font-size: 13.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.agenda-time {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-accent);
  flex-shrink: 0;
}
.agenda-time.over {
  color: var(--color-danger);
}
.agenda-over-tip {
  font-size: 11.5px;
  color: var(--color-danger);
  flex-shrink: 0;
}
.agenda-idle {
  font-size: 12.5px;
  color: var(--color-text-tertiary);
}
.agenda-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.member-actions {
  display: flex;
  gap: 10px;
  margin-left: 8px;
}
.member-actions .link-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 12px;
  color: var(--color-accent);
  cursor: pointer;
}
.member-actions .link-btn.danger { color: var(--color-danger); }
.device-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}
/* 二维码用白色底，深色主题下也能正常扫 */
.invite-qr {
  display: flex;
  justify-content: center;
  margin: 14px 0 0;
  padding: 12px;
  border-radius: 16px;
  background: #fff;
}
.invite-qr :deep(svg) {
  width: 168px;
  height: 168px;
  display: block;
}
.caption-engine-tip {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 2px 8px;
  font-size: 12px;
  color: var(--color-text-secondary, #666);
}
.caption-model-progress {
  margin: 12px 0 4px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(127, 127, 127, 0.08);
}
.caption-model-progress .update-progress-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.2);
  overflow: hidden;
}
.caption-model-progress .update-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--accent-grad, linear-gradient(90deg, #0a84ff, #5ac8fa));
  transition: width 0.2s ease;
}
.caption-model-progress .update-progress-text {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-text-secondary, #666);
  word-break: break-word;
}
.caption-model-error-banner {
  margin: 10px 0 0;
}
.caption-model-choice {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}
.caption-model-choice-label {
  font-size: 11.5px;
  font-weight: 650;
  color: var(--color-text-secondary);
}
.caption-model-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.caption-model-option {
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
.caption-model-option:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
}
.caption-model-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 0 0 1px var(--color-accent-soft);
}
.caption-model-option:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}
.caption-model-radio {
  flex: none;
  width: 14px;
  height: 14px;
  margin-top: 2px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 50%;
}
.caption-model-option.active .caption-model-radio {
  border-color: var(--color-accent);
}
.caption-model-option.active .caption-model-radio::after {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-accent);
}
.caption-model-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.caption-model-option-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.caption-model-option-title strong {
  font-size: 12.5px;
  font-weight: 650;
  color: var(--color-text-primary);
  line-height: 1.4;
}
.caption-model-option-desc {
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-text-tertiary);
}
.caption-model-choice-hint {
  font-size: 11px;
  line-height: 1.55;
  color: var(--color-text-tertiary);
  word-break: break-word;
}
.end-post {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 12px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--glass-bg-input);
}
.end-post-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}
.end-post-head span {
  font-size: 12px;
  font-weight: 650;
  color: var(--color-text-primary);
}
.end-post-head em {
  font-style: normal;
  font-size: 11px;
  color: var(--color-text-tertiary);
}
.end-post-loading {
  padding: 8px 0;
  font-size: 11.5px;
  color: var(--color-text-tertiary);
}
.end-post-options {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 210px;
  overflow-y: auto;
}
.end-post-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--glass-bg-input);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}
.end-post-option:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
}
.end-post-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.end-post-option:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.end-post-radio {
  flex: none;
  width: 13px;
  height: 13px;
  margin-top: 2px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 50%;
}
.end-post-option.active .end-post-radio {
  border-color: var(--color-accent);
}
.end-post-option.active .end-post-radio::after {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
}
.end-post-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.end-post-option-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.end-post-option-title strong {
  font-size: 12px;
  font-weight: 650;
  color: var(--color-text-primary);
}
.end-post-option-desc {
  font-size: 10.5px;
  line-height: 1.45;
  color: var(--color-text-tertiary);
}
.end-post-tip {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--color-warning, #b25000);
}
.caption-model-manual-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 10px;
  padding: 4px 2px;
  border: 0;
  background: transparent;
  color: var(--color-accent);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 180ms ease;
}
.caption-model-manual-toggle:hover {
  opacity: 0.78;
}
.caption-model-manual {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 12px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--glass-bg-input);
  max-height: 320px;
  overflow-y: auto;
  animation: caption-manual-in 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes caption-manual-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
.caption-model-manual :deep(.fp-alert) {
  margin: 0;
}
.caption-model-path {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px dashed var(--color-border-strong);
  background: var(--surface-3);
}
.caption-model-path-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.caption-model-path-copy span {
  font-size: 11px;
  color: var(--color-text-tertiary);
}
.caption-model-path-copy code {
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--color-text-secondary);
  word-break: break-all;
}
.caption-model-path-actions,
.caption-model-manual-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
