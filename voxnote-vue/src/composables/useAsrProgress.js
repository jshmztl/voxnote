import { computed } from 'vue'
import { asrStageLabel, effectivePostModel, formatEta } from '../utils/asr'
import { openMeetingEventStream } from '../data/asrSse'

/* 会后识别进度：SSE 推送；环境不支持 EventSource 时退回 1.5 秒静默轮询 */
export function useAsrProgress({ meeting, detail, job, postModel, isHostRole, load }) {
  let asrStream = null
  let sseFallback = false
  let asrFallbackTimer = null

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

  async function refreshPostModel() {
    /* 只有主持人这台设备会执行会后识别；参会者端不检查本机模型，也不提示去导入 */
    if (!isHostRole.value || !window.voxnote || !window.voxnote.asr || !window.voxnote.asr.modelStatus) {
      postModel.value = undefined
      return
    }
    const status = await window.voxnote.asr.modelStatus().catch(() => null)
    postModel.value = effectivePostModel(status)
  }

  const processingPercent = computed(() => {
    const raw = meeting.value && meeting.value.progress !== undefined && meeting.value.progress !== null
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

  return {
    applyTrackProgress,
    closeAsrStream,
    syncAsrStream,
    refreshPostModel,
    processingPercent,
    processingStageText,
    processingEtaText,
    processingTrackText
  }
}
