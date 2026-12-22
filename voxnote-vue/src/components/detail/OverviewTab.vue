<script setup>
import { statusMeta, fmtDuration } from '../../utils/meeting'

defineProps({
  meeting: { type: Object, required: true },
  detail: { type: Object, required: true },
  job: { type: Object, default: null },
  postModel: { default: undefined },
  infoRows: { type: Array, default: () => [] },
  statusRows: { type: Array, default: () => [] },
  agenda: { type: Object, required: true },
  isHostRole: { type: Boolean, default: false },
  processingPercent: { type: Number, default: 0 },
  processingStageText: { type: String, default: '' },
  processingEtaText: { type: String, default: '' },
  processingTrackText: { type: String, default: '' }
})

const emit = defineEmits(['open-events', 'go-settings'])
</script>

<template>
  <div class="detail-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>会议信息</h2>
        </div>
      </div>
      <div class="desc-row" v-for="row in infoRows" :key="row.label">
        <span>{{ row.label }}</span>
        <strong :class="{ mono: row.mono }">{{ row.value }}</strong>
      </div>
    </FpCard>

    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>处理状态</h2>
        </div>
        <FpTag :type="statusMeta(meeting.status).type || undefined" size="sm">
          {{ statusMeta(meeting.status).label }}
        </FpTag>
      </div>

      <div v-if="meeting.status === 'processing'" class="detail-progress-wrap">
        <div class="detail-progress">
          <FpProgress :value="processingPercent" :stroke-width="6" :show-info="false" />
          <span class="detail-progress-pct">{{ processingPercent }}%</span>
        </div>
        <div class="detail-progress-meta">
          <span>{{ processingStageText }}</span>
          <span v-if="processingEtaText" class="detail-eta">{{ processingEtaText }}</span>
          <span v-if="processingTrackText">{{ processingTrackText }}</span>
          <span v-if="isHostRole && postModel">识别模型：{{ postModel.displayName }}</span>
        </div>
        <div v-if="isHostRole && postModel === null" class="detail-model-warn">
          <Icon name="alert-triangle" :size="14" />
          <span>当前设备未安装会后识别模型，任务会保持等待，到设置里下载模型后自动继续。</span>
          <FpButton size="sm" variant="glass" @click="emit('go-settings')">去设置下载模型</FpButton>
        </div>
      </div>

      <div class="desc-row" v-for="row in statusRows" :key="row.label">
        <span>{{ row.label }}</span>
        <strong>{{ row.value }}</strong>
      </div>
    </FpCard>

    <FpCard
      v-if="detail.stats.gaps > 0"
      class="glass-card span-2 detail-alert reveal"
      :bordered="false"
      shadow="never"
    >
      <div class="alert-row">
        <span class="alert-icon"><Icon name="alert-triangle" :size="18" /></span>
        <div class="alert-text">
          <strong>检测到 {{ detail.stats.gaps }} 处录音缺口</strong>
          <span>缺口按同一路音轨相邻片段的间隔计算，可在事件记录里对照重连与设备变更。</span>
        </div>
        <FpButton size="sm" variant="glass" @click="emit('open-events')">查看事件</FpButton>
      </div>
    </FpCard>

    <FpCard
      v-if="agenda.items.length"
      class="glass-card span-2 reveal"
      :bordered="false"
      shadow="never"
    >
      <div class="card-head">
        <div>
          <h2>会议议程</h2>
          <p>会中按议题计时，结束后保留每项实际用时</p>
        </div>
        <span class="meeting-count">{{ agenda.items.length }} 项</span>
      </div>
      <div class="agenda-list">
        <div v-for="(item, index) in agenda.items" :key="item.id || index" class="agenda-item">
          <span class="agenda-index mono">{{ index + 1 }}</span>
          <div class="agenda-info">
            <strong>{{ item.title }}</strong>
            <span>预计 {{ item.durationMin }} 分钟</span>
          </div>
          <span class="agenda-actual mono">
            {{ item.actualMs ? fmtDuration(item.actualMs / 1000) : '—' }}
          </span>
        </div>
      </div>
    </FpCard>
  </div>
</template>

<style scoped>
/* 议程回看 */
.agenda-list { display: flex; flex-direction: column; }
.agenda-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--color-border);
}
.agenda-item:last-child { border-bottom: 0; }
.agenda-index {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-xs);
}
.agenda-info { min-width: 0; flex: 1; }
.agenda-info strong { display: block; font-size: var(--text-md); font-weight: 600; }
.agenda-info span { display: block; font-size: var(--text-xs); color: var(--color-text-tertiary); margin-top: 2px; }
.agenda-actual { font-size: var(--text-sm); color: var(--color-text-secondary); }
</style>
