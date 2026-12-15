<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting, armedMeeting } from '../data/session'
import { displayName } from '../data/auth'
import { loadSettings } from '../data/settings'
import { statusMeta, fmtDuration, fmtMeetingNo, avatarColor } from '../utils/meeting'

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
const liveElapsed = ref(0)
const form = reactive({ title: '', recording: true, captions: true })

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

function memberColor(name) {
  return avatarColor(name)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    meetings.value = await API.fetchMeetings()
    const live = meetings.value.find((item) => item.status === 'live')
    liveElapsed.value = live ? live.durationSec || 0 : 0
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

function openStart() {
  const prefs = loadSettings()
  form.title = ''
  form.recording = prefs.defaultRecording !== false
  form.captions = prefs.defaultCaptions !== false
  startOpen.value = true
}

async function startMeeting() {
  starting.value = true
  try {
    const data = await API.createMeeting({
      title: form.title.trim(),
      recording: form.recording,
      captions: form.captions,
      host: displayName()
    })
    startOpen.value = false
    showToast({ message: `会议已创建，会议号 ${fmtMeetingNo(data.meetingNo)}`, tone: 'success' })
    enterMeeting(data.meetingId)
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    starting.value = false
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

async function copyInvite(meeting) {
  const link = meeting.invite || `https://voxnote.app/j/${meeting.inviteCode || meeting.id}`
  try {
    await navigator.clipboard.writeText(link)
    showToast({ message: '邀请链接已复制', tone: 'success' })
  } catch (e) {
    showToast({ message: '复制失败，请手动复制邀请链接', tone: 'error' })
  }
}

function openMeeting(meeting) {
  if (meeting.status === 'live') {
    enterMeeting(meeting.id)
    return
  }
  activeMeeting.set(meeting.id)
  if (meeting.status === 'processing') {
    showToast({ message: '会后识别进行中，可先查看实时结果', tone: 'info' })
    router.push('/timeline')
    return
  }
  if (meeting.status === 'ready') {
    router.push('/timeline')
    return
  }
  showToast({ message: '该会议的录音已到期清理', tone: 'warning' })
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
})
</script>

<template>
  <PageHeader
    eyebrow="WORKSPACE · 会议"
    title="会议"
    sub="加入别人的会议，或发起一场新会议。录音、文字稿与导出文件按保留策略自动清理。"
  >
    <template #actions>
      <FpButton variant="glass" @click="openStart">
        <Icon name="plus" :size="16" />发起会议
      </FpButton>
    </template>
  </PageHeader>

  <div class="home-hero reveal">
    <FpCard class="glass-card hero-card" :bordered="false" shadow="never">
      <div class="hero-head">
        <span class="hero-ico"><Icon name="link" :size="18" /></span>
        <div>
          <h2>加入会议</h2>
          <p>输入 9 位会议号，或粘贴主持人发来的邀请链接。</p>
        </div>
      </div>
      <div class="join-row">
        <FpInput
          v-model="joinInput"
          placeholder="例：234 567 890，或 https://voxnote.app/j/…"
          size="lg"
          @keyup.enter="joinMeeting"
        />
        <FpButton variant="primary" size="lg" :loading="joining" @click="joinMeeting">
          {{ joining ? '查找中…' : '加入会议' }}
        </FpButton>
      </div>
      <span class="hero-hint">
        <Icon name="shield-check" :size="13" />
        加入后会先进入会前预览，确认麦克风与网络再进房
      </span>
    </FpCard>

    <FpCard class="glass-card hero-card start" :bordered="false" shadow="never">
      <div class="hero-head">
        <span class="hero-ico accent"><Icon name="video" :size="18" /></span>
        <div>
          <h2>发起会议</h2>
          <p>创建后同样先做一次设备自检，再开始会议。</p>
        </div>
      </div>
      <div class="start-body">
        <div class="start-meta">
          <span class="mono">{{ displayName() }}</span>
          <span>纯语音 · 最多 10 人</span>
        </div>
        <FpButton variant="primary" size="lg" @click="openStart">
          <Icon name="plus" :size="16" />发起会议
        </FpButton>
      </div>
      <span class="hero-hint">
        <Icon name="mic" :size="13" />
        会前预览会自动检测一次权限、回声消除与网络
      </span>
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
      <FpInput v-model="query" class="search-input" placeholder="搜索标题或会议号" size="sm" />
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
            <span class="meta-item"><Icon name="calendar" :size="13" />{{ meeting.startedAt }}</span>
            <span v-if="meeting.durationSec" class="meta-item"><Icon name="clock" :size="13" />{{ fmtDuration(meeting.durationSec) }}</span>
            <span class="meta-item"><Icon name="users" :size="13" />{{ meeting.participants }} 人</span>
            <span v-if="meeting.segments" class="meta-item">{{ meeting.segments }} 段字幕</span>
            <span v-if="meeting.status === 'live'" class="meta-item live-text">
              进行中 {{ fmtDuration(liveElapsed) }}
            </span>
          </div>

          <div class="meeting-avatars">
            <div class="avatar-stack">
              <div
                v-for="(name, memberIndex) in meeting.members.slice(0, 4)"
                :key="name"
                class="avatar sm"
                :style="{ '--c': memberColor(name), zIndex: 10 - memberIndex }"
              >
                {{ name.charAt(0) }}
              </div>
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
            <FpButton variant="primary" size="sm" @click="enterMeeting(meeting.id)">开始</FpButton>
            <FpButton variant="glass" size="sm" @click="copyInvite(meeting)">
              <Icon name="link" :size="14" />邀请
            </FpButton>
          </template>
          <FpButton
            v-else-if="meeting.status === 'processing'"
            variant="glass"
            size="sm"
            @click="openMeeting(meeting)"
          >
            查看进度
          </FpButton>
          <template v-else-if="meeting.status === 'ready'">
            <FpButton variant="ghost" size="sm" @click="openMeeting(meeting)">查看纪要</FpButton>
            <FpButton variant="glass" size="sm" @click="router.push('/export')">
              <Icon name="download" :size="14" />导出
            </FpButton>
          </template>
          <FpButton v-else variant="ghost" size="sm" :disabled="true">不可用</FpButton>
        </div>
      </div>
    </FpCard>

    <FpCard v-if="!filtered.length" class="glass-card" :bordered="false" shadow="never">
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
    <p class="modal-note">会议主题留空时自动使用「{{ displayName() }}的会议」。创建后先进入会前预览。</p>
    <div class="label">会议主题</div>
    <FpInput v-model="form.title" :placeholder="`${displayName()}的会议`" />
    <div class="toggle-row">
      <div>
        <div class="t-label">开启本地录音</div>
        <div class="t-sub">录自己的麦克风，文件留在本机；开始后不可再开启</div>
      </div>
      <FpSwitch v-model="form.recording" size="sm" />
    </div>
    <div class="toggle-row">
      <div>
        <div class="t-label">实时字幕</div>
        <div class="t-sub">会中按音轨识别，会产生额外识别费用</div>
      </div>
      <FpSwitch v-model="form.captions" size="sm" />
    </div>
    <p class="modal-note" style="margin: 16px 0 0">
      单场最多 10 人，最长 4 小时。会议号创建后固定不变。
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="startOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="starting" @click="startMeeting">
        {{ starting ? '创建中…' : '进入会前预览' }}
      </FpButton>
    </template>
  </FpModal>
</template>
