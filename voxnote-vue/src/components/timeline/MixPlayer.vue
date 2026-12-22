<script setup>
import { computed } from 'vue'
import Icon from '../Icon.vue'
import UserAvatar from '../UserAvatar.vue'
import { fmtDuration } from '../../utils/meeting'

const props = defineProps({
  hasAudio: { type: Boolean, default: false },
  mixSummary: { type: String, default: '' },
  mixEmptyText: { type: String, default: '' },
  mixFormat: { type: String, default: 'mp4' },
  mixFormatItems: { type: Array, default: () => [] },
  exportingMix: { type: Boolean, default: false },
  isHostRole: { type: Boolean, default: false },
  meetingStatus: { type: String, default: '' },
  mixLoading: { type: Boolean, default: false },
  mixLoaded: { type: Number, default: 0 },
  mixTotal: { type: Number, default: 0 },
  mixError: { type: String, default: '' },
  mixTracks: { type: Array, default: () => [] },
  playing: { type: Boolean, default: false },
  playT: { type: Number, default: 0 },
  mixDuration: { type: Number, default: 0 },
  duration: { type: Number, default: 1 }
})

const emit = defineEmits([
  'update:mixFormat',
  'toggle-play',
  'skip',
  'scrub',
  'reload',
  'export',
  'toggle-mute',
  'track-volume'
])

const mixFormatModel = computed({
  get: () => props.mixFormat,
  set: (value) => emit('update:mixFormat', value)
})

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pctMix(seconds) {
  const total = props.mixDuration || props.duration || 1
  return `${Math.max(0, Math.min(100, ((Number(seconds) || 0) / total) * 100))}%`
}

function onScrub(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  emit('scrub', (event.clientX - rect.left) / rect.width)
}

function onTrackVolume(track, event) {
  emit('track-volume', track, Number(event.target.value) / 100)
}

/* 进度条键盘操作：方向键 / PageUp / PageDown / Home / End */
function onScrubKeydown(event) {
  let handled = true
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      emit('skip', -2)
      break
    case 'ArrowRight':
    case 'ArrowUp':
      emit('skip', 2)
      break
    case 'PageUp':
      emit('skip', 10)
      break
    case 'PageDown':
      emit('skip', -10)
      break
    case 'Home':
      emit('scrub', 0)
      break
    case 'End':
      emit('scrub', 1)
      break
    default:
      handled = false
  }
  if (handled) event.preventDefault()
}
</script>

<template>
  <FpCard class="glass-card work-mix reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <div>
        <h2>合流混音</h2>
        <p v-if="hasAudio">{{ mixSummary }}</p>
        <p v-else>把所有参会者音轨按录制偏移对齐，边听边校对字幕</p>
      </div>
      <div class="wm-head-actions">
        <FpSegmented v-model="mixFormatModel" :items="mixFormatItems" size="sm" />
        <FpButton
          v-if="isHostRole"
          size="sm"
          variant="primary"
          :loading="exportingMix"
          :disabled="!hasAudio || exportingMix || meetingStatus === 'expired'"
          title="合并全部参会者音轨并下载 MP4 / MKV（多音轨、严格等长）"
          @click="emit('export')"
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
      <FpButton size="sm" variant="glass" @click="emit('reload')">重试</FpButton>
    </div>
    <div v-else-if="!hasAudio" class="wm-state">
      <Icon name="headphones" :size="16" />
      <span>{{ mixEmptyText }}</span>
    </div>
    <template v-else>
      <div class="mix-transport">
        <button class="play-btn" type="button" :aria-label="playing ? '暂停' : '播放试听'" @click="emit('toggle-play')">
          <Icon :name="playing ? 'pause' : 'play'" :size="20" />
        </button>
        <div class="mix-time">
          <strong class="mono">{{ fmtTime(playT) }}</strong>
          <span class="mono">/ {{ fmtDuration(mixDuration) }}</span>
        </div>
        <div class="spacer" />
        <span class="wm-tip">点击片段或时间尺可定位</span>
        <FpButton size="sm" variant="glass" @click="emit('skip', -5)">
          <Icon name="skip-back" :size="13" />5 秒
        </FpButton>
        <FpButton size="sm" variant="glass" @click="emit('skip', 5)">
          5 秒<Icon name="skip-forward" :size="13" />
        </FpButton>
      </div>

      <div
        class="mix-scrub"
        role="slider"
        tabindex="0"
        aria-label="播放进度"
        aria-orientation="horizontal"
        :aria-valuemin="0"
        :aria-valuemax="Math.round(mixDuration)"
        :aria-valuenow="Math.round(playT)"
        :aria-valuetext="`${fmtTime(playT)} / ${fmtTime(mixDuration)}`"
        @click="onScrub"
        @keydown="onScrubKeydown"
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
              :aria-valuetext="`${Math.round(track.volume * 100)}%`"
              @input="onTrackVolume(track, $event)"
            />
            <button
              type="button"
              class="wm-mute"
              :class="{ on: track.muted }"
              :title="track.muted ? '取消静音' : '静音'"
              :aria-label="`${track.name} ${track.muted ? '取消静音' : '静音'}`"
              @click="emit('toggle-mute', track)"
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
</template>

<style scoped>
.work-mix { margin-bottom: 16px; }
.wm-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.wm-export-hint { font-size: var(--text-xs); color: var(--color-text-tertiary); }
.wm-state {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 10px 0 4px;
  color: var(--color-text-tertiary); font-size: var(--text-sm);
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
.mix-time strong { font-size: var(--text-lg); color: var(--color-text-primary); }
.mix-time span { font-size: var(--text-sm); color: var(--color-text-tertiary); }
.wm-tip { font-size: var(--text-xs); color: var(--color-text-tertiary); }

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
  font-size: var(--text-sm); font-weight: 600; color: var(--color-text-primary);
  max-width: 170px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.wm-meta { font-size: var(--text-2xs); color: var(--color-text-tertiary); white-space: nowrap; }
.wm-vol { width: 116px; accent-color: var(--color-accent); cursor: pointer; }
.wm-mute {
  display: inline-flex; align-items: center; gap: 4px;
  height: 26px; padding: 0 10px; border-radius: var(--r-pill);
  border: 1px solid var(--color-border); background: transparent;
  color: var(--color-text-secondary); font: inherit; font-size: var(--text-xs); cursor: pointer;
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
