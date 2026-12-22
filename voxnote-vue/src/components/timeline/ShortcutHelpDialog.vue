<script setup>
defineProps({
  visible: { type: Boolean, default: false }
})

const emit = defineEmits(['update:visible'])
</script>

<template>
  <FpModal :visible="visible" title="校对快捷键" @update:visible="emit('update:visible', $event)">
    <template #header>
      <h3 class="modal-title">校对快捷键</h3>
    </template>
    <div class="shortcut-list">
      <div><kbd>空格</kbd><span>播放 / 暂停试听</span></div>
      <div><kbd>J</kbd><span>下一段（也可用 ↓）</span></div>
      <div><kbd>K</kbd><span>上一段（也可用 ↑）</span></div>
      <div><kbd>Enter</kbd><span>定稿当前片段</span></div>
      <div><kbd>Ctrl</kbd><kbd>S</kbd><span>定稿当前片段</span></div>
      <div><kbd>Ctrl</kbd><kbd>Z</kbd><span>撤销上一次改动</span></div>
      <div><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>Z</kbd><span>重做</span></div>
      <div><kbd>Esc</kbd><span>退出多选 / 清空选择</span></div>
      <div><kbd>?</kbd><span>打开这个帮助</span></div>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="emit('update:visible', false)">知道了</FpButton>
    </template>
  </FpModal>
</template>
