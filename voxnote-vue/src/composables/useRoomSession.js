import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import TRTC from 'trtc-sdk-v5'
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
import {
  createEnhancedMic,
  engineLabel,
  normalizeDenoiseMode,
  DENOISE_LABELS,
  DENOISE_MODES
} from '../data/denoise'
import { recordDiagnostic } from '../data/diagnostics'
import { avatarColor, fmtMeetingNo, inviteUrl } from '../utils/meeting'
import { effectivePostModel } from '../utils/asr'
import { copyText } from '../utils/clipboard'
import { playTestTone } from '../utils/audio'
import { qrSvg } from '../utils/qrcode'
import { useRecordingUploader } from './useRecordingUploader'
import { useAsrModels } from './useAsrModels'
import { useCaptionPipeline } from './useCaptionPipeline'

/* 会议进行中主会话：会议加载、TRTC 进房 / 事件 / 重连 / 设备切换、成员刷新、事件流与心跳、离会收尾；
 * 同时创建共享上下文 ctx 并装配录音上传 / 字幕模型 / 字幕管线三个子模块 */
export function useRoomSession() {
  const route = useRoute()
  const router = useRouter()

  const meeting = ref(null)
  const participants = ref([])
  const loading = ref(true)
  const error = ref('')
  const elapsed = ref(0)
  const captions = ref(true)
  /* 降噪三档：off / standard / enhanced（本地 WASM）。会中点击控制条按钮循环切换 */
  const denoiseMode = ref(normalizeDenoiseMode(loadSettings()))
  const denoiseEngine = ref('')
  /* DeepFilterNet3 负载过高自动回退标准降噪时防止重复触发 */
  let overloadBusy = false
  /* 切档过程中避免连点或与过载回退并发重建本地音频链路 */
  let denoiseBusy = false
  const recording = ref(true)
  const recordingPaused = ref(false)
  const inviteOpen = ref(false)
  const leaveOpen = ref(false)
  const deviceOpen = ref(false)
  const deviceLoading = ref(false)
  const micList = ref([])
  const speakerList = ref([])
  const currentMic = ref('')
  const currentSpeaker = ref('')
  const inviteLink = ref('')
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
  /* 议程与计时：倒计时以服务端下发的 startedAtMs 为准，本地每秒刷新 */
  const agenda = ref({ items: [], index: -1, startedAtMs: 0 })
  const agendaNow = ref(Date.now())
  const muteAllOpen = ref(false)
  const mutingAll = ref(false)
  /* 成员端看到的主持人暂停录音状态（录音仍开启，只是暂停出分片） */
  const remoteRecordingPaused = ref(false)

  /* 共享上下文：跨 composable / 子组件共享的响应式状态、可变字段与动作 */
  const ctx = {
    route,
    router,
    meeting,
    participants,
    loading,
    error,
    elapsed,
    captions,
    denoiseMode,
    denoiseEngine,
    recording,
    recordingPaused,
    remoteRecordingPaused,
    inviteOpen,
    leaveOpen,
    deviceOpen,
    deviceLoading,
    micList,
    speakerList,
    currentMic,
    currentSpeaker,
    inviteLink,
    volumes,
    selfMuted,
    connectionState,
    hostReconnecting,
    netQuality,
    netLoss,
    netRtt,
    roomReady,
    micReady,
    micOpening,
    locking,
    joinStage,
    obsStatus,
    obsRecording,
    agenda,
    agendaNow,
    muteAllOpen,
    mutingAll,
    /* 非响应式共享可变状态：跨模块通过 ctx.xxx 读写 */
    trtc: null,
    localUserId: '',
    lastRecState: '',
    lastCaptionAt: 0,
    joinedOnce: false,
    enhancedMic: null,
    localAudioEpoch: 0,
    pendingCaptionAfterSetup: false
  }

  const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
  const meetingNoText = computed(() => fmtMeetingNo(meeting.value && meeting.value.meetingNo) || '—')
  const locked = computed(() => Boolean(meeting.value && meeting.value.locked))
  const denoiseOn = computed(() => denoiseMode.value !== 'off')
  const recordingOn = computed(() =>
    isHost.value ? recording.value : Boolean(meeting.value && meeting.value.recording)
  )
  /* 邀请二维码跟着实际访问地址走，手机扫码即可打开落地页 */
  const inviteQr = computed(() => qrSvg(inviteLink.value, { cellSize: 4, margin: 1 }))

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
    return Boolean(item && item.pid && item.pid === ctx.localUserId)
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

  Object.assign(ctx, {
    isHost,
    meetingNoText,
    locked,
    denoiseOn,
    recordingOn,
    inviteQr,
    currentAgenda,
    micId,
    netQualityText,
    meta,
    speakingId,
    desktopShell,
    floatOpen,
    fmtTime,
    pById,
    isSelfSub,
    volumeOf,
    volOn,
    volHeight,
    playTone
  })

  /* 子模块：录音分片上传 / 字幕模型 / 字幕管线，共用同一份 ctx */
  useRecordingUploader(ctx)
  useAsrModels(ctx)
  useCaptionPipeline(ctx)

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
        else if (id === 'captions') ctx.setCaptions(!captions.value)
        else if (id === 'recording' && isHost.value) {
          /* 主持人快捷键：没在录音就开始录音，正在录音则暂停 / 继续 */
          if (ctx.tracks.size) ctx.togglePauseRecording()
          else ctx.toggleRecording()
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

  /* 会中打开设置抽屉改动后立刻生效（不必退出会议重进）：
   * 字幕字号 / 位置同步到字幕区；OBS 端口 / 密码 / 开关变化时重建 OBS 连接 */
  function onSettingsUpdated(event) {
    const next = (event && event.detail) || loadSettings()
    ctx.captionSize.value = Number(next.captionSize) || 16
    ctx.captionPos.value = next.captionPosition === 'top' ? 'top' : 'bottom'
    ctx.captionBubble.value = normalizeBubbleStyle(next.captionBubble)
    ctx.handleObsSettings(next)
  }

  function upsertRemote(userId) {
    if (!userId || userId === ctx.localUserId) return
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
  let memberTimer = null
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

  function netToast(payload) {
    const now = Date.now()
    if (now - lastNetToastAt < NET_TOAST_GAP_MS) return
    lastNetToastAt = now
    showToast(payload)
  }

  function beginReconnect() {
    if (!meeting.value || !ctx.joinedOnce || reconnectStartedAt) return
    reconnectStartedAt = Date.now()
    reconnectAttempt = 0
    recordDiagnostic('reconnect', '连接中断，进入自愈流程')
    /* 抖动时只更新标题栏状态，不弹提示；真断久了才由 finishReconnect 或退出时提示 */
    connectionState.value = '重连中…'
    /* 远端音轨已经随断线消失，先把这几路收尾，重进房后重新挂新的音轨；
     * 主持人自己的麦克风是独立采集的，录音不中断 */
    ctx.tracks.forEach((state, pid) => {
      if (state.remote) ctx.stopTrack(pid).catch(() => {})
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
    ctx.resumeUploads()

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
    ctx.finishRecording().catch(() => {})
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
      const old = ctx.trtc
      ctx.trtc = null
      roomReady.value = false
      micReady.value = false
      if (old) {
        await Promise.resolve().then(() => old.exitRoom()).catch(() => {})
        await Promise.resolve().then(() => old.destroy()).catch(() => {})
      }
      /* 重进房后参会者列表以 SDK 事件为准，先清掉可能已经离开的人 */
      participants.value = participants.value.filter((item) => item.id === ctx.localUserId)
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

  function attachTrtcEvents() {
    const sdk = ctx.trtc
    const EVT = TRTC.EVENT || {}
    sdk.on(EVT.REMOTE_USER_ENTER, ({ userId }) => {
      upsertRemote(userId)
      playTone('join')
      /* 名字以服务端成员表为准，拉一次把占位名换成真实姓名 */
      scheduleMemberRefresh()
      showToast({ message: '有参会者进入房间', tone: 'info' })
    })
    sdk.on(EVT.REMOTE_USER_EXIT, ({ userId }) => {
      participants.value = participants.value.filter((item) => item.id !== userId)
      delete volumes.value[userId]
      playTone('leave')
      /* 人走了就收掉他这一路录音与字幕采集，资产随即定格 */
      if (ctx.tracks.has(userId)) ctx.stopTrack(userId).catch(() => {})
      ctx.disposeCaptionTap(userId)
    })
    sdk.on(EVT.REMOTE_AUDIO_AVAILABLE, ({ userId }) => {
      upsertRemote(userId)
      /* 主持人这边一收到远端音轨就挂上独立录音器，字幕开启时同步挂一路 PCM 采集 */
      ctx.attachRemoteTrack(userId)
      ctx.scheduleRemoteAttach(userId)
      ctx.attachCaptionTap(userId)
    })
    sdk.on(EVT.AUDIO_VOLUME, (payload) => {
      const list = payload && Array.isArray(payload.result) ? payload.result : []
      const next = { ...volumes.value }
      list.forEach((info) => {
        if (!info) return
        next[info.userId || ctx.localUserId] = Number(info.volume) || 0
      })
      volumes.value = next
    })
    /* 网络质量：连续 3 次（约 6 秒）劣化才判定为真差，恢复也要连续 3 次，
     * 提示音与 toast 都走 netToast 的 30 秒间隔，避免弱网下反复弹窗 */
    sdk.on(EVT.NETWORK_QUALITY, (payload) => {
      if (!ctx.joinedOnce || !payload) return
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
    sdk.on(EVT.CONNECTION_STATE_CHANGED, (payload) => {
      const state = typeof payload === 'string' ? payload : (payload && payload.state) || ''
      /* 还没成功进过房时，SDK 的断开/重连只是首次接入过程中的状态，不算“掉线”，
       * 由 enterRoom 的超时统一收口，否则会一边进不去一边反复弹重连提示 */
      if (!ctx.joinedOnce) return
      /* 断开与重连中的处理一样：进入自愈流程，抖动由 beginReconnect 内部去噪 */
      if (state === 'DISCONNECTED' || state === 'RECONNECTING') {
        beginReconnect()
        return
      }
      connectionState.value = ''
      finishReconnect()
    })
  }

  async function enterRoom(target, { rejoin = false } = {}) {
    const credential = await fetchRtcCredential()
    ctx.localUserId = credential.userId

    ctx.trtc = TRTC.create()
    attachTrtcEvents()
    ctx.trtc.enableAudioVolumeEvaluation(200)

    const numericRoomId = Number(String(target.roomId || target.id).replace(/\D/g, '')) || 1001
    const startedAt = Date.now()
    // 信令不可达时 SDK 会一直重试，这里必须自己收口，否则页面永远停在“正在接入会议”
    await withTimeout(
      ctx.trtc.enterRoom({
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
    ctx.joinedOnce = true
    /* 标记「会议进行中」：此后离开会议页的导航会被守卫拦下并确认 */
    enterLiveRoom({ id: target.id, title: target.title, isHost: Boolean(isHost.value) })

    if (rejoin) {
      /* 重进房时房间里的远端参会者由 SDK 重新发 REMOTE_USER_ENTER，这里补挂一次录音 */
      participants.value.forEach((item) => {
        if (item.id !== ctx.localUserId) ctx.scheduleRemoteAttach(item.id)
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

  /* 增强降噪链路：处理后的同一路流分别 clone 给 TRTC 发布，并用于主持人分轨录音与字幕识别，
   * 保证通话、录音、字幕听到的是同一份处理后的声音 */
  async function disposeEnhancedMic() {
    if (!ctx.enhancedMic) return
    const mic = ctx.enhancedMic
    ctx.enhancedMic = null
    denoiseEngine.value = ''
    try {
      await mic.destroy()
    } catch (e) {
      /* 释放失败按已释放处理，避免卡住后续重开 */
    }
  }

  /* DeepFilterNet3 连续两个统计窗口超过负载阈值时，自动回退到标准降噪（浏览器稳态降噪），
   * 避免低端机掉帧、爆音影响会议；本场会议内不再自动尝试 DFN3 */
  async function handleEngineOverload(load) {
    if (denoiseMode.value !== 'enhanced' || overloadBusy || denoiseBusy) return
    overloadBusy = true
    console.warn(`[room] AI 降噪负载偏高（${Math.round(load * 100)}%），回退标准降噪`)
    const wasMuted = selfMuted.value
    try {
      await ctx.trtc.stopLocalAudio().catch(() => {})
      await disposeEnhancedMic()
      denoiseMode.value = 'standard'
      saveSettings({ denoiseMode: 'standard', enhanceDenoise: false })
      await startLocalAudioOnce({ mute: wasMuted })
      micReady.value = true
      if (isHost.value && captions.value) ctx.attachOwnCaptionTap()
      if (isHost.value && recording.value && ctx.tracks.has(ctx.localUserId)) {
        await ctx.stopTrack(ctx.localUserId).catch(() => {})
        await ctx.startOwnTrack().catch(() => {})
      }
      showToast({ message: '设备算力有限，已切换为标准降噪', tone: 'warning' })
      reportEvent('device', { detail: '增强降噪负载偏高，自动切换为标准降噪' })
    } catch (e) {
      console.warn('[room] 自动切换标准降噪失败', e)
      showToast({ message: '自动切换标准降噪失败，请手动切换降噪档位', tone: 'error' })
    } finally {
      overloadBusy = false
    }
  }

  async function ensureEnhancedMic() {
    if (denoiseMode.value !== 'enhanced') {
      await disposeEnhancedMic()
      return
    }
    if (ctx.enhancedMic) return
    const mic = await createEnhancedMic({
      deviceId: micId.value,
      onOverload: handleEngineOverload
    })
    ctx.enhancedMic = mic
    denoiseEngine.value = mic.engine
  }

  /* 起本地音频：增强档用本地 WASM 处理后的自定义音轨，
   * off / standard 仍交给 SDK 自带 3A（自定义音轨不会经过 TRTC 的音频处理） */
  async function startLocalAudioOnce({ mute }) {
    await ensureEnhancedMic()
    const processed = ctx.enhancedMic ? ctx.enhancedMic.stream.getAudioTracks()[0] : null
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
      ctx.trtc.startLocalAudio({ publish: true, mute, option }),
      25000,
      '打开麦克风'
    )
    /* 记录实际落到音轨上的降噪/3A 状态，便于排查“切了档位但没生效” */
    try {
      if (processed) {
        console.info(`[room] 本地音频：增强降噪 ${engineLabel(denoiseEngine.value)}`.trim())
      } else {
        const track = ctx.trtc.getAudioTrack()
        const actual = track && track.getSettings ? track.getSettings() : {}
        console.info(
          `[room] 本地音频：${denoiseMode.value === 'standard' ? '标准降噪' : '关闭降噪'}` +
            ` · noiseSuppression=${String(actual.noiseSuppression)}` +
            ` · echoCancellation=${String(actual.echoCancellation)}` +
            ` · autoGainControl=${String(actual.autoGainControl)}`
        )
      }
    } catch (e) {
      /* 查询音轨设置失败不影响通话 */
    }
    /* 本地音频（重新）建立：字幕采集据此换用新的本地上行音轨 */
    ctx.localAudioEpoch += 1
  }

  /* 打开麦克风：进房之后再采集，静音入会直接在 startLocalAudio 里带 mute，
   * 避免先开麦再说一句的瞬间漏音；重连回来保持当前静音状态。
   * 增强降噪失败时自动降级为标准降噪重试一次，不阻塞入会。 */
  async function openMic({ rejoin = false } = {}) {
    if (!ctx.trtc) return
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
          await ctx.trtc.stopLocalAudio().catch(() => {})
          await disposeEnhancedMic()
          denoiseMode.value = 'standard'
          saveSettings({ denoiseMode: 'standard', enhanceDenoise: false })
          showToast({ message: '增强降噪不可用，已回退标准降噪', tone: 'warning' })
        }
      }
      if (failure) throw failure
      console.info(
        `[room] 打开麦克风耗时 ${Date.now() - startedAt} ms` +
          (denoiseEngine.value ? ` · 增强降噪 ${engineLabel(denoiseEngine.value)}` : '')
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
      ctx.lastRecState = current.recording ? 'recording' : 'stopped'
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
        if (recording.value) await ctx.startRecording()
        /* 主持人是否录音以本地开关为准，顺手把状态同步给成员端 */
        else await API.setRecording(current.id, false).catch(() => {})
        /* 设置里开了 OBS 联动就接上；连不上不影响会中任何功能 */
        ctx.startObsSync()
      }
      scheduleMemberRefresh()
      let modelInfo = null
      if (window.voxnote && window.voxnote.captions && window.voxnote.captions.modelStatus) {
        modelInfo = await window.voxnote.captions.modelStatus().catch(() => null)
        if (modelInfo) ctx.captionModel.value = modelInfo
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
          ctx.asrSetupContext.value = isHost.value ? 'meeting' : 'member'
          ctx.pendingCaptionAfterSetup = Boolean(isHost.value && captions.value)
          if (isHost.value) captions.value = false
          ctx.captionModelOpen.value = false
          ctx.asrSetupOpen.value = true
        }
      }
      if (captions.value) {
        if (isHost.value && window.voxnote && window.voxnote.captions) {
          if (modelInfo && ctx.captionTarget.value.installed) {
            await ctx.startCaptionFeed()
          } else if (!firstMeetingSetup) {
            /* 会前勾选了字幕但本机还没有模型：引导下载，下载完成后自动开启 */
            captions.value = false
            ctx.openCaptionModelDialog()
          }
        }
        /* 成员端只显示字幕面板（由主持人电脑统一识别，经 SSE 实时广播），不需要模型 */
      }
      /* 主持人把当前字幕开关状态同步给全员（模型缺失没开起来 / 会前就关着时，成员端也跟着收起） */
      if (isHost.value) ctx.publishCaptionsState()

      const feed = await API.fetchSubtitles(current.id, 0).catch(() => ({ items: [], cursor: 0 }))
      ctx.applyInitialSubtitles(feed)

      /* 实时字幕走事件流；连不上再降级成 5 秒轮询 */
      ctx.startEvents()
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

  async function toggleMute() {
    if (!ctx.trtc || !micReady.value) return
    const next = !selfMuted.value
    try {
      /* v5 的静音 / 取消静音都走 updateLocalAudio({ mute })，不再有 muteLocalAudio */
      await ctx.trtc.updateLocalAudio({ mute: next })
      selfMuted.value = next
      participants.value = participants.value.map((item) =>
        item.id === ctx.localUserId ? { ...item, muted: next } : item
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
   * 增强档在本地用 DeepFilterNet3 WASM 处理后，把自定义音轨交给 TRTC，
   * 不启用 TRTC 的付费 AI 降噪；切换档位会重建本地上行链路，主持人录音另起一段。 */
  async function toggleDenoise() {
    if (!micReady.value) return
    const index = DENOISE_MODES.indexOf(denoiseMode.value)
    const next = DENOISE_MODES[(index + 1) % DENOISE_MODES.length]
    await applyDenoiseMode(next)
  }

  async function applyDenoiseMode(next) {
    if (!DENOISE_MODES.includes(next) || next === denoiseMode.value) return
    if (denoiseBusy || overloadBusy) return
    const prev = denoiseMode.value

    /* 麦克风还没打开：只记偏好，下次打开时生效 */
    if (!ctx.trtc || !micReady.value) {
      denoiseMode.value = next
      saveSettings({ denoiseMode: next, enhanceDenoise: next === 'enhanced' })
      showToast({ message: `降噪档位：${DENOISE_LABELS[next]}（下次入会生效）`, tone: 'info' })
      return
    }

    const wasMuted = selfMuted.value
    denoiseBusy = true
    try {
      /* 三档切换统一重建本地上行链路：自定义音轨无法原地切回默认麦克风，
       * 而 off ↔ standard 只靠 applyConstraints 在部分设备/驱动上不会真正刷新降噪处理，
       * 重建采集能确保 noiseSuppression 等约束落到新音轨上。 */
      await ctx.trtc.stopLocalAudio().catch(() => {})
      await disposeEnhancedMic()
      denoiseMode.value = next
      await startLocalAudioOnce({ mute: wasMuted })

      micReady.value = true
      saveSettings({ denoiseMode: next, enhanceDenoise: next === 'enhanced' })
      /* 切档后本地上行音轨换了：字幕里自己那一路的采集立刻换到新音轨上 */
      if (isHost.value && captions.value) ctx.attachOwnCaptionTap()

      /* 主持人正在录自己这一路：链路重建过，另起一段继续录 */
      if (isHost.value && recording.value && ctx.tracks.has(ctx.localUserId)) {
        await ctx.stopTrack(ctx.localUserId).catch(() => {})
        await ctx.startOwnTrack().catch(() => {})
      }

      const suffix =
        next === 'enhanced' && denoiseEngine.value ? ` · 本地 ${engineLabel(denoiseEngine.value)}` : ''
      showToast({
        message: `降噪档位：${DENOISE_LABELS[next]}${suffix}`,
        tone: next === 'off' ? 'info' : 'success'
      })
      reportEvent('device', { detail: `切换降噪档位为${DENOISE_LABELS[next]}` })
    } catch (e) {
      /* 增强档初始化失败时统一回退标准降噪；其他切档失败恢复切换前的档位，避免没有声音 */
      const failedEnhanced = next === 'enhanced'
      denoiseMode.value = failedEnhanced ? 'standard' : prev
      if (failedEnhanced) saveSettings({ denoiseMode: 'standard', enhanceDenoise: false })
      try {
        await ctx.trtc.stopLocalAudio().catch(() => {})
        await disposeEnhancedMic()
        await startLocalAudioOnce({ mute: wasMuted })
        micReady.value = true
        if (isHost.value && captions.value) ctx.attachOwnCaptionTap()
        if (isHost.value && recording.value && ctx.tracks.has(ctx.localUserId)) {
          await ctx.stopTrack(ctx.localUserId).catch(() => {})
          await ctx.startOwnTrack().catch(() => {})
        }
      } catch (restoreError) {
        micReady.value = false
      }
      if (failedEnhanced) {
        reportEvent('device', { detail: '增强降噪不可用，自动回退标准降噪' })
        showToast({ message: '增强降噪不可用，已回退标准降噪', tone: 'warning' })
      } else {
        showToast({ message: `切换降噪失败：${e.message}`, tone: 'error' })
      }
    } finally {
      denoiseBusy = false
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
      if (fallback && ctx.trtc && micReady.value) {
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
      const mic = await createEnhancedMic({
        deviceId,
        onOverload: handleEngineOverload
      })
      const old = ctx.enhancedMic
      await ctx.trtc.stopLocalAudio().catch(() => {})
      ctx.enhancedMic = mic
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
    await ctx.trtc.updateLocalAudio({ option: { microphoneId: deviceId } })
  }

  async function switchMic(deviceId) {
    if (!ctx.trtc || !micReady.value || !deviceId) return
    try {
      await applyMicDevice(deviceId)
      currentMic.value = deviceId
      saveSettings({ mic: deviceId })
      reportEvent('device', { detail: '切换了输入设备' })
      /* 主持人正在录自己的麦克风：换设备就另起一段，旧的一路当场定格 */
      if (isHost.value && recording.value && ctx.tracks.has(ctx.localUserId)) {
        await ctx.stopTrack(ctx.localUserId).catch(() => {})
        await ctx.startOwnTrack().catch(() => {})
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
    API.reportEvent(current.id, { pid: ctx.localUserId, t: elapsed.value, type, body }).catch(() => {})
  }

  /* 主持人心跳：桌面端交给主进程独立上报（不受渲染层卡顿 / 后台请求挂起影响）；
   * 浏览器端退回渲染层定时请求，服务端连续收不到才会先提示重连、超时再结束会议 */
  let heartbeatTimer = null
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
    ctx.resumeUploads()
    /* 网络恢复后立刻补拉字幕并检查 SSE 长连接是否还活着 */
    ctx.resumeSubtitleSync('network_online')
  }

  function handleVisibilityDiag() {
    diagLog('visibility_change', {
      visibility: document.visibilityState,
      meetingId: (meeting.value && meeting.value.id) || '',
      role: currentRole()
    })
    if (document.visibilityState === 'visible') ctx.resumeSubtitleSync('visibility_visible')
  }

  function handleFocusDiag() {
    diagLog('window_focus', { meetingId: (meeting.value && meeting.value.id) || '' })
    ctx.resumeSubtitleSync('window_focus')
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
    ctx.stopCaptionFeed()
    ctx.stopEvents()
    ctx.stopPollingFallback()
    stopHeartbeat()
    ctx.stopObsSync()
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
    ctx.captionModelOpen.value = false
    ctx.stopCaptionTaps()
    ctx.remoteTimers.forEach((timer) => clearTimeout(timer))
    ctx.remoteTimers.clear()
    reportEvent('leave')
    if (!ctx.trtc) return
    const current = ctx.trtc
    ctx.trtc = null
    roomReady.value = false
    micReady.value = false
    micOpening.value = false
    ctx.joinedOnce = false
    /* 增强降噪的 AudioContext 与 worklet 一并释放，重进房时按需重建 */
    ctx.disposeEnhancedMic().catch(() => {})
    Promise.resolve()
      .then(() => current.exitRoom())
      .catch(() => {})
      .then(() => current.destroy())
      .catch(() => {})
  }

  /* 暂时离开：会议继续，允许再回来；target 由「确认离开」弹窗传入（默认回会议列表） */
  async function leaveMeeting(target = '/') {
    leaveOpen.value = false
    const current = meeting.value
    diagLog('meeting_leave_click', { meetingId: (current && current.id) || '', role: currentRole() })
    await ctx.finishRecording()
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
        await ctx.finishRecording()
        await endTask
        await API.rerunAsr(current.id).catch(() => {})
        diagLog('quit_end_sent', { meetingId: current.id })
      } else if (current) {
        await ctx.finishRecording()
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

  watch(leaveOpen, (open) => {
    if (!open || !isHost.value) return
    ctx.endPostStatus.value = null
    ctx.loadEndPostModels()
  })

  async function endMeeting() {
    leaveOpen.value = false
    const current = meeting.value
    diagLog('meeting_end_click', { meetingId: (current && current.id) || '', role: currentRole() })
    /* 结束前把用户在确认弹窗里选择的会后识别模型写回本机偏好 */
    await ctx.applyEndPostChoice()
    await ctx.finishRecording()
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

  Object.assign(ctx, {
    load,
    enterRoom,
    openMic,
    startDesktopShell,
    stopDesktopShell,
    toggleFloat,
    scheduleMemberRefresh,
    refreshMembers,
    upsertRemote,
    beginReconnect,
    finishReconnect,
    giveUpReconnect,
    forceReenter,
    toggleMute,
    toggleDenoise,
    applyDenoiseMode,
    openDevices,
    loadDeviceLists,
    scheduleDeviceRefresh,
    refreshDeviceLists,
    testSpeaker,
    applyMicDevice,
    switchMic,
    switchSpeaker,
    copyLink,
    copyMeetingNo,
    toggleLock,
    applyAgenda,
    setAgenda,
    startAgenda,
    switchAgenda,
    confirmMuteAll,
    reportEvent,
    startHeartbeat,
    stopHeartbeat,
    diagLog,
    currentRole,
    manageMember,
    handleOffline,
    handleOnline,
    handleVisibilityDiag,
    handleFocusDiag,
    handleBlurDiag,
    handlePageHideDiag,
    teardown,
    leaveMeeting,
    handleQuitRequested,
    endMeeting,
    disposeEnhancedMic,
    ensureEnhancedMic
  })

  let timers = []
  onMounted(() => {
    /* 离开会议页前的确认弹窗点「离开会议」后，由这里完成保存录音、断开连接再跳转 */
    registerLeaveHandler((target) => leaveMeeting(target))
    window.addEventListener('voxnote:settings-updated', onSettingsUpdated)
    ctx.bindCaptionModelEvents()
    ctx.refreshCaptionModel()
    load()
    timers = [
      setInterval(() => {
        if (!meeting.value) return
        elapsed.value += 1
        agendaNow.value = Date.now()
        /* 15 秒没有新字幕就认为没有延迟可报，避免提示常挂 */
        if (ctx.lastCaptionAt && Date.now() - ctx.lastCaptionAt > 15000) ctx.captionLag.value = 0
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
    if (ctx.tracks.size) ctx.stopRecording({ silent: true }).catch(() => {})
    ctx.disposeEnhancedMic().catch(() => {})
    ctx.stopCaptionModelEvents()
    teardown()
  })

  return ctx
}
