<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const {
  selfMuted,
  micReady,
  micOpening,
  toggleMute,
  denoiseOn,
  denoiseMode,
  toggleDenoise,
  openDevices,
  isHost,
  recording,
  toggleRecording,
  recordingPaused,
  togglePauseRecording,
  recordingOn,
  remoteRecordingPaused,
  muteAllOpen,
  captions,
  setCaptions,
  desktopShell,
  floatOpen,
  toggleFloat,
  inviteOpen,
  trackStats,
  leaveOpen
} = ctx
</script>

<template>
  <div class="ctrlbar">
    <button type="button" class="ctrl" :class="{ active: selfMuted }" :disabled="!micReady" @click="toggleMute">
      <span class="ctrl-ico"><Icon :name="selfMuted ? 'mic-off' : 'mic'" :size="20" /></span>
      <span>{{ micOpening ? '打开麦克风…' : selfMuted ? '已静音' : '静音' }}</span>
    </button>
    <button type="button" class="ctrl" :class="{ active: denoiseOn }" :disabled="!micReady" @click="toggleDenoise">
      <span class="ctrl-ico"><Icon name="headphones" :size="20" /></span>
      <span>{{ denoiseMode === 'enhanced' ? '增强降噪' : denoiseMode === 'off' ? '降噪关' : '降噪' }}</span>
    </button>
    <button type="button" class="ctrl" :disabled="!micReady" @click="openDevices">
      <span class="ctrl-ico"><Icon name="sliders" :size="20" /></span>
      <span>设备</span>
    </button>
    <button
      v-if="isHost"
      type="button"
      class="ctrl rec"
      :class="{ on: recording }"
      @click="toggleRecording"
    >
      <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
      <span>{{ recording ? '录音中' : '录音' }}</span>
    </button>
    <button
      v-if="isHost && recording"
      type="button"
      class="ctrl"
      :class="{ active: recordingPaused }"
      @click="togglePauseRecording"
    >
      <span class="ctrl-ico"><Icon :name="recordingPaused ? 'play' : 'pause'" :size="20" /></span>
      <span>{{ recordingPaused ? '继续' : '暂停' }}</span>
    </button>
    <button v-else-if="!isHost" type="button" class="ctrl" disabled>
      <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
      <span>{{ recordingOn ? (remoteRecordingPaused && !isHost ? '主持人暂停中' : '主持人录音中') : '未录音' }}</span>
    </button>
    <button v-if="isHost" type="button" class="ctrl" @click="muteAllOpen = true">
      <span class="ctrl-ico"><Icon name="mic-off" :size="20" /></span>
      <span>全员静音</span>
    </button>
    <button type="button" class="ctrl" :class="{ active: captions }" @click="setCaptions(!captions)">
      <span class="ctrl-ico"><Icon name="captions" :size="20" /></span>
      <span>字幕</span>
    </button>
    <button v-if="desktopShell" type="button" class="ctrl" :class="{ active: floatOpen }" @click="toggleFloat">
      <span class="ctrl-ico"><Icon name="picture-in-picture" :size="20" /></span>
      <span>悬浮窗</span>
    </button>
    <button type="button" class="ctrl" @click="inviteOpen = true">
      <span class="ctrl-ico"><Icon name="link" :size="20" /></span>
      <span>邀请</span>
    </button>
    <span class="ctrl-bar-sep" />
    <div class="ctrl-status">
      <span
        class="rec-dot"
        :style="{
          background: recordingOn
            ? (isHost && recordingPaused ? 'var(--color-warning)' : 'var(--color-danger)')
            : 'var(--color-text-tertiary)',
          animation: recordingOn && !(isHost && recordingPaused) ? 'blink 2s infinite' : 'none'
        }"
      />
      <span v-if="isHost">
        {{
          recording
            ? (recordingPaused
                ? `录音已暂停 · ${trackStats.live} 路音轨${trackStats.pending ? ` · 待传 ${trackStats.pending}` : ''}`
                : `录音中 · ${trackStats.live} 路音轨${trackStats.pending ? ` · 待传 ${trackStats.pending}` : ''}`)
            : '录音已停止 · 参会者仍可继续'
        }}
      </span>
      <span v-else>
        {{ recordingOn ? (remoteRecordingPaused ? '主持人已暂停录音 · 你这边无需上传' : '主持人正在录音 · 你这边无需上传') : '本场未录音' }}
      </span>
    </div>
    <button type="button" class="ctrl danger" @click="leaveOpen = true">
      <span class="ctrl-ico"><Icon name="phone-off" :size="20" /></span>
      <span>{{ isHost ? '结束' : '离开' }}</span>
    </button>
  </div>
</template>
