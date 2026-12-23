<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import OverviewTab from '../components/detail/OverviewTab.vue'
import MinutesTab from '../components/detail/MinutesTab.vue'
import ParticipantsTab from '../components/detail/ParticipantsTab.vue'
import RecordingsTab from '../components/detail/RecordingsTab.vue'
import EventsTab from '../components/detail/EventsTab.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { loadSettings } from '../data/settings'
import { statusMeta, fmtDuration, fmtMeetingNo, inviteUrl, isBookedMeeting } from '../utils/meeting'
import { copyText } from '../utils/clipboard'
import { asrStageLabel } from '../utils/asr'
import { useAsrProgress } from '../composables/useAsrProgress'
import { useMeetingMinutes } from '../composables/useMeetingMinutes'
import { useMeetingDelete } from '../composables/useMeetingDelete'

const route = useRoute()
const router = useRouter()

const meeting = ref(null)
const detail = ref(null)
const loading = ref(true)
const error = ref('')
/* 会后识别任务快照（详情接口返回）：progress / current.stage / current.progress 用于展示实时进度 */
const job = ref(null)
/* 当前设备可用的会后识别模型：undefined = 未查询/不适用，null = 未安装，对象 = 已安装 */
const postModel = ref(undefined)

const tab = ref(route.query.tab === 'minutes' ? 'minutes' : 'overview')
const tabItems = [
  { label: '概览', value: 'overview' },
  { label: '会议纪要', value: 'minutes' },
  { label: '参会者', value: 'participants' },
  { label: '录音资产', value: 'assets' },
  { label: '事件记录', value: 'events' }
]

const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
const isHostRole = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))

/* 本地 AI 会议纪要、章节与议程：轮询、生成、复制导出与章节跳转 */
const {
  minutes,
  minutesStale,
  minutesHasText,
  aiInfo,
  minutesBusy,
  chapters,
  agenda,
  minutesStatus,
  minutesFallback,
  aiModelName,
  canGenerateMinutes,
  resetChapterTries,
  schedulePoll,
  refreshMinutes,
  copyMinutes,
  exportMinutes,
  regenerateMinutes,
  toggleTodo,
  openChapter,
  stopMinutesTimers
} = useMeetingMinutes({ meeting, detail, isHost, router, load })

/* 会后识别进度：SSE 推送与轮询回退 */
const {
  closeAsrStream,
  syncAsrStream,
  refreshPostModel,
  processingPercent,
  processingStageText,
  processingEtaText,
  processingTrackText
} = useAsrProgress({ meeting, detail, job, postModel, isHostRole, load })

const { deleteOpen, deleting, confirmDelete } = useMeetingDelete({ meeting, router })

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
    job.value = data.job || null
    if (data.meeting.status === 'processing') refreshPostModel()
    else postModel.value = undefined
    agenda.value = data.agenda || { items: [], index: -1, startedAtMs: 0 }
    chapters.value = data.chapters || []
    minutes.value = data.minutes || null
    if (!silent) {
      tab.value = route.query.tab === 'minutes' ? 'minutes' : 'overview'
      resetChapterTries()
    }
    activeMeeting.set(data.meeting.id)
    if (['ready', 'partial_ready', 'ended_unexpected', 'expired'].includes(data.meeting.status)) {
      refreshMinutes()
    }
  } catch (e) {
    if (!silent) {
      meeting.value = null
      detail.value = null
      error.value = e.message
    }
  } finally {
    if (!silent) loading.value = false
    syncAsrStream()
    schedulePoll()
  }
}

onUnmounted(() => {
  stopMinutesTimers()
  closeAsrStream()
})

watch(
  () => route.params.id,
  () => {
    closeAsrStream()
    load()
  },
  { immediate: true }
)

watch(
  () => route.query.tab,
  (value) => {
    tab.value = value === 'minutes' ? 'minutes' : 'overview'
  }
)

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
  items.push({ text: isBookedMeeting(m) ? `预约 ${m.startedAt}` : m.startedAt || '—' })
  items.push({ text: m.durationSec ? fmtDuration(m.durationSec) : isBookedMeeting(m) ? '待开始' : '未开始' })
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
    { label: isBookedMeeting(m) ? '预约时间' : '开始时间', value: m.startedAt || '—' },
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
    const current = job.value && job.value.current
    return [
      { label: '当前阶段', value: current ? `${asrStageLabel(current.stage)} ${current.progress}%` : '等待领取任务' },
      { label: '已完成音轨', value: `${m.doneTracks || 0}/${m.totalTracks || 0} 路` },
      { label: '字幕', value: `已生成 ${detail.value.stats.segments} 段` },
      { label: '缺口', value: `${detail.value.stats.gaps} 处` },
      {
        label: '识别模型',
        value: !isHostRole.value
          ? '由主持人设备识别'
          : postModel.value
            ? postModel.value.displayName
            : postModel.value === null
              ? '未安装'
              : '—'
      }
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
      { label: '结束方式', value: '主持人掉线超过 120 秒或达到时长上限' },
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
          后期工作台
        </FpButton>
      </template>
      <template v-else-if="meeting.status === 'ready'">
        <FpButton variant="ghost" @click="router.push(`/meetings/${meeting.id}/timeline`)">
          <Icon name="headphones" :size="16" />后期工作台
        </FpButton>
        <FpButton variant="primary" @click="router.push(`/meetings/${meeting.id}/export`)">
          <Icon name="download" :size="16" />导出
        </FpButton>
      </template>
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

    <OverviewTab
      v-if="tab === 'overview'"
      :meeting="meeting"
      :detail="detail"
      :job="job"
      :post-model="postModel"
      :info-rows="infoRows"
      :status-rows="statusRows"
      :agenda="agenda"
      :is-host-role="isHostRole"
      :processing-percent="processingPercent"
      :processing-stage-text="processingStageText"
      :processing-eta-text="processingEtaText"
      :processing-track-text="processingTrackText"
      @open-events="tab = 'events'"
      @go-settings="router.push('/settings')"
    />

    <MinutesTab
      v-else-if="tab === 'minutes'"
      :meeting="meeting"
      :minutes="minutes"
      :minutes-stale="minutesStale"
      :minutes-has-text="minutesHasText"
      :minutes-busy="minutesBusy"
      :ai-info="aiInfo"
      :chapters="chapters"
      :minutes-status="minutesStatus"
      :minutes-fallback="minutesFallback"
      :ai-model-name="aiModelName"
      :can-generate-minutes="canGenerateMinutes"
      :is-host="isHost"
      @copy="copyMinutes"
      @export="exportMinutes"
      @regenerate="regenerateMinutes"
      @toggle-todo="toggleTodo"
      @open-chapter="openChapter"
    />

    <ParticipantsTab
      v-else-if="tab === 'participants'"
      :meeting="meeting"
      :detail="detail"
    />

    <RecordingsTab
      v-else-if="tab === 'assets'"
      :meeting="meeting"
      :detail="detail"
    />

    <EventsTab v-else :meeting="meeting" :detail="detail" />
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
