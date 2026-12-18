<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { loadSettings } from '../data/settings'
import { statusMeta, fmtDuration, fmtMeetingNo, inviteUrl } from '../utils/meeting'
import { copyText } from '../utils/clipboard'

const route = useRoute()
const router = useRouter()

const meeting = ref(null)
const detail = ref(null)
const loading = ref(true)
const error = ref('')

const tab = ref('overview')
const tabItems = [
  { label: '概览', value: 'overview' },
  { label: '参会者', value: 'participants' },
  { label: '录音资产', value: 'assets' },
  { label: '事件记录', value: 'events' }
]

let pollTimer = null

/* 会后识别在主持人设备上跑，详情页在 processing 时每 3 秒静默刷新一次进度 */
function schedulePoll() {
  window.clearTimeout(pollTimer)
  if (meeting.value && meeting.value.status === 'processing') {
    pollTimer = window.setTimeout(() => load(true), 3000)
  }
}

async function load(silent = false) {
  if (!silent) loading.value = true
  error.value = ''
  try {
    let data
    try {
      data = await API.fetchMeetingDetail(route.params.id)
    } catch (err) {
      /* 会议在别的设备创建、本机还没镜像时，先同步一次再读 */
      if (err.code !== 40401 || silent) throw err
      await API.fetchMeeting(route.params.id)
      data = await API.fetchMeetingDetail(route.params.id)
    }
    meeting.value = data.meeting
    detail.value = data
    if (!silent) tab.value = 'overview'
    activeMeeting.set(data.meeting.id)
  } catch (e) {
    if (!silent) {
      meeting.value = null
      detail.value = null
      error.value = e.message
    }
  } finally {
    if (!silent) loading.value = false
    schedulePoll()
  }
}

onUnmounted(() => window.clearTimeout(pollTimer))

watch(() => route.params.id, () => load(), { immediate: true })

const rerunning = ref(false)

/* 识别有音轨失败时，主持人可以在详情页直接重排一轮 */
async function retryAsr() {
  if (rerunning.value || !meeting.value) return
  rerunning.value = true
  try {
    const data = await API.rerunAsr(meeting.value.id)
    showToast({ message: `已重新排队：${data.queued} 路音轨`, tone: 'success' })
    await load(true)
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    rerunning.value = false
  }
}

const headerMeta = computed(() => {
  const m = meeting.value
  if (!m) return []
  const items = []
  if (m.meetingNo) items.push({ text: `会议号 ${fmtMeetingNo(m.meetingNo)}`, mono: true })
  items.push({ text: m.startedAt || '—' })
  items.push({ text: m.durationSec ? fmtDuration(m.durationSec) : '未开始' })
  items.push({ text: `${m.participants || 0} 人` })
  items.push({ text: m.role === 'host' ? '我主持' : '我参与' })
  return items
})

/* 保留策略来自设置页：录音与文字稿按 retention 天，导出按 exportRetention 天 */
const retentionText = computed(() => {
  const m = meeting.value
  if (!m) return '—'
  const prefs = loadSettings()
  const exportDays = Number(prefs.exportRetention) || 7
  if (m.status === 'expired') return '已到期清理'
  if (prefs.retention === 'forever') return `录音与原文永久保留 · 导出 ${exportDays} 天`

  const days = Number(prefs.retention) || 90
  const base = m.startedMs || m.expiresAt || 0
  const head = `录音与原文 ${days} 天 · 导出 ${exportDays} 天`
  if (!base) return head
  /* 开始时间 + 保留天数就是预计清理日期 */
  const until = new Date(Number(base) + days * 24 * 60 * 60 * 1000)
  const month = String(until.getMonth() + 1).padStart(2, '0')
  const day = String(until.getDate()).padStart(2, '0')
  return `${head} · 约 ${until.getFullYear()}-${month}-${day} 清理`
})

const infoRows = computed(() => {
  const m = meeting.value
  if (!m) return []
  return [
    { label: '会议号', value: fmtMeetingNo(m.meetingNo) || '—', mono: true },
    { label: '会议 ID', value: m.id, mono: true },
    { label: '主持人', value: (m.members && m.members[0]) || '—' },
    { label: '开始时间', value: m.startedAt || '—' },
    { label: '会议时长', value: m.durationSec ? fmtDuration(m.durationSec) : '—' },
    { label: '语言', value: m.languages || '中文（普通话）' },
    { label: '录音', value: m.recording === false ? '未开启' : '逐人分轨' },
    { label: '保留策略', value: retentionText.value }
  ]
})

