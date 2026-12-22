<script setup>
defineProps({
  checkedCount: { type: Number, default: 0 },
  batchBusy: { type: Boolean, default: false },
  isHostRole: { type: Boolean, default: false }
})

const emit = defineEmits(['check-all', 'clear', 'finalize', 'unlock'])
</script>

<template>
  <div class="batch-bar reveal">
    <span class="batch-count">已选 {{ checkedCount }} 段</span>
    <FpButton size="sm" variant="ghost" @click="emit('check-all')">全选 / 反选当前筛选</FpButton>
    <FpButton size="sm" variant="ghost" :disabled="!checkedCount" @click="emit('clear')">清空选择</FpButton>
    <div class="spacer" />
    <FpButton
      size="sm"
      variant="primary"
      :loading="batchBusy"
      :disabled="!checkedCount"
      @click="emit('finalize')"
    >
      批量定稿
    </FpButton>
    <FpButton
      v-if="isHostRole"
      size="sm"
      variant="glass"
      :loading="batchBusy"
      :disabled="!checkedCount"
      @click="emit('unlock')"
    >
      批量解锁
    </FpButton>
  </div>
</template>
