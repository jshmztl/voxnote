<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'

const ctx = inject(ROOM_CONTEXT)
const { agenda, currentAgenda, isHost, startAgenda, switchAgenda } = ctx
</script>

<template>
  <div v-if="agenda.items.length" class="agenda-bar glass-card reveal">
    <div class="agenda-left">
      <span class="badge neutral mono">议程</span>
      <template v-if="currentAgenda">
        <strong class="agenda-title">
          {{ currentAgenda.index + 1 }}/{{ currentAgenda.total }} · {{ currentAgenda.item.title }}
        </strong>
        <span class="agenda-time mono" :class="{ over: currentAgenda.over }">{{ currentAgenda.text }}</span>
        <span v-if="currentAgenda.over" class="agenda-over-tip">已超时</span>
      </template>
      <span v-else class="agenda-idle">共 {{ agenda.items.length }} 项 · 尚未开始</span>
    </div>
    <div v-if="isHost" class="agenda-actions">
      <FpButton v-if="!currentAgenda" size="sm" variant="glass" @click="startAgenda">开始议程</FpButton>
      <template v-else>
        <FpButton size="sm" variant="ghost" :disabled="currentAgenda.index === 0" @click="switchAgenda(-1)">
          上一项
        </FpButton>
        <FpButton
          size="sm"
          variant="glass"
          :disabled="currentAgenda.index >= currentAgenda.total - 1"
          @click="switchAgenda(1)"
        >
          下一项
        </FpButton>
      </template>
    </div>
  </div>
</template>

<style scoped>
.agenda-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  margin-bottom: 14px;
  border-radius: var(--r-lg);
}
.agenda-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.agenda-title {
  font-size: var(--text-md);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.agenda-time {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-accent);
  flex-shrink: 0;
}
.agenda-time.over {
  color: var(--color-danger);
}
.agenda-over-tip {
  font-size: var(--text-xs);
  color: var(--color-danger);
  flex-shrink: 0;
}
.agenda-idle {
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
}
.agenda-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
</style>
