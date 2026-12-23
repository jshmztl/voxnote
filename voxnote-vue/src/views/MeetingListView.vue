<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting, armedMeeting } from '../data/session'
import { displayName } from '../data/auth'
import { loadSettings } from '../data/settings'
import {
  statusMeta,
  fmtDuration,
  fmtMeetingNo,
  avatarColor,
  inviteUrl,
  isBookedMeeting,
  toDateTimeValue,
  parseDateTimeValue
} from '../utils/meeting'
import { copyText } from '../utils/clipboard'

const route = useRoute()
const router = useRouter()

const meetings = ref([])
const loading = ref(true)
const error = ref('')
const tab = ref('all')
const query = ref('')
const startOpen = ref(false)
const starting = ref(false)
const joining = ref(false)
const joinInput = ref('')
const joinActionEl = ref(null)
const liveElapsed = ref(0)
const form = reactive({ title: '', recording: true, captions: true, mode: 'now', scheduledAt: '' })
const startModes = [
  { label: '立即开始', value: 'now' },
  { label: '预约会议', value: 'schedule' }
]
/* 主持人删除最近会议记录（进行中的会议不可删除） */
const deleteOpen = ref(false)
const deleting = ref(false)
const deleteTarget = ref(null)
/* 修改预约时间 */
const rescheduleOpen = ref(false)
const rescheduling = ref(false)
const rescheduleTarget = ref(null)
const rescheduleValue = ref('')
/* 会议议程：最多 10 条，时长默认 10 分钟（服务端范围 1–120） */
const agendaDraft = ref([])

function addAgendaItem() {
  if (agendaDraft.value.length >= 10) return
  agendaDraft.value.push({ title: '', durationMin: 10 })
}

function removeAgendaItem(index) {
  agendaDraft.value.splice(index, 1)
}

const tabs = [
  { label: '全部', value: 'all' },
  { label: '我主持', value: 'host' },
  { label: '我参与', value: 'member' }
]

const filtered = computed(() =>
  meetings.value.filter((item) => {
    if (tab.value === 'host' && item.role !== 'host') return false
    if (tab.value === 'member' && item.role !== 'member') return false
    const keyword = query.value.trim()
    if (keyword && !item.title.includes(keyword) && !String(item.meetingNo || '').includes(keyword)) return false
    return true
  })
)

const liveMeeting = computed(() => meetings.value.find((item) => item.status === 'live'))

/* 跨会议字幕搜索：输入即查（300ms 防抖），只返回当前账号可见且未过期的会议 */
const searchResults = ref([])
const searchTotal = ref(0)
const searching = ref(false)
const searchError = ref('')
let searchTimer = null
let searchSeq = 0

watch(query, (value) => {
  const keyword = String(value || '').trim()
  window.clearTimeout(searchTimer)
  /* 每次输入变化立刻换序号：旧请求晚到也不会覆盖新关键词的结果 */
  const seq = ++searchSeq
  if (!keyword) {
    searchResults.value = []
    searchTotal.value = 0
    searching.value = false
    searchError.value = ''
    return
  }
  searching.value = true
  searchError.value = ''
  searchTimer = window.setTimeout(async () => {
    try {
      const data = await API.searchSegments(keyword, 20)
      if (seq !== searchSeq) return
      searchResults.value = (data && data.items) || []
      searchTotal.value = (data && data.total) || 0
    } catch (e) {
      if (seq !== searchSeq) return
      searchResults.value = []
      searchTotal.value = 0
      searchError.value = e.message || '搜索失败'
    } finally {
      if (seq === searchSeq) searching.value = false
    }
  }, 300)
})

/* 关键词高亮：按命中词切分，模板里用 <mark> 标出 */
function highlightParts(text, keyword) {
  const source = String(text || '')
  const kw = String(keyword || '')
  if (!kw) return [{ text: source, hit: false }]
  const parts = []
  const lower = source.toLowerCase()
  const target = kw.toLowerCase()
  let from = 0
  while (from < source.length) {
    const at = lower.indexOf(target, from)
    if (at < 0) break
    if (at > from) parts.push({ text: source.slice(from, at), hit: false })
    parts.push({ text: source.slice(at, at + kw.length), hit: true })
    from = at + kw.length
  }
  if (from < source.length) parts.push({ text: source.slice(from), hit: false })
  return parts.length ? parts : [{ text: source, hit: false }]
}