const statusRows = computed(() => {
  const m = meeting.value
  if (!m) return []
  if (m.status === 'live') {
    return [
      { label: '录音状态', value: '录制中' },
      { label: '实时字幕', value: m.captions === false ? '未开启' : '识别中' },
      { label: '已录制', value: fmtDuration(m.durationSec) },
      { label: '活跃音轨', value: `${detail.value.assets.length} 路` }
    ]
  }
  if (m.status === 'processing') {
    return [
      { label: '当前阶段', value: '会后重识别' },
      { label: '已完成音轨', value: `${m.doneTracks || 0}/${m.totalTracks || 0} 路` },
      { label: '字幕', value: `已生成 ${detail.value.stats.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'partial_ready') {
    return [
      { label: '后处理', value: '部分完成' },
      { label: '识别失败', value: `${m.tracksFailed || 0}/${m.totalTracks || 0} 路` },
      { label: '字幕段', value: `${m.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'ended_unexpected') {
    return [
      { label: '结束方式', value: '主持人掉线或达到时长上限' },
      { label: '后处理', value: '可重新发起识别' },
      { label: '字幕段', value: `${m.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'ready') {
    return [
      { label: '后处理', value: '已完成' },
      { label: '识别方式', value: '主持人设备本机识别' },
      { label: '字幕段', value: `${m.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` }
    ]
  }
  if (m.status === 'scheduled') {
    return [
      { label: '会议状态', value: '尚未开始' },
      { label: '邀请链接', value: '24 小时内有效' },
      { label: '录音', value: m.recording === false ? '未开启' : '开启' },
      { label: '实时字幕', value: m.captions === false ? '未开启' : '开启' }
    ]
  }
  return [
    { label: '数据状态', value: '录音与文字稿已清理' },
    { label: '保留内容', value: '仅会议标题与时间' },
    { label: '缺口', value: '不可追溯' },
    { label: '处理', value: '无需处理' }
  ]
})

const assetSummary = computed(() => {
  const list = detail.value ? detail.value.assets : []
  return {
    total: list.length,
    uploaded: list.filter((item) => item.status === 'uploaded').length,
    processing: list.filter((item) => item.status === 'processing').length,
    failed: list.filter((item) => item.status === 'failed').length,
    recording: list.filter((item) => item.status === 'recording').length
  }
})

const recordings = computed(() => (detail.value && detail.value.recordings ? detail.value.recordings : []))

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

function assetStatus(status) {
  if (status === 'uploaded') return { label: '已识别', type: 'success' }
  if (status === 'processing') return { label: '识别中', type: 'warning' }
  if (status === 'failed') return { label: '识别失败', type: 'danger' }
  return { label: '录制中', type: 'danger' }
}

async function copyInvite() {
  const m = meeting.value
  if (!m) return
  const link = inviteUrl(m.inviteCode || m.id)
  const ok = await copyText(link)
  showToast(
    ok
      ? { message: '邀请链接已复制', tone: 'success' }
      : { message: '复制失败，请手动复制邀请链接', tone: 'error' }
  )
}

/* 试听直接进合流回放，并定位到这一段在时间轴上的位置 */
function replay(asset) {
  const offset = Number(asset.offsetMs) || 0
  router.push({
    path: `/meetings/${meeting.value.id}/replay`,
    query: offset > 0 ? { t: Math.round(offset / 100) / 10 } : {}
  })
}

const deleteOpen = ref(false)
const deleting = ref(false)

async function confirmDelete() {
  if (deleting.value || !meeting.value) return
  deleting.value = true
  try {
    await API.deleteMeeting(meeting.value.id)
    activeMeeting.set('')
    deleteOpen.value = false
    showToast({ message: '会议已删除', tone: 'success' })
    router.replace('/')
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <RouterLink to="/" class="back-link">
    <Icon name="chevron-left" :size="14" />全部会议
  </RouterLink>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在加载会议详情…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>会议详情加载失败</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push('/')">返回列表</FpButton>
    </div>
  </div>

  <PageHeader
    v-if="meeting"
    eyebrow="MEETING · 详情"
    :title="meeting.title"
    :meta="headerMeta"
  >
    <template #actions>
      <FpTag :type="statusMeta(meeting.status).type || undefined" size="md">
        {{ statusMeta(meeting.status).label }}
      </FpTag>
      <FpButton
        v-if="meeting.status === 'live'"
        variant="primary"
        @click="router.push(`/prejoin/${meeting.id}`)"
      >
        回到会议
      </FpButton>
      <template v-else-if="meeting.status === 'scheduled'">
        <FpButton variant="glass" @click="copyInvite">
          <Icon name="link" :size="16" />复制邀请
        </FpButton>
        <FpButton variant="primary" @click="router.push(`/prejoin/${meeting.id}`)">加入会议</FpButton>
      </template>
      <template v-else-if="meeting.status === 'processing'">
        <FpButton variant="glass" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          查看进度
        </FpButton>
      </template>
      <template v-else-if="meeting.status === 'partial_ready' || meeting.status === 'ended_unexpected'">
        <FpButton variant="glass" :loading="rerunning" @click="retryAsr">重新识别</FpButton>
        <FpButton variant="ghost" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          时间轴校对
        </FpButton>
      </template>
      <template v-else-if="meeting.status === 'ready'">
        <FpButton variant="ghost" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          时间轴校对
        </FpButton>
        <FpButton variant="primary" @click="router.push(`/meetings/${meeting.id}/export`)">
          <Icon name="download" :size="16" />导出
        </FpButton>
      </template>
      <FpButton
        v-if="detail && detail.assets.length && ['ready', 'partial_ready', 'ended_unexpected'].includes(meeting.status)"
        variant="glass"
        @click="router.push(`/meetings/${meeting.id}/replay`)"
      >
        <Icon name="headphones" :size="16" />合流回放
      </FpButton>
      <FpButton
        v-if="meeting.status !== 'live'"
        variant="ghost"
        class="delete-btn"
        @click="deleteOpen = true"
      >
        <Icon name="trash" :size="16" />删除
      </FpButton>
    </template>
  </PageHeader>

  <template v-if="meeting && detail">
    <div class="detail-stats reveal">
      <div class="stat">
        <span>会议时长</span>
        <strong>{{ meeting.durationSec ? fmtDuration(meeting.durationSec) : '—' }}</strong>
      </div>
      <div class="stat">
        <span>参会者</span>
        <strong>{{ detail.participants.length || 0 }}<em>人</em></strong>
      </div>
      <div class="stat">
        <span>音轨资产</span>
        <strong>{{ detail.assets.length || '—' }}<em v-if="detail.assets.length">段</em></strong>
      </div>
      <div class="stat">
        <span>字幕段</span>
        <strong>{{ detail.stats.segments || '—' }}<em v-if="detail.stats.segments">段</em></strong>
      </div>
      <div class="stat" :class="{ hot: detail.stats.gaps > 0 }">
        <span>录音缺口</span>
        <strong>{{ detail.stats.gaps }}<em>处</em></strong>
      </div>
    </div>

    <div class="detail-toolbar reveal">
      <FpSegmented v-model="tab" :items="tabItems" size="sm" />
      <div class="spacer" />
      <span class="meeting-count">
        {{ meeting.status === 'expired' ? '数据已按保留策略清理' : '数据来自逐人音轨与会后识别' }}
      </span>
    </div>

    <div v-if="tab === 'overview'" class="detail-grid">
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

        <div v-if="meeting.status === 'processing'" class="detail-progress">
          <FpProgress :value="meeting.progress" :stroke-width="6" :show-info="false" />
          <span>{{ meeting.doneTracks }}/{{ meeting.totalTracks }} 路音轨</span>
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
          <FpButton size="sm" variant="glass" @click="tab = 'events'">查看事件</FpButton>
        </div>
      </FpCard>
    </div>

    <FpCard
      v-else-if="tab === 'participants'"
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
              <div class="avatar sm" :style="{ '--c': person.color }">{{ person.name.charAt(0) }}</div>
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

    <template v-else-if="tab === 'assets'">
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
                <div class="avatar sm" :style="{ '--c': asset.color }">{{ asset.name.charAt(0) }}</div>
                <div>
                  <strong>{{ asset.name }}</strong>
                  <span>片段 {{ asset.part }}</span>
                </div>
              </div>
              <span class="asset-key" :title="asset.key">{{ asset.key }}</span>
              <span class="mono">{{ fmtOffset(asset.offsetMs) }}</span>
              <span class="mono">{{ fmtDuration(asset.durationMs / 1000) }}</span>
              <FpTag :type="assetStatus(asset.status).type" size="sm">
                {{ assetStatus(asset.status).label }}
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

    <FpCard
      v-else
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

  <FpModal v-model:visible="deleteOpen" title="删除会议">
    <template #header>
      <h3 class="modal-title">删除这场会议？</h3>
    </template>
    <p class="modal-note">会议号、参会记录与字幕都会被清除，无法恢复。</p>
    <template #footer>
      <FpButton variant="ghost" @click="deleteOpen = false">取消</FpButton>
      <FpButton variant="danger" :loading="deleting" @click="confirmDelete">删除</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.delete-btn { color: var(--color-text-secondary); }
.delete-btn:hover { color: var(--color-danger); }
</style>
