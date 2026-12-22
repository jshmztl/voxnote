<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const { muteAllOpen, mutingAll, confirmMuteAll } = ctx
</script>

<template>
  <FpModal v-model:visible="muteAllOpen" title="全员静音">
    <template #header>
      <h3 class="modal-title">静音所有参会者？</h3>
    </template>
    <p class="modal-note">
      将静音除你之外的所有参会者。被静音的参会者会收到提示，之后仍可自行解除静音。
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="muteAllOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="mutingAll" @click="confirmMuteAll">全员静音</FpButton>
    </template>
  </FpModal>
</template>
