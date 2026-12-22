<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const { inviteOpen, meetingNoText, copyMeetingNo, inviteLink, inviteQr, locked, copyLink } = ctx
</script>

<template>
  <FpModal v-model:visible="inviteOpen" title="邀请参会者">
    <template #header>
      <h3 class="modal-title">邀请参会者</h3>
    </template>
    <div class="invite-no">
      <div>
        <span class="label">会议号</span>
        <strong class="invite-no-value mono">{{ meetingNoText }}</strong>
      </div>
      <FpButton size="sm" variant="glass" @click="copyMeetingNo">
        <Icon name="copy" :size="14" />复制
      </FpButton>
    </div>
    <div class="label">邀请链接</div>
    <FpInput v-model="inviteLink" readonly />
    <div v-if="inviteQr" class="invite-qr" v-html="inviteQr" />
    <p class="modal-note" style="margin: 12px 0 0">
      手机扫码直接进入；{{ locked ? '当前已锁定会议，需先解除锁定对方才能加入。' : '也可以用会议号在首页「加入会议」入会。' }}
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="inviteOpen = false">关闭</FpButton>
      <FpButton variant="primary" @click="copyLink">复制链接</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
/* 二维码用白色底，深色主题下也能正常扫 */
.invite-qr {
  display: flex;
  justify-content: center;
  margin: 14px 0 0;
  padding: 12px;
  border-radius: 16px;
  background: #fff;
}
.invite-qr :deep(svg) {
  width: 168px;
  height: 168px;
  display: block;
}
</style>