/* 点击搜索结果：跳到时间轴并选中该段，同时带上定位时间 */
function openSearchHit(hit) {
  router.push({
    path: `/meetings/${hit.meetingId}/timeline`,
    query: { segment: hit.segmentId, t: String(Math.floor((hit.startMs || 0) / 1000)) }
  })
}

function memberColor(name) {
  return avatarColor(name)
}

/* 会议成员 + 最新头像（服务端从 users 表实时关联，用户换头像后历史会议头像同步更新） */
function memberList(meeting) {
  const names = Array.isArray(meeting.members) ? meeting.members : []
  const profiles = Array.isArray(meeting.memberProfiles) ? meeting.memberProfiles : []
  return names.map((name, index) => {
    const profile = profiles[index] || {}
    return {
      key: `${profile.id || name}-${index}`,
      name,
      avatar: profile.avatar || ''
    }
  })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    meetings.value = await API.fetchMeetings()
    const live = meetings.value.find((item) => item.status === 'live')
    /* 进行中会议的时长以服务端 started_ms 计算的结果为准，本地只做递增，不回退 */
    liveElapsed.value = live ? Math.max(liveElapsed.value, live.durationSec || 0) : 0
  } catch (e) {
    error.value = e.message
    meetings.value = []
  } finally {
    loading.value = false
  }
}

/* 统一入会入口：默认先到会前预览，设置里关掉预览则直接进房间 */
function enterMeeting(id) {
  activeMeeting.set(id)
  if (loadSettings().prejoinPreview === false) {
    armedMeeting.arm(id)
    router.push(`/room/${id}`)
    return
  }
  router.push(`/prejoin/${id}`)
}

function defaultScheduleValue() {
  const date = new Date(Date.now() + 60 * 60 * 1000)
  date.setMinutes(0, 0, 0)
  if (date.getTime() <= Date.now() + 60 * 1000) date.setHours(date.getHours() + 1)
  return toDateTimeValue(date.getTime())
}

function openStart() {
  const prefs = loadSettings()
  form.title = ''
  form.recording = prefs.defaultRecording !== false
  form.captions = prefs.defaultCaptions !== false
  form.mode = 'now'
  form.scheduledAt = defaultScheduleValue()
  agendaDraft.value = []
  startOpen.value = true
}

