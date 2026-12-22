import { ref } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { loadSettings } from '../data/settings'
import { createObsBridge } from '../data/obsBridge'

/* 主持人按人分轨录音：pid → 一路独立的 MediaRecorder 与上传队列；
 * 共享上下文 ctx 由 useRoomSession 提供，跨模块状态统一挂在 ctx 上 */
export function useRecordingUploader(ctx) {
  const tracks = new Map()
  const trackStats = ref({ live: 0, uploaded: 0, lost: 0, pending: 0 })
  const remoteTimers = new Set()

  /* 每片 8 秒：断网最多丢这一片，不必等会议结束才传 */
  const CHUNK_MS = 8000
  /* 上传失败按 2/5/10/20/30 秒退避重试；退避用尽就暂停这一路，分片留在队列里等网络恢复续传 */
  const CHUNK_RETRY_STEPS = [2000, 5000, 10000, 20000, 30000]
  /* 停止录音后给剩余分片的收尾时间，超过才记为丢失 */
  const FLUSH_MAX_MS = 15000

  let obsBridge = null
  let lastObsConfigKey = ''
  let obsRestartTimer = null

  /* OBS 联动的配置指纹：端口 / 密码 / 开关任一变化都要用新配置重连 */
  function obsConfigKey(cfg) {
    return `${cfg && cfg.obsSync ? '1' : '0'}|${Number(cfg && cfg.obsPort) || 4455}|${(cfg && cfg.obsPassword) || ''}`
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
    const meetingId = ctx.meeting.value && ctx.meeting.value.id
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
      offsetMs: Math.round(ctx.elapsed.value * 1000),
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
    if (ctx.recordingPaused.value) {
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
            userId: ctx.localUserId,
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
    if (!ctx.isHost.value || !ctx.recording.value) return null
    if (!pid || pid === ctx.localUserId || tracks.has(pid)) return null
    if (!ctx.trtc || !ctx.roomReady.value || !ctx.meeting.value) return null
    const track = ctx.trtc.getAudioTrack(pid)
    if (!track) return null
    return startTrack(pid, new MediaStream([track]), { remote: true })
  }

  /* 已经在房间里的远端用户不会补发 REMOTE_AUDIO_AVAILABLE，开录后补挂几次 */
  function scheduleRemoteAttach(pid) {
    if (!ctx.isHost.value || !ctx.recording.value || !pid || pid === ctx.localUserId) return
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
    ctx.recordingPaused.value = true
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
    ctx.recordingPaused.value = false
  }

  async function handleObsState(payload) {
    const action = payload && payload.action
    if (!action) return

    if (action === 'started') {
      ctx.obsRecording.value = true
      /* 只是连上后补查到的“正在录制”，录音已经在跑就不重复开 */
      if (payload.snapshot && tracks.size) return
      ctx.reportEvent('obs_record', {
        detail: payload.path ? `OBS 开始录制：${payload.path}` : 'OBS 开始录制，声笺同步开录'
      })
      if (!tracks.size) await startRecording({ fromObs: true })
      return
    }

    if (action === 'paused') {
      if (!tracks.size) return
      pauseAllTracks()
      ctx.reportEvent('obs_record', { detail: 'OBS 暂停录制，声笺同步暂停' })
      return
    }

    if (action === 'resumed') {
      if (!tracks.size) return
      resumeAllTracks()
      ctx.reportEvent('obs_record', { detail: 'OBS 恢复录制，声笺同步恢复' })
      return
    }

    if (action === 'stopped') {
      ctx.obsRecording.value = false
      ctx.recordingPaused.value = false
      if (!tracks.size) return
      ctx.reportEvent('obs_record', { detail: 'OBS 停止录制，声笺同步收尾' })
      await stopRecording({ silent: true })
      showToast({ message: 'OBS 已停止录制，音轨已完成上传', tone: 'success' })
    }
  }

  function startObsSync() {
    const cfg = loadSettings()
    lastObsConfigKey = obsConfigKey(cfg)
    if (!cfg.obsSync || !ctx.isHost.value || obsBridge) return
    obsBridge = createObsBridge({
      port: Number(cfg.obsPort) || 4455,
      password: cfg.obsPassword || '',
      onState: (payload) => {
        handleObsState(payload).catch(() => {})
      },
      onStatus: (next, detail) => {
        ctx.obsStatus.value = next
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
    ctx.obsStatus.value = 'idle'
    ctx.obsRecording.value = false
    ctx.recordingPaused.value = false
  }

  /* 设置抽屉改动 OBS 配置后按最终配置重建连接（由 useRoomSession 的 onSettingsUpdated 调用） */
  function handleObsSettings(next) {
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

  /* 主持人自己这一路：增强降噪时直接用处理后的音轨（与上行发布同一份声音），
   * 否则单独采集麦克风，固定单声道，后续做 16 kHz 识别不用再降混 */
  async function startOwnTrack() {
    if (ctx.denoiseMode.value === 'enhanced') {
      await ctx.ensureEnhancedMic().catch(() => {})
    }
    if (ctx.enhancedMic) {
      return startTrack(ctx.localUserId, ctx.enhancedMic.stream)
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        /* 显式打开回声消除：录音 / 字幕兜底采集时尽量少把扬声器里别人的声音收进来 */
        echoCancellation: true,
        ...(ctx.micId.value ? { deviceId: { exact: ctx.micId.value } } : {})
      }
    })
    return startTrack(ctx.localUserId, stream)
  }

  async function startRecording({ fromObs = false } = {}) {
    if (!ctx.isHost.value || !ctx.meeting.value) return
    if (tracks.size) return
    if (typeof MediaRecorder === 'undefined') {
      ctx.recording.value = false
      showToast({ message: '当前环境不支持录音', tone: 'warning' })
      return
    }
    try {
      await startOwnTrack()
      ctx.recording.value = true
      ctx.recordingPaused.value = false
      ctx.participants.value.forEach((item) => {
        if (item.id !== ctx.localUserId) scheduleRemoteAttach(item.id)
      })
      await API.setRecording(ctx.meeting.value.id, true).catch(() => {})
      /* 首次进房时 SSE 可能还没连上：本机补一次开始提示音，事件流连上后不会重复播放 */
      if (ctx.lastRecState !== 'recording') {
        ctx.lastRecState = 'recording'
        ctx.playTone('rec-recording')
      }
      showToast({
        message: fromObs ? 'OBS 开始录制，声笺已同步开始录音' : '录音已开始，按参会者分轨边录边传',
        tone: 'success'
      })
    } catch (e) {
      ctx.recording.value = false
      showToast({ message: `录音启动失败：${e.message}`, tone: 'error' })
    }
  }

  async function stopRecording({ silent = false } = {}) {
    const list = Array.from(tracks.keys())
    const stopped = await Promise.all(list.map((pid) => stopTrack(pid).catch(() => null)))
    ctx.recording.value = false
    ctx.recordingPaused.value = false
    if (ctx.meeting.value) await API.setRecording(ctx.meeting.value.id, false).catch(() => {})
    if (silent) return
    /* 与开始提示音同理：SSE 没连上时本机兜底播放停止提示音 */
    if (ctx.lastRecState !== 'stopped') {
      ctx.lastRecState = 'stopped'
      ctx.playTone('rec-stopped')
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
    if (!ctx.isHost.value) {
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
    if (!ctx.isHost.value) {
      showToast({ message: '录音由主持人统一控制', tone: 'info' })
      return
    }
    if (!tracks.size) {
      showToast({ message: '当前没有进行中的录音', tone: 'info' })
      return
    }
    const resuming = ctx.recordingPaused.value
    const nextState = resuming ? 'resumed' : 'paused'
    if (resuming) {
      resumeAllTracks()
      ctx.reportEvent('recording', { detail: '主持人恢复录音' })
      showToast({ message: '录音已恢复，继续按人分轨上传', tone: 'success' })
    } else {
      pauseAllTracks()
      ctx.reportEvent('recording', { detail: '主持人暂停录音，暂停期间不产生新分片' })
      showToast({ message: '录音已暂停，暂停期间不产生新分片', tone: 'warning' })
    }
    /* 本机先播一次提示音，SSE 广播回来时状态相同就不再重复 */
    if (ctx.lastRecState !== nextState) {
      ctx.lastRecState = nextState
      ctx.playTone(`rec-${nextState}`)
    }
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

  Object.assign(ctx, {
    tracks,
    trackStats,
    remoteTimers,
    resumeUploads,
    stopTrack,
    attachRemoteTrack,
    scheduleRemoteAttach,
    startObsSync,
    stopObsSync,
    handleObsSettings,
    startOwnTrack,
    startRecording,
    stopRecording,
    toggleRecording,
    togglePauseRecording,
    finishRecording
  })
}
