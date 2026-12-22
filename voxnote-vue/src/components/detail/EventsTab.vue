<script setup>
import { fmtDuration } from '../../utils/meeting'

defineProps({
  meeting: { type: Object, required: true },
  detail: { type: Object, required: true }
})
</script>

<template>
  <FpCard
    class="glass-card reveal detail-table-card"
    :bordered="false"
    shadow="never"
  >
    <div class="card-head">
      <div>
        <h2>事件记录</h2>
      </div>
      <span class="meeting-count">{{ detail.events.length }} 条</span>
    </div>

    <div v-if="detail.events.length" class="event-list">
      <div v-for="event in detail.events" :key="event.id" class="event-item">
        <span class="event-time">{{ fmtDuration(event.t) }}</span>
        <span class="event-dot" :class="event.tone" />
        <div class="event-text">
          <strong>{{ event.title }}</strong>
          <span>{{ event.detail }}</span>
        </div>
      </div>
    </div>
    <FpEmpty
      v-else
      :description="meeting.status === 'expired' ? '事件记录已随数据清理' : '暂无事件记录'"
      :image-size="72"
    />
  </FpCard>
</template>
