<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { createMixPlayer } from '../data/mixPlayer'
import { fmtDuration, fmtMeetingNo } from '../utils/meeting'

const route = useRoute()
const router = useRouter()

const meetingId = computed(() => String(route.params.id || ''))
const meeting = ref(null)
const tracks = ref([])
const loading = ref(true)
const error = ref('')

/* 载入进度按分片算：每个分片一个 <audio>，元数据就绪即可开播 */
const loadedCount = ref(0)
const assetCount = ref(0)

const duration = ref(0)
const position = ref(0)
const playing = ref(false)
/* 音频元素挂在隐藏容器里，方便浏览器统一调度与释放 */
const audioHost = ref(null)

let player = createMixPlayer()
let raf = 0
let cancelled = false

const hasAudio = computed(() => tracks.value.some((track) => track.segments.length))

const summaryText = computed(() => {
  if (!hasAudio.value) return ''
  return `${tracks.value.length} 路音轨 · ${fmtDuration(duration.value)} · 按录制偏移对齐`
})

const emptyText = computed(() => {
  const m = meeting.value
  if (!m) return '没有可回放的录音'
  if (m.status === 'expired') return '这场会议的录音已按保留策略清理'
  if (m.status === 'live') return '会议还在进行中，结束后才能生成合流回放'
  if (m.status === 'scheduled') return '会议还没开始，暂无录音'
  if (tracks.value.length && !hasAudio.value) return '录音文件暂时读不出来，可能是上传未完成，请稍后重试'
  return '这场会议没有可回放的录音资产（主持人未开启录音或分片尚未上传）'
})

function resetPlayer() {
  cancelled = false
  window.cancelAnimationFrame(raf)
  playing.value = false
  position.value = 0
  duration.value = 0
  loadedCount.value = 0
  assetCount.value = 0
  tracks.value = []
  player.destroy()
  player = createMixPlayer()
  if (audioHost.value) audioHost.value.innerHTML = ''
}

/* 等元数据：webm 分轨一般很快就能定位，8 秒拿不到就当这一片坏了 */
function waitReady(element) {
  return new Promise((resolve) => {
    const finish = (ok) => {
      element.onloadedmetadata = null
      element.onerror = null
      resolve(ok)
    }
    element.onloadedmetadata = () => finish(true)
    element.onerror = () => finish(false)
    window.setTimeout(() => finish(element.readyState >= 1), 8000)
  })
}

