import { ref, computed, watch, nextTick } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { activeMeeting, armedMeeting } from '../data/session'
import { loadSettings } from '../data/settings'
import { normalizeBubbleStyle } from '../data/bubbleStyles'

/* Qwen3-ASR 对部分口音/音频会输出繁体（如“開放時間”），统一转简体后再上屏与广播。
 * opencc-js 字典较大，改为进入会议后再动态加载，加载完成前先原样输出 */
let simplifyText = (text) => String(text || '')
let openccPromise = null
function loadOpenCC() {
  if (openccPromise) return openccPromise
  openccPromise = import('opencc-js')
    .then((OpenCC) => {
      try {
        const convert = OpenCC.Converter({ from: 't', to: 'cn' })
        simplifyText = (text) => convert(String(text || ''))
      } catch (e) {
        /* 初始化失败保持原样输出 */
      }
    })
    .catch(() => {
      /* 加载失败保持原样输出 */
    })
  return openccPromise
}
const toSimplified = (text) => simplifyText(text)

/* 实时字幕管线：字幕 SSE 事件流、断线重连 / 游标补拉、字幕气泡数据、主持人端字幕 tap 与 ASR 识别；
 * 共享上下文 ctx 由 useRoomSession 提供 */
export function useCaptionPipeline(ctx) {
  loadOpenCC()
  const tab = ref('subs')
  const tabItems = [
    { label: '实时字幕', value: 'subs' },
    { label: '参会者', value: 'members' }
  ]

  const captionSize = ref(loadSettings().captionSize || 16)
  /* 字幕位置与提示音来自设置页 */
  const captionPos = ref(loadSettings().captionPosition === 'top' ? 'top' : 'bottom')
  /* 字幕气泡皮肤：设置页切换后立即生效，样式本体见 app.css 的 [data-bubble-style] 规则 */
  const captionBubble = ref(normalizeBubbleStyle(loadSettings().captionBubble))

  /* 字幕延迟：字幕携带的会议时间戳与本机进行计时之差，超过 5 秒提示 */
  const captionLag = ref(0)
  const lagVisible = computed(() => ctx.captions.value && captionLag.value > 5)

  const subs = ref([])
  const subListRef = ref(null)
  /* 字幕自动跟随：用户往上翻看历史时暂停跟随并显示「回到最新」提示，避免看起来像卡住不动 */
  const subsFollowPaused = ref(false)
  const subsUnread = ref(0)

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
  const captionEngineState = ref({ state: 'idle', message: '' })
  /* 主持人端字幕音频采集：pid -> { ctx, source, processor, sink, stream, ... } */
  const captionTaps = new Map()
  let captionTapTimer = null
  const captionTapTimers = new Set()
  let captionOwnStream = null

  let eventStream = null
  let captionTimer = null
  /* SSE 活性看门狗：服务端每 15 秒发一次具名 ping；超过 45 秒完全没收到任何事件
   * 就认为长连接已经半开 / 僵死，主动重建并用 HTTP 按游标补齐字幕 */
  const SSE_PING_STALE_MS = 45000
  const SSE_WATCHDOG_MS = 8000
  let sseWatchdogTimer = null
  let lastSseActivityAt = 0
  let subPollBusy = false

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
      if (item.pid && item.pid !== ctx.localUserId) ctx.upsertRemote(item.pid)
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
    ctx.lastCaptionAt = Date.now()
    captionLag.value = Math.round(Math.max(0, ctx.elapsed.value - t) * 10) / 10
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
    if (subPollBusy || !ctx.meeting.value || !ctx.roomReady.value) return
    subPollBusy = true
    try {
      const data = await API.fetchSubtitles(ctx.meeting.value.id, subCursor)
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
      if (!ctx.meeting.value || !ctx.roomReady.value || captionTimer) return
      if (!eventStream) {
        restartEvents('missing')
        return
      }
      const silentMs = Date.now() - lastSseActivityAt
      if (silentMs > SSE_PING_STALE_MS) {
        ctx.diagLog('sse_stale_reconnect', {
          meetingId: ctx.meeting.value.id,
          role: ctx.currentRole(),
          silentMs,
          cursor: subCursor
        })
        restartEvents('stale_watchdog')
      }
    }, SSE_WATCHDOG_MS)
  }

  function restartEvents(reason) {
    if (!ctx.meeting.value || !ctx.roomReady.value) return
    ctx.diagLog('sse_restart', {
      meetingId: ctx.meeting.value.id,
      role: ctx.currentRole(),
      reason,
      cursor: subCursor
    })
    startEvents()
    /* 立即走一次 HTTP 补齐，不必等新长连接把 backlog 推完 */
    pollSubtitles()
  }

  /* 回到前台 / 网络恢复 / 重新聚焦时调用：补拉漏掉的字幕，并检查长连接是否已经僵死 */
  function resumeSubtitleSync(reason) {
    if (!ctx.meeting.value || !ctx.roomReady.value) return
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
    if (!ctx.meeting.value) return
    const meetingId = ctx.meeting.value.id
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
        if (state && state !== ctx.lastRecState) {
          ctx.lastRecState = state
          ctx.playTone(`rec-${state}`)
        }
        if (ctx.isHost.value || !ctx.meeting.value) return
        ctx.remoteRecordingPaused.value = state === 'paused'
        ctx.meeting.value = { ...ctx.meeting.value, recording: Boolean(payload.recording) }
      },
      onAgenda(payload) {
        markSseActivity()
        ctx.applyAgenda(payload)
      },
      onMember(payload) {
        markSseActivity()
        if (!payload) return
        /* 全员静音：除主持人外全部静音；被静音端提示后可自行解除 */
        if (payload.action === 'mute-all') {
          if (!ctx.isHost.value) {
            if (ctx.trtc) ctx.trtc.updateLocalAudio({ mute: true }).catch(() => {})
            ctx.selfMuted.value = true
            showToast({ message: '主持人已将你静音，可自行解除', tone: 'warning' })
          }
          ctx.participants.value = ctx.participants.value.map((item) => {
            if (item.id === ctx.localUserId) return ctx.isHost.value ? item : { ...item, muted: true }
            if (item.role === '主持人') return item
            return { ...item, muted: true }
          })
          return
        }
        const mine = payload.userId === ctx.localUserId
        if (mine) {
          if (payload.action === 'mute') {
            /* v5 没有 muteLocalAudio，静音统一走 updateLocalAudio({ mute }) */
            if (ctx.trtc) ctx.trtc.updateLocalAudio({ mute: true }).catch(() => {})
            ctx.selfMuted.value = true
            ctx.participants.value = ctx.participants.value.map((item) =>
              item.id === ctx.localUserId ? { ...item, muted: true } : item
            )
            showToast({ message: '主持人已将你静音', tone: 'warning' })
          } else if (payload.action === 'kick') {
            showToast({ message: '你已被主持人移出会议', tone: 'warning' })
            ctx.leaveMeeting()
          }
          return
        }
        if (payload.action === 'mute') {
          ctx.participants.value = ctx.participants.value.map((item) =>
            item.id === payload.userId ? { ...item, muted: true } : item
          )
        } else if (payload.action === 'kick') {
          ctx.participants.value = ctx.participants.value.filter((item) => item.id !== payload.userId)
          if (ctx.tracks.has(payload.userId)) ctx.stopTrack(payload.userId).catch(() => {})
        }
      },
      onMeeting(payload) {
        markSseActivity()
        if (!payload) return
        /* 主持人短暂离线：先提示网络重连中，恢复后再提示继续；超时才结束会议 */
        if (typeof payload.hostOffline === 'boolean') {
          const was = ctx.hostReconnecting.value
          ctx.hostReconnecting.value = payload.hostOffline
          if (was !== payload.hostOffline) {
            ctx.diagLog('host_offline_state', {
              meetingId: meetingId,
              role: ctx.currentRole(),
              offline: payload.hostOffline
            })
          }
          if (!ctx.isHost.value) {
            if (payload.hostOffline && !was) {
              showToast({ message: '主持人网络不稳定，正在等待重连…', tone: 'warning' })
            } else if (!payload.hostOffline && was) {
              showToast({ message: '主持人已重新连接，会议继续', tone: 'success' })
            }
          }
        }
        /* 锁定状态由服务端广播，主持人 / 参会者保持同步 */
        if (typeof payload.locked === 'boolean' && ctx.meeting.value) {
          ctx.meeting.value = { ...ctx.meeting.value, locked: payload.locked }
        }
        /* 实时字幕开关：成员加入 / 重连后同步主持人的字幕状态 */
        if (typeof payload.captions === 'boolean') applyHostCaptionsState(payload.captions)
        /* 主持人正常结束会议：成员端收到 ready 后收尾离场，主持人自己走 endMeeting 流程 */
        if (payload.status === 'ready') {
          if (ctx.isHost.value) return
          const endedId = ctx.meeting.value && ctx.meeting.value.id
          ctx.diagLog('meeting_ended_ready', { meetingId: endedId || meetingId })
          ctx.teardown()
          armedMeeting.clear()
          showToast({ message: '主持人已结束会议，可以查看会议记录', tone: 'info' })
          if (endedId) {
            activeMeeting.set(endedId)
            ctx.router.push(`/meetings/${endedId}`)
          } else {
            ctx.router.push('/')
          }
          return
        }
        if (payload.status !== 'ended_unexpected') return
        const id = ctx.meeting.value && ctx.meeting.value.id
        ctx.diagLog('meeting_ended_unexpected', {
          meetingId: id || meetingId,
          reason: payload.reason || '',
          offlineSec: Number(payload.offlineSec) || 0,
          role: ctx.currentRole()
        })
        ctx.finishRecording().catch(() => {})
        ctx.teardown()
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
          ctx.router.push(`/meetings/${id}`)
        } else {
          ctx.router.push('/')
        }
      },
      onOpen() {
        markSseActivity()
        const reconnected = opened
        opened = true
        ctx.diagLog('sse_open', { meetingId, role: ctx.currentRole(), reconnected, cursor: subCursor })
        stopPollingFallback()
        /* EventSource 自动重连会复用建连时的旧 after 游标，这里用 HTTP 按当前游标补拉，
         * 保证断线期间 / 半开期间漏掉的定稿字幕不会丢 */
        if (reconnected) pollSubtitles()
      },
      onError(source) {
        const readyState = source && source.readyState
        ctx.diagLog('sse_error', {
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
      ctx.diagLog('sse_closed', { meetingId: (ctx.meeting.value && ctx.meeting.value.id) || '' })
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

  /* 首次加载：按服务端游标与历史字幕初始化本地字幕状态 */
  function applyInitialSubtitles(feed) {
    subCursor = feed.cursor || 0
    highestCaptionSeq = 0
    ;(feed.items || []).forEach((item) => {
      const seq = Number(item && item.seq)
      if (Number.isFinite(seq) && seq > highestCaptionSeq) highestCaptionSeq = seq
      rememberCaption(item)
    })
    applySubtitles(feed.items || [], true)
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
      if (item.pid && item.pid !== ctx.localUserId) ctx.upsertRemote(item.pid)
      subs.value = subs.value.map((sub) =>
        sub.id === existing.id ? { ...sub, pid: item.pid, t: item.t, text: item.text, draft: true } : sub
      )
      scrollSubs()
      return
    }
    if (settledDraftIds.size > 800) settledDraftIds.clear()
    if (item.pid && item.pid !== ctx.localUserId) ctx.upsertRemote(item.pid)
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
    if (ctx.isHost.value) return
    on = Boolean(on)
    if (on === ctx.captions.value) return
    ctx.captions.value = on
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
    const meetingId = ctx.meeting.value && ctx.meeting.value.id
    if (!meetingId || !ctx.isHost.value) return
    API.setCaptions(meetingId, Boolean(ctx.captions.value)).catch(() => {})
  }

  /* 主持人端：主进程识别引擎的事件（草稿/定稿/撤稿/状态） */
  function handleCaptionEngineEvent(evt) {
    if (!evt || !evt.type) return
    if (evt.type === 'status') {
      captionEngineState.value = { state: evt.state, message: evt.message || '' }
      if (evt.state === 'error') {
        showToast({ message: evt.message || '识别引擎异常', tone: 'error' })
        ctx.captions.value = false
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
    const meetingId = ctx.meeting.value && ctx.meeting.value.id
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
      window.voxnote.captions.feed(pid, Math.round(ctx.elapsed.value * 10) / 10, pcm)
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

  function createCaptionTap(pid, stream, { own = false, dedicated = false } = {}) {
    if (captionTaps.has(pid)) return
    const Ctor = window.AudioContext || window.webkitAudioContext
    if (!Ctor || !stream) return
    const sourceTrack = stream.getAudioTracks()[0] || null
    if (!sourceTrack) return
    let ctxAudio
    try {
      ctxAudio = new Ctor()
    } catch (e) {
      return
    }
    const source = ctxAudio.createMediaStreamSource(stream)
    const processor = ctxAudio.createScriptProcessor(4096, 1, 1)
    const sink = ctxAudio.createGain()
    sink.gain.value = 0
    const tap = {
      pid,
      ctx: ctxAudio,
      source,
      processor,
      sink,
      stream,
      sourceTrack,
      own,
      /* dedicated = 只为字幕单独打开、可以由我们停掉的麦克风流（TRTC / 录音的音轨不能停） */
      dedicated,
      epoch: ctx.localAudioEpoch,
      ratio: ctxAudio.sampleRate / CAPTION_TARGET_RATE,
      pending: new Float32Array(CAPTION_CHUNK_SAMPLES),
      pendingLen: 0,
      frac: 0
    }
    processor.onaudioprocess = (event) => {
      if (ctxAudio.state !== 'running') return
      appendTapSamples(tap, event.inputBuffer.getChannelData(0))
    }
    source.connect(processor)
    processor.connect(sink)
    sink.connect(ctxAudio.destination)
    if (ctxAudio.state === 'suspended') ctxAudio.resume().catch(() => {})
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
    if (!ctx.isHost.value || !ctx.captions.value) return
    if (!pid || pid === ctx.localUserId) return
    if (!ctx.trtc || !ctx.roomReady.value) return
    const track = ctx.trtc.getAudioTrack(pid)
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
    if (!ctx.isHost.value || !ctx.captions.value || !ctx.localUserId) return
    const existing = captionTaps.get(ctx.localUserId)
    if (existing) {
      const alive = existing.sourceTrack && existing.sourceTrack.readyState === 'live'
      /* processed 音轨每次取都是新 clone，用 epoch 判断本地音频是否重启过：没重启且原音轨还活着就不动 */
      if (alive && existing.epoch === ctx.localAudioEpoch) return
      disposeCaptionTap(ctx.localUserId)
    }
    let chosen = null
    if (ctx.trtc && ctx.roomReady.value) {
      try {
        const processed = ctx.trtc.getAudioTrack({ processed: true })
        if (processed && processed.readyState === 'live') chosen = { track: processed, dedicated: false }
      } catch (e) {
        /* 取不到就走后面的兜底 */
      }
    }
    if (!chosen) {
      const own = ctx.tracks.get(ctx.localUserId)
      const ownTrack = own && own.stream ? own.stream.getAudioTracks()[0] : null
      if (ownTrack && ownTrack.readyState === 'live') chosen = { track: ownTrack, dedicated: false }
    }
    const enhancedMic = ctx.enhancedMic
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
              ...(ctx.micId.value ? { deviceId: { exact: ctx.micId.value } } : {})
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
    createCaptionTap(ctx.localUserId, new MediaStream([chosen.track]), { own: true, dedicated: chosen.dedicated })
  }

  function startCaptionTaps() {
    stopCaptionTapTimer()
    if (!ctx.isHost.value) return
    attachOwnCaptionTap()
    ctx.participants.value.forEach((item) => {
      if (item.id !== ctx.localUserId) attachCaptionTap(item.id)
    })
    /* 已经在房间里的远端用户不会补发 REMOTE_AUDIO_AVAILABLE，补挂几次；之后定时补齐新入会的人 */
    ;[1200, 3000, 6000].forEach((delay) => {
      const timer = setTimeout(() => {
        captionTapTimers.delete(timer)
        attachOwnCaptionTap()
        ctx.participants.value.forEach((item) => {
          if (item.id !== ctx.localUserId) attachCaptionTap(item.id)
        })
      }, delay)
      captionTapTimers.add(timer)
    })
    captionTapTimer = setInterval(() => {
      /* 自己的音轨可能因切降噪 / 换设备重启过，这里一起核对、换新 */
      attachOwnCaptionTap()
      ctx.participants.value.forEach((item) => {
        if (item.id !== ctx.localUserId) attachCaptionTap(item.id)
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
    if (!ctx.isHost.value) return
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
      ctx.captions.value = false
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
    ctx.captions.value = next
    if (next) jumpToLatest()
    if (!window.voxnote || !window.voxnote.captions) return
    if (!ctx.isHost.value) return
    if (next) {
      const status = await window.voxnote.captions.modelStatus().catch(() => null)
      if (status) ctx.captionModel.value = status
      if (!status || !ctx.captionTarget.value.installed) {
        /* 首次开启/模型已被删除：先引导选择并下载模型，完成后自动开启字幕 */
        ctx.captions.value = false
        ctx.openCaptionModelDialog()
        publishCaptionsState()
        return
      }
      await startCaptionFeed()
    } else {
      await stopCaptionFeed()
      publishCaptionsState()
    }
  }

  Object.assign(ctx, {
    tab,
    tabItems,
    captionSize,
    captionPos,
    captionBubble,
    captionLag,
    lagVisible,
    captionEngineState,
    subs,
    subListRef,
    subsFollowPaused,
    subsUnread,
    onSubsScroll,
    jumpToLatest,
    applySubtitles,
    applyInitialSubtitles,
    pollSubtitles,
    restartEvents,
    resumeSubtitleSync,
    startEvents,
    stopEvents,
    stopPollingFallback,
    applyCaptionDraft,
    applyCaptionDiscard,
    applyHostCaptionsState,
    publishCaptionsState,
    handleCaptionEngineEvent,
    postCaptionEvent,
    disposeCaptionTap,
    attachCaptionTap,
    attachOwnCaptionTap,
    stopCaptionTaps,
    startCaptionTaps,
    startCaptionFeed,
    stopCaptionFeed,
    setCaptions
  })
}
