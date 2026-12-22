<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { fmtDuration } from '../../utils/meeting'
import { asrStageLabel } from '../../utils/asr'

const props = defineProps({
  meeting: { type: Object, required: true },
  detail: { type: Object, required: true }
})

const router = useRouter()

const assetSummary = computed(() => {
  const list = props.detail ? props.detail.assets : []
  return {
    total: list.length,
    uploaded: list.filter((item) => item.status === 'uploaded').length,
    processing: list.filter((item) => item.status === 'processing').length,
    failed: list.filter((item) => item.status === 'failed').length,
    recording: list.filter((item) => item.status === 'recording').length
  }
})

const recordings = computed(() => (props.detail && props.detail.recordings ? props.detail.recordings : []))

function revealRecording(item) {
  if (window.voxnote && window.voxnote.recording) {
    window.voxnote.recording.reveal(item.path)
    return
  }
  showToast({ message: '浏览器中无法打开本地文件夹', tone: 'warning' })
}

function fmtOffset(ms) {
  return fmtDuration(ms / 1000)
}

function assetStatus(asset) {
  const status = typeof asset === 'string' ? asset : asset.status
  if (status === 'uploaded') return { label: '已识别', type: 'success' }
  if (status === 'processing') {
    const percent = typeof asset === 'object' && asset ? Number(asset.progress) || 0 : 0
    const stage = typeof asset === 'object' && asset ? asset.stage : ''
    if (percent > 0) return { label: `${asrStageLabel(stage)} ${percent}%`, type: 'warning' }
    return { label: '等待识别', type: 'warning' }
  }
  if (status === 'failed') return { label: '识别失败', type: 'danger' }
  return { label: '录制中', type: 'danger' }
}

/* 试听直接进后期工作台，定位到这一段并开始合流试听 */
function replay(asset) {
  const offset = Number(asset.offsetMs) || 0
  const query = { play: '1' }
  if (offset > 0) query.t = Math.round(offset / 100) / 10
  router.push({
    path: `/meetings/${props.meeting.id}/timeline`,
    query
  })
}
</script>

<template>
  <FpCard class="glass-card reveal detail-table-card" :bordered="false" shadow="never">
    <div class="card-head">
      <div>
        <h2>本地录音</h2>
      </div>
      <span class="meeting-count">{{ recordings.length }} 个文件</span>
    </div>

    <div v-if="recordings.length" class="recording-list">
      <div v-for="item in recordings" :key="item.id" class="recording-row">
        <div class="recording-meta">
          <strong>{{ item.fileName }}</strong>
          <span>
            {{ fmtDuration(item.durationSec) }} · {{ Math.max(1, Math.round(item.sizeBytes / 1024)) }} KB
          </span>
        </div>
        <FpButton size="sm" variant="ghost" @click="revealRecording(item)">
          <Icon name="folder" :size="13" />打开所在文件夹
        </FpButton>
      </div>
    </div>
    <FpEmpty v-else description="本场没有本地录音" :image-size="64" />
  </FpCard>

  <FpCard class="glass-card reveal detail-table-card" :bordered="false" shadow="never">
    <div class="card-head">
      <div>
        <h2>录音资产</h2>
        <p>
          共 {{ assetSummary.total }} 段 · 已识别 {{ assetSummary.uploaded }}
          <template v-if="assetSummary.processing">· 识别中 {{ assetSummary.processing }}</template>
          <template v-if="assetSummary.failed">· 识别失败 {{ assetSummary.failed }}</template>
          <template v-if="assetSummary.recording">· 录制中 {{ assetSummary.recording }}</template>
        </p>
      </div>
      <FpTag v-if="detail.stats.gaps" type="warning" size="sm">缺口 {{ detail.stats.gaps }} 处</FpTag>
    </div>

    <template v-if="detail.assets.length">
      <div class="detail-scroll">
        <div class="detail-table detail-table--assets">
          <div class="detail-table-header">
            <span>参会者</span><span>文件</span><span>偏移</span><span>时长</span><span>状态</span><span>操作</span>
          </div>
          <div v-for="asset in detail.assets" :key="asset.id" class="detail-row">
            <div class="detail-person">
              <UserAvatar size="sm" :name="asset.name" :src="asset.avatar" :color="asset.color" />
              <div>
                <strong>{{ asset.name }}</strong>
                <span>片段 {{ asset.part }}</span>
              </div>
            </div>
            <span class="asset-key" :title="asset.key">{{ asset.key }}</span>
            <span class="mono">{{ fmtOffset(asset.offsetMs) }}</span>
            <span class="mono">{{ fmtDuration(asset.durationMs / 1000) }}</span>
            <FpTag :type="assetStatus(asset).type" size="sm">
              {{ assetStatus(asset).label }}
            </FpTag>
            <FpButton size="sm" variant="ghost" @click="replay(asset)">
              <Icon name="play" :size="13" />试听
            </FpButton>
          </div>
        </div>
      </div>
    </template>
    <FpEmpty
      v-else
      :description="meeting.status === 'expired' ? '录音已按保留策略清理' : '会议尚未开始，暂无录音资产'"
      :image-size="72"
    />
  </FpCard>
</template>
