<script setup>
const props = defineProps({
  visible: { type: Boolean, default: false },
  revisionLoading: { type: Boolean, default: false },
  revisions: { type: Array, default: () => [] },
  batchBusy: { type: Boolean, default: false },
  canEditSelected: { type: Boolean, default: false },
  lockedSeg: { type: Boolean, default: false },
  isHostRole: { type: Boolean, default: false },
  participants: { type: Array, default: () => [] }
})

const emit = defineEmits(['update:visible', 'restore'])

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function fmtWhen(ts) {
  const date = new Date(Number(ts) || 0)
  if (!Number.isFinite(date.getTime())) return ''
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(
    date.getHours()
  ).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function pById(id) {
  return (
    props.participants.find((item) => item.id === id) ||
    props.participants[0] || { id: '', name: '未知', role: '', c: '#8E8E93', avatar: '' }
  )
}

function revLabel(key) {
  return { final: '定稿正文', start: '开始时间', end: '结束时间', locked: '锁定', pid: '说话人' }[key] || key
}

function revValue(rev, key) {
  const value = rev.after ? rev.after[key] : null
  if (key === 'locked') return value ? '已锁定' : '未锁定'
  if (key === 'pid') return value ? pById(String(value)).name : '—'
  if (key === 'start' || key === 'end') return fmtTime(Number(value) || 0)
  if (key === 'final') return String(value || '') || '—'
  return String(value === null || value === undefined ? '' : value) || '—'
}

function revFields(rev) {
  return Object.keys(rev.after || {})
}
</script>

<template>
  <FpModal :visible="visible" title="修订历史" @update:visible="emit('update:visible', $event)">
    <template #header>
      <h3 class="modal-title">修订历史</h3>
    </template>
    <p class="modal-note">最近 20 次改动，可一键恢复到任意一版。</p>
    <div v-if="revisionLoading" class="state-panel">
      <span class="spinner" />
      <span>正在加载修订记录…</span>
    </div>
    <p v-else-if="!revisions.length" class="text-dim glossary-empty">这段还没有修订记录。</p>
    <div v-else class="rev-list">
      <div v-for="rev in revisions" :key="rev.seq" class="rev-row">
        <div class="rev-head">
          <strong>r{{ rev.revision }}</strong>
          <span>{{ rev.editorName || '未知编辑者' }} · {{ fmtWhen(rev.createdAt) }}</span>
          <FpButton
            size="sm"
            variant="ghost"
            :loading="batchBusy"
            :disabled="!canEditSelected || (lockedSeg && !isHostRole)"
            @click="emit('restore', rev)"
          >
            恢复
          </FpButton>
        </div>
        <div class="rev-body">
          <span v-for="key in revFields(rev)" :key="key" class="rev-field">
            <em>{{ revLabel(key) }}</em>{{ revValue(rev, key) }}
          </span>
        </div>
      </div>
    </div>
    <template #footer>
      <FpButton variant="ghost" @click="emit('update:visible', false)">关闭</FpButton>
    </template>
  </FpModal>
</template>
