<script setup>
import Icon from '../Icon.vue'

const props = defineProps({
  speakerChips: { type: Array, default: () => [] },
  speaker: { type: String, default: 'all' },
  query: { type: String, default: '' },
  lowOnly: { type: Boolean, default: false },
  multi: { type: Boolean, default: false },
  canUndo: { type: Boolean, default: false },
  canRedo: { type: Boolean, default: false },
  batchBusy: { type: Boolean, default: false },
  playing: { type: Boolean, default: false },
  playT: { type: Number, default: 0 },
  zoom: { type: Number, default: 1 },
  canZoomIn: { type: Boolean, default: false },
  canZoomOut: { type: Boolean, default: false }
})

const emit = defineEmits([
  'update:speaker',
  'update:query',
  'update:lowOnly',
  'toggle-multi',
  'undo',
  'redo',
  'open-glossary',
  'open-help',
  'toggle-play',
  'zoom-in',
  'zoom-out',
  'zoom-fit'
])

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}
</script>

<template>
  <div class="tl-toolbar reveal">
    <div class="tl-toolbar-main">
      <div class="chips" role="group" aria-label="按发言人筛选">
        <button
          v-for="chip in speakerChips"
          :key="chip.id"
          type="button"
          class="chip"
          :class="{ active: speaker === chip.id }"
          @click="emit('update:speaker', chip.id)"
        >
          <span class="swatch" :style="{ background: chip.color }" />{{ chip.name }}
        </button>
      </div>
      <div class="search-wrap">
        <span class="ico-slot"><Icon name="search" :size="15" /></span>
        <FpInput
          :model-value="query"
          class="search-input"
          placeholder="搜索字幕内容"
          size="sm"
          @update:model-value="emit('update:query', $event)"
        />
      </div>
      <div class="tl-zoom" role="group" aria-label="时间轴缩放">
        <button
          type="button"
          class="tl-zoom-btn"
          title="缩小时间轴（Ctrl -）"
          :disabled="!canZoomOut"
          @click="emit('zoom-out')"
        >
          <Icon name="minus" :size="14" />
        </button>
        <button type="button" class="tl-zoom-value" title="恢复默认缩放（Ctrl 0）" @click="emit('zoom-fit')">
          {{ Math.round(zoom * 100) }}%
        </button>
        <button
          type="button"
          class="tl-zoom-btn"
          title="放大时间轴（Ctrl +）"
          :disabled="!canZoomIn"
          @click="emit('zoom-in')"
        >
          <Icon name="plus" :size="14" />
        </button>
      </div>
      <div class="inline-switch">
        只看低置信度
        <FpSwitch :model-value="lowOnly" size="sm" @update:model-value="emit('update:lowOnly', $event)" />
      </div>
      <span class="spacer" />
      <div class="toolbar-play">
        <FpButton size="sm" variant="glass" title="试听合流音频（空格）" @click="emit('toggle-play')">
          <Icon :name="playing ? 'pause' : 'play'" :size="14" />{{ playing ? '暂停' : '试听' }}
        </FpButton>
        <span class="mono play-clock">{{ fmtTime(playT) }}</span>
      </div>
    </div>
    <div class="tl-toolbar-tools" role="group" aria-label="校对辅助操作">
      <span class="toolbar-label">校对工具</span>
      <span class="toolbar-divider" />
      <FpButton size="sm" variant="glass" @click="emit('toggle-multi')">
        <Icon name="check-square" :size="14" />{{ multi ? '退出多选' : '多选' }}
      </FpButton>
      <FpButton size="sm" variant="ghost" :disabled="!canUndo || batchBusy" @click="emit('undo')">
        <Icon name="rotate-ccw" :size="14" />撤销
      </FpButton>
      <FpButton size="sm" variant="ghost" :disabled="!canRedo || batchBusy" @click="emit('redo')">
        <Icon name="rotate-cw" :size="14" />重做
      </FpButton>
      <span class="toolbar-divider" />
      <FpButton size="sm" variant="glass" @click="emit('open-glossary')">词表</FpButton>
      <FpButton size="sm" variant="ghost" title="快捷键说明" @click="emit('open-help')">?</FpButton>
    </div>
  </div>
</template>
