<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const {
  deviceOpen,
  deviceLoading,
  micList,
  currentMic,
  switchMic,
  speakerList,
  currentSpeaker,
  switchSpeaker,
  testSpeaker
} = ctx
</script>

<template>
  <FpModal v-model:visible="deviceOpen" title="会议设备">
    <template #header>
      <h3 class="modal-title">会议设备</h3>
    </template>
    <div v-if="deviceLoading" class="state-panel">
      <span class="spinner" />
      <span>正在读取设备…</span>
    </div>
    <template v-else>
      <div class="invite-no">
        <div>
          <span class="label">麦克风</span>
          <strong class="invite-no-value mono">{{ micList.length }} 个可用设备</strong>
        </div>
      </div>
      <FpSelect
        :model-value="currentMic"
        :options="micList"
        size="sm"
        placeholder="选择麦克风"
        @update:model-value="switchMic"
      />
      <div class="invite-no" style="margin-top: 16px">
        <div>
          <span class="label">扬声器</span>
          <strong class="invite-no-value mono">{{ speakerList.length }} 个可用设备</strong>
        </div>
      </div>
      <FpSelect
        :model-value="currentSpeaker"
        :options="speakerList"
        size="sm"
        placeholder="选择扬声器"
        @update:model-value="switchSpeaker"
      />
      <div class="device-actions">
        <FpButton size="sm" variant="glass" @click="testSpeaker">
          <Icon name="volume-2" :size="14" />测试扬声器
        </FpButton>
      </div>
    </template>
    <template #footer>
      <FpButton variant="ghost" @click="deviceOpen = false">关闭</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.device-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}
</style>