watch(
  () => route.query.action,
  async (action) => {
    if (!action) return
    await nextTick()
    if (action === 'start') openStart()
    if (action === 'join') {
      const input = joinActionEl.value && joinActionEl.value.querySelector('input')
      if (input) {
        input.focus()
        input.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }
    const query = { ...route.query }
    delete query.action
    router.replace({ name: 'meetings', query })
  },
  { immediate: true }
)

async function startMeeting() {
  if (starting.value) return
  const scheduledAtMs = form.mode === 'schedule' ? parseDateTimeValue(form.scheduledAt) : 0
  if (form.mode === 'schedule') {
    if (!scheduledAtMs) {
      showToast({ message: '请选择预约日期与时间', tone: 'warning' })
      return
    }
    if (scheduledAtMs <= Date.now() + 30 * 1000) {
      showToast({ message: '预约时间需晚于当前时间', tone: 'warning' })
      return
    }
  }
  starting.value = true
  try {
    const agenda = agendaDraft.value
      .map((item) => ({
        title: String(item.title || '').trim().slice(0, 30),
        durationMin: Math.min(120, Math.max(1, Math.round(Number(item.durationMin) || 10)))
      }))
      .filter((item) => item.title)
    const data = await API.createMeeting({
      title: form.title.trim(),
      recording: form.recording,
      captions: form.captions,
      agenda,
      scheduledAtMs: scheduledAtMs || undefined
    })
    startOpen.value = false
    if (form.mode === 'schedule') {
      showToast({ message: `会议已预约，会议号 ${fmtMeetingNo(data.meetingNo)}`, tone: 'success' })
      await load()
    } else {
      showToast({ message: `会议已创建，会议号 ${fmtMeetingNo(data.meetingNo)}`, tone: 'success' })
      enterMeeting(data.meetingId)
    }
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    starting.value = false
  }
}

function openReschedule(meeting) {
  if (!meeting || meeting.role !== 'host' || !isBookedMeeting(meeting)) return
  rescheduleTarget.value = meeting
  rescheduleValue.value = toDateTimeValue(meeting.scheduledMs)
  rescheduleOpen.value = true
}

async function confirmReschedule() {
  if (rescheduling.value || !rescheduleTarget.value) return
  const scheduledAtMs = parseDateTimeValue(rescheduleValue.value)
  if (!scheduledAtMs) {
    showToast({ message: '请选择预约日期与时间', tone: 'warning' })
    return
  }
  if (scheduledAtMs <= Date.now() + 30 * 1000) {
    showToast({ message: '预约时间需晚于当前时间', tone: 'warning' })
    return
  }
  rescheduling.value = true
  try {
    const data = await API.rescheduleMeeting(rescheduleTarget.value.id, scheduledAtMs)
    const updated = data && data.meeting
    if (updated) {
      meetings.value = meetings.value.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
    }
    rescheduleOpen.value = false
    rescheduleTarget.value = null
    showToast({ message: '预约时间已更新', tone: 'success' })
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    rescheduling.value = false
  }
}

async function joinMeeting() {
  const code = joinInput.value.trim()
  if (!code) {
    showToast({ message: '请输入会议号或粘贴邀请链接', tone: 'warning' })
    return
  }
  joining.value = true
  try {
    const data = await API.joinMeeting(code)
    joinInput.value = ''
    showToast({ message: `已找到「${data.meeting.title}」，请确认设备后加入`, tone: 'success' })
    enterMeeting(data.meetingId)
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    joining.value = false
  }
}

function askDelete(meeting) {
  if (!meeting || meeting.role !== 'host' || meeting.status === 'live') return
  deleteTarget.value = meeting
  deleteOpen.value = true
}

async function confirmDelete() {
  if (deleting.value || !deleteTarget.value) return
  deleting.value = true
  const target = deleteTarget.value
  try {
    await API.deleteMeeting(target.id)
    meetings.value = meetings.value.filter((item) => item.id !== target.id)
    if (activeMeeting.get() === target.id) activeMeeting.set('')
    deleteOpen.value = false
    deleteTarget.value = null
    showToast({ message: '会议记录已删除', tone: 'success' })
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    deleting.value = false
  }
}

async function copyInvite(meeting) {
  const link = inviteUrl(meeting.inviteCode || meeting.id)
  const ok = await copyText(link)
  showToast(
    ok
      ? { message: '邀请链接已复制', tone: 'success' }
      : { message: '复制失败，请手动复制邀请链接', tone: 'error' }
  )
}

function openMeeting(meeting) {
  if (meeting.status === 'live') {
    enterMeeting(meeting.id)
    return
  }
  activeMeeting.set(meeting.id)
  if (meeting.status === 'expired') {
    showToast({ message: '该会议的录音已到期清理', tone: 'warning' })
  }
  router.push(`/meetings/${meeting.id}`)
}

let timer = null
onMounted(() => {
  load()
  timer = setInterval(() => {
    if (liveMeeting.value) liveElapsed.value += 1
  }, 1000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  window.clearTimeout(searchTimer)
})
</script>

<template>
  <div class="meeting-page">
    <PageHeader
      eyebrow="工作空间"
      title="会议"
    />

  <div class="home-hero reveal">
    <FpCard class="glass-card hero-card" :bordered="false" shadow="never">
      <div class="hero-head">
        <span class="hero-ico"><Icon name="link" :size="18" /></span>
        <div class="hero-title">
          <h2>加入会议</h2>
        </div>
      </div>
      <div ref="joinActionEl" class="hero-action">
        <FpInput
          v-model="joinInput"
          placeholder="会议号 / 邀请链接"
          size="lg"
          @keyup.enter="joinMeeting"
        />
        <FpButton variant="primary" size="lg" :loading="joining" @click="joinMeeting">
          {{ joining ? '查找中…' : '加入' }}
        </FpButton>
      </div>
    </FpCard>

    <FpCard class="glass-card hero-card" :bordered="false" shadow="never">
      <div class="hero-head">
        <span class="hero-ico accent"><Icon name="video" :size="18" /></span>
        <div class="hero-title">
          <h2>发起会议</h2>
        </div>
      </div>
      <div class="hero-action">
        <FpButton variant="primary" size="lg" class="hero-block" @click="openStart">
          <Icon name="plus" :size="16" />发起会议
        </FpButton>
      </div>
    </FpCard>
  </div>

  <div class="section-head reveal">
    <h2>最近会议</h2>
    <span class="section-sub">共 {{ filtered.length }} 场</span>
  </div>

  <div class="meeting-toolbar reveal">
    <FpSegmented v-model="tab" :items="tabs" size="sm" />
    <div class="search-wrap">
      <span class="ico-slot"><Icon name="search" :size="15" /></span>
      <FpInput v-model="query" class="search-input" placeholder="搜索标题、会议号或字幕内容" size="sm" />
    </div>
    <div class="spacer" />
  </div>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在从服务端加载会议…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>会议列表加载失败</strong>
    <span>{{ error }}</span>
    <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
  </div>

  <div v-else class="meeting-list">
    <FpCard
      v-if="query.trim()"
      class="glass-card search-results reveal"
      :bordered="false"
      shadow="never"
    >
      <div class="search-head">
        <h2>字幕搜索</h2>
        <span class="section-sub">
          {{ searching ? '搜索中…' : searchError ? '搜索失败' : `命中 ${searchTotal} 段` }}
        </span>
      </div>
      <p v-if="searchError" class="search-error">{{ searchError }}</p>
      <div v-else-if="!searching && !searchResults.length" class="search-empty">
        没有匹配「{{ query.trim() }}」的字幕
      </div>
      <div v-else class="search-list">
        <button
          v-for="hit in searchResults"
          :key="hit.segmentId"
          type="button"
          class="search-hit"
          @click="openSearchHit(hit)"
        >
          <span class="hit-time mono">{{ fmtDuration(Math.round(hit.startMs / 1000)) }}</span>
          <span class="hit-main">
            <strong>{{ hit.meetingTitle }} · {{ hit.speakerName }}</strong>
            <span class="hit-text">
              <template v-for="(part, pi) in highlightParts(hit.text, query.trim())" :key="pi">
                <mark v-if="part.hit">{{ part.text }}</mark>
                <template v-else>{{ part.text }}</template>
              </template>
            </span>
          </span>
          <Icon name="chevron-right" :size="14" />
        </button>
      </div>
    </FpCard>

    <FpCard
      v-for="(meeting, index) in filtered"
      :key="meeting.id"
      class="glass-card meeting-card reveal"
      :bordered="false"
      shadow="never"
      :style="{ animationDelay: `${index * 0.04}s` }"
    >
      <div class="meeting-row">
        <div class="meeting-date" :class="{ live: meeting.status === 'live' }">
          <strong>{{ meeting.day }}</strong>
          <span>{{ meeting.month }}</span>
        </div>

        <div class="meeting-main">
          <div class="meeting-title">
            <RouterLink :to="`/meetings/${meeting.id}`" class="meeting-link">{{ meeting.title }}</RouterLink>
            <FpTag :type="statusMeta(meeting.status).type || undefined" size="sm">
              <span v-if="meeting.status === 'live'" class="live-dot" />{{ statusMeta(meeting.status).label }}
            </FpTag>
            <span class="meeting-role">{{ meeting.role === 'host' ? '我主持' : '我参与' }}</span>
          </div>

          <div class="meeting-meta">
            <span v-if="meeting.meetingNo" class="meta-item mono">会议号 {{ fmtMeetingNo(meeting.meetingNo) }}</span>
            <span class="meta-item">
              <Icon name="calendar" :size="13" />{{ meeting.status === 'scheduled' && meeting.scheduledMs ? `预约 ${meeting.startedAt}` : meeting.startedAt }}
            </span>
            <span v-if="meeting.durationSec" class="meta-item"><Icon name="clock" :size="13" />{{ fmtDuration(meeting.durationSec) }}</span>
            <span class="meta-item"><Icon name="users" :size="13" />{{ meeting.participants }} 人</span>
            <span v-if="meeting.segments" class="meta-item">{{ meeting.segments }} 段字幕</span>
            <span v-if="meeting.status === 'live'" class="meta-item live-text">
              进行中 {{ fmtDuration(liveElapsed) }}
            </span>
          </div>

          <div class="meeting-avatars">
            <div class="avatar-stack">
              <UserAvatar
                v-for="(member, memberIndex) in memberList(meeting).slice(0, 4)"
                :key="member.key"
                size="sm"
                :name="member.name"
                :src="member.avatar"
                :color="memberColor(member.name)"
                :style="{ zIndex: 10 - memberIndex }"
              />
              <span v-if="meeting.members.length > 4" class="avatar sm avatar-more">
                +{{ meeting.members.length - 4 }}
              </span>
            </div>
            <span class="member-count">
              {{ meeting.status === 'scheduled' ? '等待开始' : `${meeting.participants} 人已参与` }}
            </span>
          </div>

          <div v-if="meeting.status === 'processing'" class="meeting-progress">
            <FpProgress :value="meeting.progress" :show-info="false" :stroke-width="4" />
            <span>会后识别 {{ meeting.doneTracks }}/{{ meeting.totalTracks }} 路</span>
          </div>

          <div v-if="meeting.status === 'expired'" class="meeting-note">
            录音与文字稿已按 90 天策略清理，仅保留会议标题。
          </div>
        </div>

        <div class="meeting-actions">
          <FpButton
            v-if="meeting.status === 'live'"
            variant="primary"
            size="sm"
            @click="openMeeting(meeting)"
          >
            {{ meeting.role === 'host' ? '回到会议' : '加入会议' }}
          </FpButton>
          <template v-else-if="meeting.status === 'scheduled'">
            <FpButton variant="primary" size="sm" @click="enterMeeting(meeting.id)">
              {{ meeting.role === 'host' ? '开始' : '加入' }}
            </FpButton>
            <FpButton variant="glass" size="sm" @click="copyInvite(meeting)">
              <Icon name="link" :size="14" />邀请
            </FpButton>
            <FpButton
              v-if="meeting.role === 'host' && isBookedMeeting(meeting)"
              variant="ghost"
              size="sm"
              @click="openReschedule(meeting)"
            >
              <Icon name="clock" :size="14" />改期
            </FpButton>
          </template>
          <FpButton
            v-else-if="meeting.status === 'processing'"
            variant="glass"
            size="sm"
            @click="openMeeting(meeting)"
          >
            查看详情
          </FpButton>
          <FpButton
            v-else-if="meeting.status === 'ready' || meeting.status === 'partial_ready' || meeting.status === 'ended_unexpected'"
            variant="glass"
            size="sm"
            @click="openMeeting(meeting)"
          >
            查看详情
          </FpButton>
          <FpButton v-else variant="ghost" size="sm" :disabled="true">不可用</FpButton>
          <FpButton
            v-if="meeting.role === 'host' && meeting.status !== 'live'"
            variant="ghost"
            size="sm"
            class="meeting-delete"
            :aria-label="`删除会议：${meeting.title}`"
            @click="askDelete(meeting)"
          >
            <Icon name="trash" :size="14" />删除
          </FpButton>
        </div>
      </div>
    </FpCard>

    <FpCard v-if="!filtered.length && !query.trim()" class="glass-card" :bordered="false" shadow="never">
      <FpEmpty description="还没有会议，发起一场或输入会议号加入" :image-size="72" />
      <div style="text-align: center; padding-bottom: 8px">
        <FpButton variant="primary" size="sm" @click="openStart">发起会议</FpButton>
      </div>
    </FpCard>
  </div>

  <FpModal v-model:visible="startOpen" title="发起会议">
    <template #header>
      <h3 class="modal-title">发起会议</h3>
    </template>
    <div class="label">会议主题</div>
    <FpInput v-model="form.title" :placeholder="`${displayName()}的会议`" />
    <div class="label schedule-mode-label">会议方式</div>
    <FpSegmented v-model="form.mode" :items="startModes" size="sm" />
    <div v-if="form.mode === 'schedule'" class="schedule-field">
      <div class="label">预约时间</div>
      <FpDatePicker v-model="form.scheduledAt" type="datetime" placeholder="选择预约日期与时间" />
      <p class="tiny agenda-hint">创建后会以待开始保留在最近会议中，可随时开始，也可以之后改期</p>
    </div>
    <div class="toggle-row">
      <div>
        <div class="t-label">开启本地录音</div>
      </div>
      <FpSwitch v-model="form.recording" size="sm" />
    </div>
    <div class="toggle-row">
      <div>
        <div class="t-label">实时字幕</div>
      </div>
      <FpSwitch v-model="form.captions" size="sm" />
    </div>

    <div class="divider" />
    <div class="agenda-editor-head">
      <span class="label">会议议程（可选）</span>
      <button
        type="button"
        class="agenda-add"
        :disabled="agendaDraft.length >= 10"
        @click="addAgendaItem"
      >
        <Icon name="plus" :size="13" />添加议题
      </button>
    </div>
    <div v-if="agendaDraft.length" class="agenda-editor">
      <div v-for="(item, index) in agendaDraft" :key="index" class="agenda-row">
        <span class="agenda-no mono">{{ index + 1 }}</span>
        <FpInput v-model="item.title" placeholder="议题名称（30 字内）" size="sm" />
        <span class="agenda-min">
          <FpInput v-model.number="item.durationMin" type="number" size="sm" aria-label="预计时长（分钟）" />
          <span class="tiny">分钟</span>
        </span>
        <button type="button" class="agenda-remove" aria-label="移除议题" @click="removeAgendaItem(index)">
          <Icon name="x" :size="14" />
        </button>
      </div>
    </div>
    <p v-else class="tiny agenda-hint">添加后可在会中看到当前议题倒计时，主持人可切换议题</p>

    <template #footer>
      <FpButton variant="ghost" @click="startOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="starting" @click="startMeeting">
        {{ starting ? '创建中…' : form.mode === 'schedule' ? '预约会议' : '进入会前预览' }}
      </FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="rescheduleOpen" title="修改预约时间">
    <template #header>
      <h3 class="modal-title">修改预约时间</h3>
    </template>
    <p class="modal-note">
      「{{ rescheduleTarget ? rescheduleTarget.title : '' }}」当前预约：{{ rescheduleTarget ? rescheduleTarget.startedAt : '—' }}
    </p>
    <div class="label">新的预约时间</div>
    <FpDatePicker v-model="rescheduleValue" type="datetime" placeholder="选择预约日期与时间" />
    <template #footer>
      <FpButton variant="ghost" @click="rescheduleOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="rescheduling" @click="confirmReschedule">保存预约时间</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="deleteOpen" title="删除会议">
    <template #header>
      <h3 class="modal-title">删除这场会议？</h3>
    </template>
    <p class="modal-note">
      「{{ deleteTarget ? deleteTarget.title : '' }}」的会议号、录音、字幕与参会记录都会被清除，无法恢复。
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="deleteOpen = false">取消</FpButton>
      <FpButton variant="danger" :loading="deleting" @click="confirmDelete">删除</FpButton>
    </template>
  </FpModal>
  </div>
</template>

<style scoped>
.search-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.search-head h2 { font-size: var(--text-base); font-weight: 600; }
.search-empty, .search-error { padding: 10px 0 4px; font-size: var(--text-sm); color: var(--color-text-tertiary); }
.search-error { color: var(--color-danger, #ff375f); }
.search-list { display: flex; flex-direction: column; }
.search-hit {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 11px 0;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.search-hit:last-child { border-bottom: 0; }
.search-hit:hover .hit-text { color: var(--color-text-primary); }
.search-hit .hit-time {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: var(--r-pill);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-xs);
  margin-top: 1px;
}
.hit-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.hit-main strong { font-size: var(--text-sm); font-weight: 600; }
.hit-text {
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--color-text-secondary);
  word-break: break-word;
}
.hit-text mark {
  background: rgba(255, 204, 0, 0.32);
  color: inherit;
  border-radius: 3px;
  padding: 0 1px;
}
.agenda-editor-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.agenda-add {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-sm);
  cursor: pointer;
  padding: 2px 4px;
}
.agenda-add:disabled { opacity: 0.4; cursor: not-allowed; }
.agenda-editor { display: flex; flex-direction: column; gap: 8px; max-height: 200px; overflow-y: auto; }
.agenda-row { display: flex; align-items: center; gap: 8px; }
.agenda-no {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-xs);
}
.agenda-row > .input, .agenda-row > .fp-input { flex: 1; min-width: 0; }
.agenda-min { display: inline-flex; align-items: center; gap: 4px; width: 96px; flex-shrink: 0; }
.agenda-min .input, .agenda-min .fp-input { width: 58px; }
.agenda-remove {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
}
.agenda-remove:hover { color: var(--color-danger, #ff375f); }
.agenda-hint { margin-top: 2px; }
.meeting-delete { color: var(--color-text-tertiary); }
.meeting-delete:hover { color: var(--color-danger); }
.schedule-mode-label { margin-top: 12px; }
.schedule-field { margin-top: 12px; }
.schedule-field :deep(.fp-datepicker) { width: 100%; }
</style>
