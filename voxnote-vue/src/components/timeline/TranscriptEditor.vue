<script setup>
import Icon from '../Icon.vue'
import UserAvatar from '../UserAvatar.vue'

const props = defineProps({
  selected: { type: Object, default: null },
  participants: { type: Array, default: () => [] },
  isHostRole: { type: Boolean, default: false },
  canEditSelected: { type: Boolean, default: false },
  readonlySeg: { type: Boolean, default: false },
  lockedSeg: { type: Boolean, default: false },
  denyReason: { type: String, default: '' },
  confPct: { type: Number, default: null },
  confText: { type: String, default: '未知' },
  speakerPid: { type: String, default: '' },
  speakerOptions: { type: Array, default: () => [] },
  source: { type: String, default: 'post' },
  rawText: { type: String, default: '' },
  correctedText: { type: String, default: '' },
  finalText: { type: String, default: '' },
  timeStart: { type: String, default: '00:00' },
  timeEnd: { type: String, default: '00:00' },
  saving: { type: Boolean, default: false }
})

const emit = defineEmits([
  'update:source',
  'update:correctedText',
  'update:finalText',
  'update:timeStart',
  'update:timeEnd',
  'change-speaker',
  'apply-time',
  'save',
  'unlock',
  'prev',
  'next',
  'open-revisions'
])

const sourceItems = [
  { label: '会后识别', value: 'post' },
  { label: '实时识别', value: 'realtime' }
]

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function isLow(seg) {
  return typeof seg.conf === 'number' && seg.conf < 0.85
}

function pById(id) {
  return (
    props.participants.find((item) => item.id === id) ||
    props.participants[0] || { id: '', name: '未知', role: '', c: '#8E8E93', avatar: '' }
  )
}
</script>

<template>
  <FpCard class="glass-card is-flush editor reveal" :bordered="false" shadow="never">
    <div class="editor-head">
      <div v-if="selected" class="editor-who">
        <UserAvatar
          size="sm"
          :name="pById(selected.pid).name"
          :src="pById(selected.pid).avatar"
          :color="pById(selected.pid).c"
        />
        <div>
          <strong>
            {{ pById(selected.pid).name }} · {{ fmtTime(selected.start) }} – {{ fmtTime(selected.end) }}
          </strong>
          <span>
            {{ selected.locked ? '已定稿 · 已锁定' : selected.final ? '已定稿 · 修订中' : '待确认' }} ·
            置信度 {{ confText }}
          </span>
        </div>
      </div>
      <div v-else class="editor-who">
        <div class="avatar sm" style="--c: var(--color-accent)">未</div>
        <div><strong>未选择片段</strong><span>从左侧时间轴点选一段</span></div>
      </div>
      <FpTag v-if="selected && selected.locked" type="info" size="sm">已锁定</FpTag>
      <FpTag v-else-if="selected" :type="isLow(selected) ? 'warning' : 'success'" size="sm">
        {{ isLow(selected) ? '低置信度' : '高置信度' }}
      </FpTag>
      <FpButton v-if="selected" size="sm" variant="ghost" @click="emit('open-revisions')">修订历史</FpButton>
    </div>

    <div v-if="selected" class="editor-body">
      <div>
        <div class="field-row">
          <span class="label">说话人</span>
          <span class="tiny">{{ lockedSeg ? '已锁定' : (isHostRole ? '识别错了直接改，整段会换到对应音轨' : '仅主持人可纠正说话人') }}</span>
        </div>
        <FpSelect
          :model-value="speakerPid"
          :options="speakerOptions"
          size="sm"
          :disabled="readonlySeg || !isHostRole"
          placeholder="选择说话人"
          @change="emit('change-speaker', $event)"
        />
      </div>

      <div>
        <div class="field-row">
          <span class="label">识别原文</span>
          <FpSegmented
            :model-value="source"
            :items="sourceItems"
            size="sm"
            @update:model-value="emit('update:source', $event)"
          />
        </div>
        <FpTextarea :model-value="rawText" readonly :rows="3" />
      </div>

      <div>
        <div class="field-row">
          <span class="label">自动校正</span>
          <span class="tiny">{{ lockedSeg ? '片段已锁定' : (!canEditSelected ? '只能编辑自己的片段' : '专有词表 v3 · 未被人工覆盖') }}</span>
        </div>
        <FpTextarea
          :model-value="correctedText"
          :rows="3"
          :disabled="readonlySeg"
          @update:model-value="emit('update:correctedText', $event)"
        />
      </div>

      <div>
        <div class="field-row">
          <span class="label">人工定稿</span>
          <span class="tiny">{{ !canEditSelected ? '只能编辑自己的片段' : (lockedSeg ? '已锁定，需主持人解锁' : '定稿后自动锁定，需解锁才能再改') }}</span>
        </div>
        <FpTextarea
          :model-value="finalText"
          :rows="3"
          :disabled="readonlySeg"
          placeholder="确认无误可直接定稿，或在此改写"
          @update:model-value="emit('update:finalText', $event)"
        />
      </div>

      <div class="conf">
        <span>置信度</span>
        <div class="conf-bar">
          <i :class="{ warn: isLow(selected) }" :style="{ width: `${confPct || 0}%` }" />
        </div>
        <span class="mono">{{ confText }}</span>
      </div>

      <div class="time-tune">
        <span class="label">时间</span>
        <FpInput
          :model-value="timeStart"
          size="sm"
          :disabled="readonlySeg"
          @update:model-value="emit('update:timeStart', $event)"
        />
        <span class="text-dim">—</span>
        <FpInput
          :model-value="timeEnd"
          size="sm"
          :disabled="readonlySeg"
          @update:model-value="emit('update:timeEnd', $event)"
        />
        <FpButton size="sm" variant="glass" :disabled="readonlySeg" @click="emit('apply-time')">应用</FpButton>
      </div>
    </div>

    <div v-else class="editor-empty">
      点击时间轴上的任意片段开始校对<br />
      绿色圆点表示已经人工定稿
    </div>

    <div v-if="selected" class="editor-foot">
      <FpButton size="sm" variant="ghost" @click="emit('prev')">
        <Icon name="skip-back" :size="14" />上一段
      </FpButton>
      <FpButton v-if="lockedSeg && isHostRole" size="sm" variant="glass" :loading="saving" @click="emit('unlock')">
        <Icon name="unlock" :size="14" />解锁
      </FpButton>
      <FpButton
        v-else-if="!lockedSeg"
        size="sm"
        variant="primary"
        :loading="saving"
        :disabled="!canEditSelected"
        @click="emit('save')"
      >
        <Icon name="check" :size="14" />定稿
      </FpButton>
      <span v-if="selected && denyReason" class="tiny">{{ denyReason }}</span>
      <FpButton size="sm" variant="ghost" @click="emit('next')">
        下一段<Icon name="skip-forward" :size="14" />
      </FpButton>
    </div>
  </FpCard>
</template>
