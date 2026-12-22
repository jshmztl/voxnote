<script setup>
import Icon from '../Icon.vue'

const props = defineProps({
  visible: { type: Boolean, default: false },
  glossary: { type: Array, default: () => [] },
  draft: { type: Object, default: () => ({ from: '', to: '' }) },
  batchBusy: { type: Boolean, default: false }
})

const emit = defineEmits(['update:visible', 'update:draft', 'add', 'remove', 'apply'])

function updateDraft(key, value) {
  emit('update:draft', { ...props.draft, [key]: value })
}
</script>

<template>
  <FpModal :visible="visible" title="专有词表" @update:visible="emit('update:visible', $event)">
    <template #header>
      <h3 class="modal-title">专有词表</h3>
    </template>
    <p class="modal-note">把常错的词换成正确写法；应用时只替换当前筛选范围内的未锁定片段。</p>
    <div class="glossary-add">
      <FpInput
        :model-value="draft.from"
        size="sm"
        placeholder="错误词"
        @update:model-value="updateDraft('from', $event)"
      />
      <span class="text-dim">→</span>
      <FpInput
        :model-value="draft.to"
        size="sm"
        placeholder="正确词"
        @update:model-value="updateDraft('to', $event)"
      />
      <FpButton size="sm" variant="glass" @click="emit('add')">
        <Icon name="plus" :size="14" />添加
      </FpButton>
    </div>
    <div class="glossary-list">
      <div v-for="(rule, index) in glossary" :key="rule.from" class="glossary-row">
        <span class="glossary-from">{{ rule.from }}</span>
        <span class="text-dim">→</span>
        <span class="glossary-to">{{ rule.to }}</span>
        <FpButton size="sm" variant="ghost" @click="emit('remove', index)">
          <Icon name="trash" :size="14" />
        </FpButton>
      </div>
      <p v-if="!glossary.length" class="text-dim glossary-empty">还没有规则，先加一条试试。</p>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="emit('update:visible', false)">关闭</FpButton>
      <FpButton
        variant="primary"
        :loading="batchBusy"
        :disabled="!glossary.length"
        @click="emit('apply')"
      >
        应用到当前筛选
      </FpButton>
    </template>
  </FpModal>
</template>
