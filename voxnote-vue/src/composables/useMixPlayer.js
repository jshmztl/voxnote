import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { fmtDuration } from '../utils/meeting'
import { createMixPlayer } from '../data/mixPlayer'

/* 合流混音台（原「合流回放」并入后期工作台）
 * 每个录音分片对应一个 <audio>，按服务端 offsetMs 对齐到同一条时间轴；
 * 试听、时间轴上的光标、片段点击定位共用同一份播放进度 playT。 */
export function useMixPlayer({ route, meetingId, meeting, durationSec, loading, isHostRole }) {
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

  const playT = ref(0)
  const playing = ref(false)
  const mixDuration = ref(0)
  /* 合流混音的总时长：与会议时长取较大值，保证时间轴和播放进度尺始终对得上 */
  const duration = computed(() => Math.max(durationSec.value, mixDuration.value) || 1)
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

  function seekMix(seconds) {
    const limit = hasAudio.value && mixDuration.value ? mixDuration.value : duration.value
    const value = Math.max(0, Math.min(Number(seconds) || 0, limit || 0))
    if (hasAudio.value && mixDuration.value) player.seek(value)
    playT.value = value
  }

  /* 进度条点击：按比例换算到合流总时长 */
  function scrubMixRatio(ratio) {
    seekMix(ratio * (mixDuration.value || duration.value))
  }

  /* 点击时间尺空白处直接定位，不用先选片段 */
  function seekRulerRatio(ratio) {
    seekMix(ratio * duration.value)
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

  onBeforeUnmount(() => {
    playing.value = false
    mixToken += 1
    window.cancelAnimationFrame(mixRaf)
    player.destroy()
  })

  return {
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
  }
}