async function load() {
  resetPlayer()
  loading.value = true
  error.value = ''
  const id = meetingId.value
  if (!id) {
    loading.value = false
    error.value = '缺少会议 ID，请从会议详情进入'
    return
  }
  activeMeeting.set(id)
  try {
    const detail = await API.fetchMeetingDetail(id)
    meeting.value = detail.meeting
    /* 识别失败的资产读不出音频，直接跳过；录制中的分片仍可回放已上传部分 */
    const list = (detail.assets || []).filter((item) => item.status !== 'failed')
    assetCount.value = list.length
    if (!list.length) return

    /* 同一个人可能有多段，回放时都按各自偏移落到同一路音轨 */
    const groups = new Map()
    list.forEach((asset) => {
      const key = asset.participantId || asset.id
      if (!groups.has(key)) {
        groups.set(key, { id: key, name: asset.name, avatar: asset.avatar || '', color: asset.color })
      }
    })
    tracks.value = [...groups.values()].map((group) => ({
      ...group,
      muted: false,
      volume: 1,
      failed: 0,
      segments: []
    }))
    const byId = new Map(tracks.value.map((track) => [track.id, track]))

    const clips = []
    for (const asset of list) {
      if (cancelled) return
      const track = byId.get(asset.participantId || asset.id)
      if (!track) continue
      const element = new Audio()
      element.preload = 'metadata'
      element.src = API.assetStreamUrl(id, asset.id)
      if (audioHost.value) audioHost.value.appendChild(element)
      const ready = await waitReady(element)
      loadedCount.value += 1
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
    if (cancelled) return

    duration.value = player.setClips(clips)
    /* 从详情页「试听」带过来的定位参数：定位后直接开始播放，不用再点一次播放键 */
    const startAt = Number(route.query.t)
    if (Number.isFinite(startAt) && startAt > 0) {
      seekTo(startAt)
      window.setTimeout(() => {
        if (!cancelled && !playing.value && hasAudio.value && duration.value) toggle()
      }, 80)
    }
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

function loop() {
  position.value = player.position()
  if (position.value >= duration.value - 0.03) {
    player.pause()
    playing.value = false
    position.value = duration.value
    return
  }
  raf = window.requestAnimationFrame(loop)
}

function toggle() {
  if (!hasAudio.value || !duration.value) return
  if (playing.value) {
    player.pause()
    playing.value = false
    window.cancelAnimationFrame(raf)
    position.value = player.position()
    return
  }
  const from = position.value >= duration.value - 0.05 ? 0 : position.value
  player.play(from)
  playing.value = true
  position.value = from
  raf = window.requestAnimationFrame(loop)
}

function seekTo(seconds) {
  const value = Math.max(0, Math.min(Number(seconds) || 0, duration.value))
  player.seek(value)
  position.value = value
}

function scrub(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  seekTo(((event.clientX - rect.left) / rect.width) * duration.value)
}

function skip(seconds) {
  seekTo(position.value + seconds)
}

function toggleMute(track) {
  track.muted = !track.muted
  player.setTrackVolume(track.id, track.muted ? 0 : track.volume)
}

function changeVolume(track) {
  if (track.muted && track.volume > 0) track.muted = false
  player.setTrackVolume(track.id, track.muted ? 0 : track.volume)
}

function pct(seconds) {
  if (!duration.value) return '0%'
  return `${Math.max(0, Math.min(100, (Number(seconds) / duration.value) * 100))}%`
}

function trackSeconds(track) {
  return track.segments.reduce((sum, seg) => sum + seg.sec, 0)
}

watch(meetingId, load)

onMounted(load)

onUnmounted(() => {
  cancelled = true
  window.cancelAnimationFrame(raf)
  player.destroy()
})
</script>

<template>
  <RouterLink :to="`/meetings/${meetingId}`" class="back-link">
    <Icon name="chevron-left" :size="14" />会议详情
  </RouterLink>

  <PageHeader
    eyebrow="MEETING · 回放"
    title="合流回放"
    :sub="meeting ? `${meeting.title}${meeting.meetingNo ? ' · ' + fmtMeetingNo(meeting.meetingNo) : ''}` : ''"
    :meta="summaryText ? [{ text: summaryText, mono: true }] : []"
  >
    <template #actions>
      <FpButton variant="ghost" @click="router.push(`/meetings/${meetingId}/timeline`)">
        <Icon name="captions" :size="16" />时间轴校对
      </FpButton>
    </template>
  </PageHeader>

  <div ref="audioHost" class="mix-audio-host" aria-hidden="true" />

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在载入音轨 {{ loadedCount }}/{{ assetCount }}…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>回放加载失败</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push(`/meetings/${meetingId}`)">返回详情</FpButton>
    </div>
  </div>

  <template v-else>
    <FpCard v-if="!hasAudio" class="glass-card reveal" :bordered="false" shadow="never">
      <FpEmpty :description="emptyText" :image-size="88" />
    </FpCard>

    <template v-else>
      <FpCard class="glass-card reveal mix-card" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>混音回放</h2>
            <p>{{ summaryText }}</p>
          </div>
          <FpTag v-if="meeting && meeting.status === 'live'" type="danger" size="sm">录制中</FpTag>
        </div>

        <div class="mix-transport">
          <button class="play-btn" type="button" :aria-label="playing ? '暂停' : '播放'" @click="toggle">
            <Icon :name="playing ? 'pause' : 'play'" :size="20" />
          </button>
          <div class="mix-time">
            <strong class="mono">{{ fmtDuration(position) }}</strong>
            <span class="mono">/ {{ fmtDuration(duration) }}</span>
          </div>
          <div class="spacer" />
          <FpButton size="sm" variant="glass" @click="skip(-5)">
            <Icon name="skip-back" :size="13" />5 秒
          </FpButton>
          <FpButton size="sm" variant="glass" @click="skip(5)">
            5 秒<Icon name="skip-forward" :size="13" />
          </FpButton>
        </div>

        <div class="mix-scrub" role="slider" tabindex="0" @click="scrub">
          <span class="mix-fill" :style="{ width: pct(position) }" />
          <span class="mix-knob" :style="{ left: pct(position) }" />
        </div>

        <div class="mix-board">
          <div v-for="track in tracks" :key="track.id" class="mb-row">
            <div class="mb-label">
              <UserAvatar size="sm" :name="track.name" :src="track.avatar" :color="track.color" />
              <span class="mb-name">{{ track.name }}</span>
            </div>
            <div class="mb-line">
              <span
                v-for="seg in track.segments"
                :key="seg.id"
                class="mb-seg"
                :style="{ left: pct(seg.start), width: pct(seg.sec), background: track.color }"
              />
              <span class="mb-head" :style="{ left: pct(position) }" />
            </div>
          </div>
        </div>
      </FpCard>

      <FpCard class="glass-card reveal" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>音轨</h2>
            <p>只影响本机回放，不改动原始录音；静音与音量按人独立</p>
          </div>
          <span class="meeting-count">{{ tracks.length }} 路</span>
        </div>

        <div class="track-list">
          <div v-for="track in tracks" :key="track.id" class="track-row">
            <UserAvatar size="sm" :name="track.name" :src="track.avatar" :color="track.color" />
            <div class="track-meta">
              <strong>{{ track.name }}</strong>
              <span>
                {{ track.segments.length }} 段 · {{ fmtDuration(trackSeconds(track)) }}
                <template v-if="track.failed"> · {{ track.failed }} 段读取失败</template>
              </span>
            </div>
            <input
              class="track-vol"
              type="range"
              min="0"
              max="100"
              step="1"
              :value="Math.round(track.volume * 100)"
              :aria-label="`${track.name} 音量`"
              @input="track.volume = Number($event.target.value) / 100; changeVolume(track)"
            />
            <FpButton size="sm" variant="glass" @click="toggleMute(track)">
              <Icon :name="track.muted ? 'mic-off' : 'headphones'" :size="13" />
              {{ track.muted ? '已静音' : '静音' }}
            </FpButton>
          </div>
        </div>
      </FpCard>
    </template>
  </template>
</template>

<style scoped>
.mix-audio-host { position: absolute; width: 0; height: 0; overflow: hidden; opacity: 0; }

.mix-card { margin-bottom: 16px; }

.mix-transport { display: flex; align-items: center; gap: 14px; margin-top: 4px; }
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
.mix-transport .spacer { flex: 1; }

.mix-scrub {
  position: relative; height: 8px; margin: 18px 0 22px;
  border-radius: 999px; background: var(--surface-3); cursor: pointer;
}
.mix-fill {
  position: absolute; top: 0; bottom: 0; left: 0;
  border-radius: 999px; background: var(--color-accent);
}
.mix-knob {
  position: absolute; top: 50%; width: 13px; height: 13px;
  border-radius: 50%; background: #fff; transform: translate(-50%, -50%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
}

.mix-board { display: flex; flex-direction: column; gap: 8px; }
.mb-row { display: flex; align-items: center; gap: 12px; }
.mb-label { width: 138px; min-width: 0; display: flex; align-items: center; gap: 8px; }
.mb-name {
  font-size: 12.5px; color: var(--color-text-secondary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mb-line {
  position: relative; flex: 1; height: 24px;
  border-radius: 6px; background: rgba(120, 120, 128, 0.12); overflow: hidden;
}
.mb-seg { position: absolute; top: 5px; bottom: 5px; border-radius: 4px; opacity: 0.78; }
.mb-head { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--color-text-primary); }

.track-list { display: flex; flex-direction: column; }
.track-row {
  display: flex; align-items: center; gap: 12px;
  padding: 10px 0; border-bottom: 1px solid var(--color-border);
}
.track-row:last-child { border-bottom: 0; }
.track-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.track-meta strong { font-size: 13px; color: var(--color-text-primary); }
.track-meta span { font-size: 11.5px; color: var(--color-text-tertiary); }
.track-vol { width: 132px; accent-color: var(--color-accent); cursor: pointer; }
</style>
