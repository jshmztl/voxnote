<script setup>
import { provide } from 'vue'
import PageHeader from '../components/PageHeader.vue'
import AsrSetupModal from '../components/AsrSetupModal.vue'
import AgendaBar from '../components/room/AgendaBar.vue'
import ParticipantGrid from '../components/room/ParticipantGrid.vue'
import CaptionPanel from '../components/room/CaptionPanel.vue'
import RoomControlBar from '../components/room/RoomControlBar.vue'
import InviteModal from '../components/room/InviteModal.vue'
import DeviceModal from '../components/room/DeviceModal.vue'
import MuteAllModal from '../components/room/MuteAllModal.vue'
import LeaveModal from '../components/room/LeaveModal.vue'
import CaptionModelModal from '../components/room/CaptionModelModal.vue'
import { ROOM_CONTEXT } from '../components/room/roomContext'
import { useRoomSession } from '../composables/useRoomSession'

/* 会议进行中页面：会话逻辑由 useRoomSession 及其装配的录音 / 字幕模型 / 字幕管线 composable 承担，
 * 模板拆分为议程条、参会者网格、字幕面板、控制栏与各弹窗子组件，通过 ROOM_CONTEXT 共享状态与动作 */
const ctx = useRoomSession()
provide(ROOM_CONTEXT, ctx)

const {
  meeting,
  loading,
  error,
  joinStage,
  meta,
  isHost,
  hostReconnecting,
  recordingOn,
  recordingPaused,
  remoteRecordingPaused,
  copyMeetingNo,
  meetingNoText,
  locking,
  locked,
  toggleLock,
  inviteOpen,
  leaveOpen,
  load,
  router,
  asrSetupOpen,
  asrSetupContext,
  captionTarget,
  captionModel,
  handleAsrSetupDone,
  handleAsrSetupDismiss
} = ctx
</script>

<template>
  <PageHeader
    eyebrow="STEP 02 · 会议中"
    :title="meeting ? meeting.title : '会议室'"
    :meta="meta"
  >
    <template #actions>
      <FpTag v-if="meeting && hostReconnecting && !isHost" type="warning" size="md">
        主持人网络重连中…
      </FpTag>
      <FpTag
        v-if="meeting && recordingOn"
        :type="isHost && recordingPaused ? 'warning' : 'danger'"
        size="md"
      >
        <span class="rec-dot-sm" />{{ isHost ? (recordingPaused ? '录音已暂停' : '录音中') : (remoteRecordingPaused ? '主持人已暂停录音' : '主持人录音中') }}
      </FpTag>
      <FpButton v-if="meeting" variant="ghost" size="sm" @click="copyMeetingNo">
        <Icon name="copy" :size="15" />{{ meetingNoText }}
      </FpButton>
      <FpButton
        v-if="meeting && isHost"
        variant="glass"
        size="sm"
        :loading="locking"
        @click="toggleLock"
      >
        <Icon :name="locked ? 'unlock' : 'lock'" :size="15" />{{ locked ? '解除锁定' : '锁定会议' }}
      </FpButton>
      <FpButton variant="glass" :disabled="!meeting" @click="inviteOpen = true">
        <Icon name="link" :size="16" />邀请
      </FpButton>
      <FpButton variant="danger" :disabled="!meeting" @click="leaveOpen = true">
        <Icon name="phone-off" :size="16" />{{ isHost ? '结束' : '离开' }}
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>{{ joinStage }}</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>无法进入会议</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push('/')">返回会议列表</FpButton>
    </div>
  </div>

  <template v-else-if="meeting">
    <AgendaBar />

    <div class="room-grid">
      <ParticipantGrid />
      <CaptionPanel />
    </div>

    <RoomControlBar />
  </template>

  <InviteModal />

  <DeviceModal />

  <MuteAllModal />

  <LeaveModal />

  <CaptionModelModal />

  <AsrSetupModal
    v-model:visible="asrSetupOpen"
    :context="asrSetupContext"
    :preset-caption-id="captionTarget.id"
    :preset-post-id="(captionModel && captionModel.postModelId) || 'auto'"
    @done="handleAsrSetupDone"
    @dismiss="handleAsrSetupDismiss"
  />
</template>
