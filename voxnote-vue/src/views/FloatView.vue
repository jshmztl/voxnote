<script setup>
/* 会中悬浮窗（独立轻量窗口，透明圆角卡片，固定 240×74）：
 * 与主窗口互斥（主窗口最小化/隐藏时自动呼出，主窗口回来后自动收起），所以不设关闭按钮；
 * 只保留 麦克风静音 / 录音状态 / 置顶 / 返回主窗口 图标，下方只展示优先级最高的第一位发言人 + 美化后的音量条；
 * 有人发言时卡片边框出现流动渐变高亮 + 随音量呼吸的辉光（类似腾讯会议的发言高亮）。 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import Icon from '../components/Icon.vue'
import { fmtDuration } from '../utils/meeting'

const DEFAULT_STATE = {
  title: '会议进行中',
  elapsed: 0,
  muted: false,
  recording: false,
  recordingPaused: false,
  isHost: false,
  agenda: '',
  speakers: [],
  pinned: true
}

const state = ref({ ...DEFAULT_STATE })
let unsubscribe = null

onMounted(async () => {
  if (!window.voxnote || !window.voxnote.float) return
  try {
    const initial = await window.voxnote.float.getState()
    if (initial) state.value = { ...state.value, ...initial }
  } catch (e) {
    /* 首次状态拿不到时用默认值，等主窗口下一次推送 */
  }
  unsubscribe = window.voxnote.float.onState((payload) => {
    if (payload) state.value = { ...state.value, ...payload }
  })
})

onBeforeUnmount(() => {
  if (unsubscribe) unsubscribe()
})

function send(action) {
  if (window.voxnote && window.voxnote.float) {
    window.voxnote.float.action(action).catch(() => {})
  }
}

/* 多人同时发言只展示优先级最高的第一位（主进程按 音量降序 → 主持人优先 排好序） */
const speaker = computed(() => {
  const list = Array.isArray(state.value.speakers) ? state.value.speakers : []
  return list.length ? list[0] : null
})

/* 与会议页发言人卡片同一套音量条算法：7 根柱子，音量 0~100；未点亮 26%，点亮 32 + min(58, 音量)% */
function barOn(volume, bar) {
  return bar <= Math.round(((Number(volume) || 0) / 100) * 7)
}
function barHeight(volume, bar) {
  if (!barOn(volume, bar)) return 26
  return 32 + Math.min(58, Number(volume) || 0)
}

const volumeLevel = computed(() => {
  if (!speaker.value) return 0
  return Math.max(0, Math.min(100, Number(speaker.value.volume) || 0)) / 100
})

const recTitle = computed(() => {
  if (!state.value.recording) return '未开启录音'
  return state.value.recordingPaused ? '录音已暂停' : '录音中'
})
</script>

<template>
  <div
    class="float-card"
    :class="{ speaking: Boolean(speaker) }"
    :style="{ '--vol': volumeLevel }"
  >
    <div class="float-head">
      <div class="float-left">
        <span class="float-live" title="会议进行中" />
        <span class="float-time mono"><Icon name="clock" :size="10" />{{ fmtDuration(state.elapsed) }}</span>
        <button
          type="button"
          class="float-icon-btn"
          :class="{ danger: state.muted }"
          :title="state.muted ? '取消静音' : '静音'"
          :aria-label="state.muted ? '取消静音' : '静音'"
          @click="send('mute')"
        >
          <Icon :name="state.muted ? 'mic-off' : 'mic'" :size="13" />
        </button>
        <span
          class="float-rec"
          :class="{ rec: state.recording && !state.recordingPaused, paused: state.recording && state.recordingPaused }"
          :title="recTitle"
        >
          <Icon v-if="state.recording && state.recordingPaused" name="pause" :size="9" />
          <span v-else class="float-rec-dot" />
        </span>
      </div>
      <div class="float-right">
        <button
          type="button"
          class="float-icon-btn pin"
          :class="{ active: state.pinned }"
          :title="state.pinned ? '取消置顶' : '置顶悬浮窗'"
          :aria-label="state.pinned ? '取消置顶' : '置顶悬浮窗'"
          @click="send('pin')"
        >
          <Icon :name="state.pinned ? 'pin' : 'pin-off'" :size="12" />
        </button>
        <button type="button" class="float-icon-btn back" title="返回主窗口" aria-label="返回主窗口" @click="send('back')">
          <Icon name="app-window" :size="13" />
        </button>
      </div>
    </div>

    <div class="float-speakers">
      <div v-if="speaker" class="float-speaker">
        <UserAvatar
          class="float-avatar"
          :name="speaker.name"
          :src="speaker.avatar"
          :color="speaker.c || '#0A84FF'"
        />
        <span class="float-name">{{ speaker.name }}</span>
        <span class="float-bars" :title="`音量 ${speaker.volume}%`">
          <i
            v-for="bar in 7"
            :key="bar"
            :class="{ on: barOn(speaker.volume, bar) }"
            :style="{ height: `${barHeight(speaker.volume, bar)}%` }"
          />
        </span>
      </div>
      <div v-else class="float-speaker idle">
        <span class="float-idle-ico"><Icon name="audio-lines" :size="13" /></span>
        <span class="float-bars idle">
          <i v-for="bar in 7" :key="bar" />
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
@property --glow-angle {
  syntax: '<angle>';
  initial-value: 0deg;
  inherits: false;
}

.float-card {
  /* 必须相对视口定位：float 路由下 #app 没有内容撑高，absolute 会算成 0 高导致整个悬浮窗透明看不见 */
  position: fixed;
  inset: 4px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px 10px;
  border-radius: 14px;
  background: linear-gradient(160deg, rgba(26, 31, 43, 0.97) 0%, rgba(15, 18, 25, 0.97) 100%);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: #f5f7fb;
  font-family: var(--font-sans, "PingFang SC", "Microsoft YaHei", sans-serif);
  -webkit-app-region: drag;
  user-select: none;
  overflow: hidden;
  isolation: isolate;
  transition: border-color 0.28s ease, box-shadow 0.32s ease;
}

