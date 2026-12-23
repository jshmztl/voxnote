<script setup>
import { ref, watch, nextTick } from 'vue'
import UserAvatar from '../UserAvatar.vue'

const props = defineProps({
  participants: { type: Array, default: () => [] },
  visibleSegments: { type: Array, default: () => [] },
  speaker: { type: String, default: 'all' },
  selectedId: { type: String, default: '' },
  checked: { type: Array, default: () => [] },
  multi: { type: Boolean, default: false },
  ticks: { type: Array, default: () => [] },
  duration: { type: Number, default: 1 },
  canvasWidth: { type: Number, required: true },
  scale: { type: Number, required: true },
  playT: { type: Number, default: 0 }
})

const emit = defineEmits(['select', 'toggle-check', 'seek-ruler', 'zoom-wheel'])

/* 时间轴缩放：Ctrl / Cmd + 滚轮以光标所在位置为锚点，
 * 记下缩放前的相对位置，宽度变化后把同一位置滚回视口，画面不会跳走 */
const scrollEl = ref(null)
let anchorRatio = null

function onWheel(e) {
  if (!(e.ctrlKey || e.metaKey)) return
  const el = scrollEl.value
  if (!el) return
  e.preventDefault()
  const rect = el.getBoundingClientRect()
  anchorRatio = (el.scrollLeft + (e.clientX - rect.left)) / Math.max(1, el.scrollWidth)
  emit('zoom-wheel', e.deltaY > 0 ? -1 : 1)
}

watch(
  () => props.canvasWidth,
  async () => {
    if (anchorRatio === null) return
    await nextTick()
    const el = scrollEl.value
    if (!el) return
    const max = Math.max(0, el.scrollWidth - el.clientWidth)
    el.scrollLeft = Math.max(0, Math.min(max, anchorRatio * el.scrollWidth - el.clientWidth / 2))
  }
)

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function isLow(seg) {
  return typeof seg.conf === 'number' && seg.conf < 0.85
}

function pById(id) {
  return (
    props.participants.find((item) => item.id === id) ||
    props.participants[0] || { id: '', name: '未知', role: '', c: '#8E8E93', avatar: '' }
  )
}

function segsOf(pid) {
  return props.visibleSegments.filter((seg) => seg.pid === pid)
}

function segStyle(seg) {
  return {
    '--c': pById(seg.pid).c,
    left: `${seg.start * props.scale}px`,
    width: `${Math.max(22, (seg.end - seg.start) * props.scale)}px`
  }
}

function onRulerClick(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  emit('seek-ruler', (event.clientX - rect.left) / rect.width)
}

function onSegClick(seg) {
  if (props.multi) emit('toggle-check', seg.id)
  else emit('select', seg.id)
}

/* 时间尺键盘定位：方向键微调 2 秒，PageUp / PageDown 10 秒，Home / End 跳到首尾 */
function onRulerKeydown(event) {
  const total = props.duration || 1
  let target = null
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      target = props.playT - 2
      break
    case 'ArrowRight':
    case 'ArrowUp':
      target = props.playT + 2
      break
    case 'PageUp':
      target = props.playT + 10
      break
    case 'PageDown':
      target = props.playT - 10
      break
    case 'Home':
      target = 0
      break
    case 'End':
      target = total
      break
    default:
      return
  }
  event.preventDefault()
  emit('seek-ruler', Math.max(0, Math.min(1, target / total)))
}

/* 片段键盘导航：Home / End 首尾片段，PageUp / PageDown 上一段 / 下一段 */
function onSegKeydown(seg, event) {
  const list = props.visibleSegments
  const index = list.findIndex((item) => item.id === seg.id)
  if (index < 0) return
  let next = null
  switch (event.key) {
    case 'Home':
      next = list[0]
      break
    case 'End':
      next = list[list.length - 1]
      break
    case 'PageUp':
      next = list[index - 1] || null
      break
    case 'PageDown':
      next = list[index + 1] || null
      break
    default:
      return
  }
  event.preventDefault()
  if (!next) return
  if (props.multi) emit('toggle-check', next.id)
  else emit('select', next.id)
}

function segAriaLabel(seg) {
  const text = seg.final || seg.post || ''
  const name = pById(seg.pid).name
  const parts = [
    `${name}，${fmtTime(seg.start)} 至 ${fmtTime(seg.end)}`,
    text,
    isLow(seg) ? '低置信度' : '',
    seg.locked ? '已锁定' : ''
  ].filter(Boolean)
  return parts.join('，')
}
</script>

<template>
  <section class="tl reveal" aria-label="会议时间轴">
    <div class="tl-labels">
      <div class="tl-corner">参会者 / 时间</div>
      <div
        v-for="p in participants"
        :key="p.id"
        class="lane-label"
        :class="{ dim: speaker !== 'all' && speaker !== p.id }"
      >
        <UserAvatar :name="p.name" :src="p.avatar" :color="p.c" />
        <div class="lane-name">
          <strong>{{ p.name }}</strong>
          <span>{{ p.role }}</span>
        </div>
      </div>
    </div>

    <div class="tl-scroll" ref="scrollEl" @wheel="onWheel">
      <div class="tl-canvas" :style="{ width: `${canvasWidth}px` }">
        <div
          class="ruler"
          title="点击时间尺定位试听"
          role="slider"
          tabindex="0"
          aria-label="时间尺定位"
          aria-orientation="horizontal"
          :aria-valuemin="0"
          :aria-valuemax="Math.round(duration)"
          :aria-valuenow="Math.round(playT)"
          :aria-valuetext="`${fmtTime(playT)} / ${fmtTime(duration)}`"
          @click="onRulerClick"
          @keydown="onRulerKeydown"
        >
          <div
            v-for="tick in ticks"
            :key="tick.t"
            class="tick"
            :style="{ left: `${tick.left}px` }"
          >
            <span v-if="tick.t < duration">{{ fmtTime(tick.t) }}</span>
          </div>
        </div>

        <div
          v-for="p in participants"
          :key="p.id"
          class="lane"
          :class="{ dim: speaker !== 'all' && speaker !== p.id }"
        >
          <button
            v-for="seg in segsOf(p.id)"
            :key="seg.id"
            type="button"
            class="seg"
            :class="{
              low: isLow(seg),
              done: !!seg.final,
              sel: seg.id === selectedId,
              chk: checked.includes(seg.id)
            }"
            :style="segStyle(seg)"
            :title="`${fmtTime(seg.start)} · ${seg.post}`"
            :aria-label="segAriaLabel(seg)"
            :aria-pressed="multi ? checked.includes(seg.id) : seg.id === selectedId"
            @click="onSegClick(seg)"
            @keydown="onSegKeydown(seg, $event)"
          >
            {{ seg.post }}
          </button>
        </div>

        <div class="playhead" :style="{ left: `${playT * scale}px` }" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.ruler { cursor: pointer; }
.ruler:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; border-radius: 4px; }
</style>
