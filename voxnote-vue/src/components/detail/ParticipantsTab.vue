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
        <h2>参会者</h2>
      </div>
      <span class="meeting-count">{{ detail.participants.length }} 人</span>
    </div>

    <template v-if="detail.participants.length">
      <div class="detail-table detail-table--people">
        <div class="detail-table-header">
          <span>成员</span><span>加入</span><span>发言</span><span>字幕段</span><span>音轨</span><span>缺口</span>
        </div>
        <div v-for="person in detail.participants" :key="person.id" class="detail-row">
          <div class="detail-person">
            <UserAvatar size="sm" :name="person.name" :src="person.avatar" :color="person.color" />
            <div>
              <strong>{{ person.name }}</strong>
              <span>{{ person.role }}</span>
            </div>
          </div>
          <span class="mono">{{ fmtDuration(person.joinSec) }}</span>
          <span class="mono">{{ person.speakingSec ? fmtDuration(person.speakingSec) : '—' }}</span>
          <span class="mono">{{ person.segments || '—' }}</span>
          <span class="mono">{{ person.assets || '—' }}</span>
          <FpTag v-if="person.gaps" type="warning" size="sm">{{ person.gaps }} 处</FpTag>
          <span v-else class="text-dim">—</span>
        </div>
      </div>
      <p v-if="meeting.status === 'expired'" class="card-body-note" style="margin-top: 12px">
        录音与逐人数据已清理，仅保留成员名单与入会时间。
      </p>
    </template>
    <FpEmpty
      v-else
      :description="meeting.status === 'scheduled' ? '会议尚未开始，暂无参会记录' : '暂无参会者数据'"
      :image-size="72"
    />
  </FpCard>
</template>
