<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import Icon from '../components/Icon.vue'
import { fmtDuration } from '../utils/meeting'

/* 会中置顶悬浮窗：只负责展示主窗口推来的状态，操作经 IPC 回传主窗口执行 */
const state = ref({
  title: '会议进行中',
  elapsed: 0,
  muted: false,
  recording: false,
  recordingPaused: false,
  isHost: false,
  agenda: ''
})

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

const recText = computed(() => {
  if (!state.value.recording) return '未录音'
  return state.value.recordingPaused ? '录音已暂停' : '录音中'
})
</script>

<template>
  <div class="float-card">
    <div class="float-head">
      <div class="float-title">
        <span class="dot" />
        <strong>{{ state.title || '会议进行中' }}</strong>
      </div>
      <div class="float-head-right">
        <span class="float-time mono">{{ fmtDuration(state.elapsed) }}</span>
        <button type="button" class="float-x" title="关闭悬浮窗" @click="send('close')">
          <Icon name="x" :size="13" />
        </button>
      </div>
    </div>

    <div class="float-agenda">{{ state.agenda || '暂无进行中的议程' }}</div>

    <div class="float-row">
      <span class="float-tag" :class="{ danger: state.muted }">
        {{ state.muted ? '已静音' : '麦克风开' }}
      </span>
      <span
        class="float-tag"
        :class="{ rec: state.recording && !state.recordingPaused, warn: state.recordingPaused }"
      >
        {{ recText }}
      </span>
      <div class="spacer" />
      <button type="button" class="float-btn" :class="{ active: state.muted }" @click="send('mute')">
        <Icon :name="state.muted ? 'mic-off' : 'mic'" :size="13" />
        {{ state.muted ? '取消静音' : '静音' }}
      </button>
      <button type="button" class="float-btn primary" @click="send('back')">返回</button>
    </div>
  </div>
</template>

<style scoped>
.float-card {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: linear-gradient(160deg, #1a1f2b 0%, #12151c 100%);
  color: #f5f7fb;
  font-family: var(--font-sans, "PingFang SC", "Microsoft YaHei", sans-serif);
  -webkit-app-region: drag;
  user-select: none;
  overflow: hidden;
}
.float-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.float-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
.float-title strong {
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #34c759;
  box-shadow: 0 0 0 3px rgba(52, 199, 89, 0.18);
  flex-shrink: 0;
}
.float-head-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.float-time { font-size: 12px; color: #a9b3c6; font-variant-numeric: tabular-nums; }
.float-x {
  -webkit-app-region: no-drag;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: #a9b3c6;
  cursor: pointer;
}
.float-x:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
.float-agenda {
  font-size: 11.5px;
  color: #9fb0cc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-height: 16px;
}
.float-row { display: flex; align-items: center; gap: 6px; margin-top: auto; }
.float-row .spacer { flex: 1; }
.float-tag {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  background: rgba(52, 199, 89, 0.16);
  color: #7ee29a;
  white-space: nowrap;
}
.float-tag.danger { background: rgba(255, 69, 58, 0.18); color: #ff8a80; }
.float-tag.rec { background: rgba(255, 69, 58, 0.18); color: #ff8a80; }
.float-tag.warn { background: rgba(255, 159, 10, 0.2); color: #ffc266; }
.float-btn {
  -webkit-app-region: no-drag;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 11px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: #f5f7fb;
  font-size: 11.5px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.float-btn:hover { background: rgba(255, 255, 255, 0.16); }
.float-btn.active { border-color: rgba(255, 69, 58, 0.55); color: #ff8a80; }
.float-btn.primary { background: #0a84ff; border-color: #0a84ff; color: #fff; }
.float-btn.primary:hover { background: #2b96ff; }
</style>