/* 发言高亮：沿卡片边缘流动的渐变描边（蓝绿流光），仅有人发言时显示 */
.float-card::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1.4px;
  background: conic-gradient(from var(--glow-angle, 0deg), #34c759, #0a84ff, #5ac8fa, #64d2ff, #34c759);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  /* 给流光描边加一层柔和光晕，边缘不显得生硬 */
  filter: drop-shadow(0 0 2.5px rgba(10, 132, 255, 0.7));
  opacity: 0;
  transition: opacity 0.28s ease;
  pointer-events: none;
  z-index: 3;
  animation: float-glow-spin 3.2s linear infinite;
}
.float-card.speaking {
  border-color: transparent;
  /* 辉光强度跟随当前发言音量（--vol 0~1） */
  box-shadow:
    0 0 calc(9px + 12px * var(--vol, 0)) rgba(10, 132, 255, calc(0.34 + 0.34 * var(--vol, 0))),
    inset 0 0 calc(10px + 10px * var(--vol, 0)) rgba(90, 200, 250, calc(0.16 + 0.22 * var(--vol, 0))),
    0 8px 20px rgba(0, 0, 0, 0.36);
}
.float-card.speaking::before {
  opacity: 1;
}
@keyframes float-glow-spin {
  to { --glow-angle: 360deg; }
}

.float-head,
.float-speakers {
  position: relative;
  z-index: 1;
}

.float-head {
  height: 24px;
  flex: 0 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.float-left,
.float-right {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}
.float-live {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #34c759;
  box-shadow: 0 0 0 2px rgba(52, 199, 89, 0.18);
  flex: 0 0 auto;
  margin: 0 2px;
}
.float-time {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: var(--text-xs);
  color: #a9b3c6;
  font-variant-numeric: tabular-nums;
  margin-right: 2px;
  white-space: nowrap;
}
.float-icon-btn {
  -webkit-app-region: no-drag;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #a9b3c6;
  cursor: pointer;
  flex: 0 0 auto;
  transition: background-color 140ms ease, color 140ms ease;
}
.float-icon-btn:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
.float-icon-btn:active { background: rgba(255, 255, 255, 0.18); }
.float-icon-btn.danger { color: #ff8a80; background: rgba(255, 69, 58, 0.16); }
.float-icon-btn.danger:hover { color: #fff; background: rgba(255, 69, 58, 0.32); }
.float-icon-btn.pin.active { color: #5ab0ff; background: rgba(10, 132, 255, 0.2); }
.float-icon-btn.pin.active:hover { background: rgba(10, 132, 255, 0.32); color: #8cc6ff; }
.float-icon-btn.back:hover { color: #7fe0ff; background: rgba(90, 200, 250, 0.16); }

.float-rec {
  width: 20px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #7d879b;
  flex: 0 0 auto;
}
.float-rec-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #5b667d;
}
.float-rec.rec { color: #ff6b61; }
.float-rec.rec .float-rec-dot {
  background: #ff453a;
  box-shadow: 0 0 0 2px rgba(255, 69, 58, 0.22);
  animation: float-rec-pulse 1.6s ease-in-out infinite;
}
.float-rec.paused { color: #ffc266; }
@keyframes float-rec-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

.float-speakers {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
}
.float-speaker {
  width: 100%;
  height: 24px;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.float-avatar.avatar {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  background: var(--c, #0a84ff);
  color: #fff;
  font-size: var(--text-2xs);
  font-weight: 700;
  line-height: 1;
  box-shadow: none;
  transition: box-shadow 0.28s ease;
}
.float-card.speaking .float-avatar {
  box-shadow: 0 0 0 1.5px rgba(127, 224, 255, 0.75), 0 0 9px rgba(59, 157, 255, 0.65);
}
.float-name {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 122px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 音量条（声纹）：圆角胶囊 + 蓝青渐变 + 发光，随数据平滑过渡 */
.float-bars {
  margin-left: auto;
  height: 18px;
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  flex: 0 0 auto;
}
.float-bars i {
  width: 3px;
  height: 26%;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  transition: height 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 160ms ease, box-shadow 160ms ease;
}
.float-bars i.on {
  background: linear-gradient(180deg, #8fe6ff 0%, #3b9dff 55%, #0a84ff 100%);
  box-shadow: 0 0 5px rgba(59, 157, 255, 0.6);
}
.float-idle-ico {
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  color: #6f7b93;
  flex: 0 0 auto;
}
.float-bars.idle {
  margin-left: 0;
  gap: 2px;
}
.float-bars.idle i {
  height: 56%;
  background: rgba(255, 255, 255, 0.16);
  transform-origin: center bottom;
  animation: float-idle-breathe 2.4s ease-in-out infinite;
}
.float-bars.idle i:nth-child(2) { animation-delay: 0.15s; }
.float-bars.idle i:nth-child(3) { animation-delay: 0.3s; }
.float-bars.idle i:nth-child(4) { animation-delay: 0.45s; }
.float-bars.idle i:nth-child(5) { animation-delay: 0.6s; }
.float-bars.idle i:nth-child(6) { animation-delay: 0.75s; }
.float-bars.idle i:nth-child(7) { animation-delay: 0.9s; }
@keyframes float-idle-breathe {
  0%, 100% { transform: scaleY(0.55); opacity: 0.55; }
  50% { transform: scaleY(1); opacity: 0.95; }
}
</style>
