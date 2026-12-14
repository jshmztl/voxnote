<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { DB } from '../data/mock'
import { API } from '../data/api'

const router = useRouter()

const meetings = ref(DB.meetings.map((item) => ({ ...item })))
const tab = ref('all')
const query = ref('')
const createOpen = ref(false)
const joinOpen = ref(false)
const creating = ref(false)
const joining = ref(false)
const inviteCode = ref('')
const liveElapsed = ref(2538)
const form = reactive({ title: '', recording: true, captions: true })

const tabs = [
  { label: '全部', value: 'all' },
  { label: '我主持', value: 'host' },
  { label: '我参与', value: 'member' }
]

const STATUS = {
  live: { label: '进行中', type: 'danger' },
  scheduled: { label: '待开始', type: null },
  processing: { label: '处理中', type: 'warning' },
  ready: { label: '已完成', type: 'success' },
  expired: { label: '已过期', type: null }
}

const AVATAR_COLORS = ['#007AFF', '#00C7BE', '#FF9500', '#FF375F', '#5856D6', '#34C759']

const filtered = computed(() =>
  meetings.value.filter((item) => {
    if (tab.value === 'host' && item.role !== 'host') return false
    if (tab.value === 'member' && item.role !== 'member') return false
    const keyword = query.value.trim()
    if (keyword && !item.title.includes(keyword)) return false
    return true
  })
)

const liveMeeting = computed(() => meetings.value.find((item) => item.status === 'live'))

function statusMeta(status) {
  return STATUS[status] || STATUS.ready
}

function fmtDuration(seconds) {
  const total = Math.max(0, Math.round(seconds || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function memberColor(name, index) {
  const participant = DB.participants.find((item) => item.name === name)
  return participant ? participant.c : AVATAR_COLORS[index % AVATAR_COLORS.length]
}

function openCreate() {
  form.title = ''
  form.recording = true
  form.captions = true
  createOpen.value = true
}

function openJoin() {
  inviteCode.value = ''
  joinOpen.value = true
}

async function createMeeting() {
  creating.value = true
  const res = await API.createMeeting({
    title: form.title.trim(),
    recording: form.recording,
    captions: form.captions
  })
  creating.value = false
  createOpen.value = false
  showToast({
    message: `会议已创建，邀请码 ${res.data.inviteCode}，请先检测设备`,
    tone: 'success'
  })
  router.push('/device')
}

async function joinMeeting() {
  const code = inviteCode.value.trim()
  if (!code) {
    showToast({ message: '请粘贴邀请链接或输入邀请码', tone: 'warning' })
    return
  }
  joining.value = true
  await API.joinMeeting(code)
  joining.value = false
  joinOpen.value = false
  showToast({ message: '已加入会议，请先完成设备检测', tone: 'success' })
  router.push('/device')
}

async function copyInvite(meeting) {
  const link = meeting.invite || `https://voxnote.app/j/${meeting.id}`
  try {
    await navigator.clipboard.writeText(link)
    showToast({ message: '邀请链接已复制，24 小时内有效', tone: 'success' })
  } catch (e) {
    showToast({ message: '复制失败，请手动复制邀请链接', tone: 'error' })
  }
}

function openMeeting(meeting) {
  if (meeting.status === 'live') {
    router.push('/room')
    return
  }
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
    sub="我创建和参与的会议。录音、文字稿与导出文件按保留策略自动清理。"
  >
    <template #actions>
      <FpButton variant="glass" @click="openJoin">
        <Icon name="link" :size="16" />加入会议
      </FpButton>
      <FpButton variant="primary" @click="openCreate">
        <Icon name="plus" :size="16" />新建会议
      </FpButton>
    </template>
  </PageHeader>

  <div class="meeting-toolbar reveal">
    <FpSegmented v-model="tab" :items="tabs" size="sm" />
    <div class="search-wrap">
      <span class="ico-slot"><Icon name="search" :size="15" /></span>
      <FpInput v-model="query" class="search-input" placeholder="搜索会议标题" size="sm" />
    </div>
    <div class="spacer" />
    <span class="meeting-count">共 {{ filtered.length }} 场</span>
  </div>

  <div class="meeting-list">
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
            <h3>{{ meeting.title }}</h3>
            <FpTag :type="statusMeta(meeting.status).type || undefined" size="sm">
              <span v-if="meeting.status === 'live'" class="live-dot" />{{ statusMeta(meeting.status).label }}
            </FpTag>
            <span class="meeting-role">{{ meeting.role === 'host' ? '我主持' : '我参与' }}</span>
          </div>

          <div class="meeting-meta">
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
                :style="{ '--c': memberColor(name, memberIndex), zIndex: 10 - memberIndex }"
              >
                {{ name.charAt(0) }}
              </div>
              <span v-if="meeting.members.length > 4" class="avatar sm avatar-more">
                +{{ meeting.members.length - 4 }}
              </span>
            </div>
            <span class="member-count">
              {{ meeting.status === 'scheduled' ? '尚未邀请成员' : `${meeting.participants} 人已参与` }}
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
            回到会议
          </FpButton>
          <FpButton
            v-else-if="meeting.status === 'scheduled'"
            variant="glass"
            size="sm"
            @click="copyInvite(meeting)"
          >
            <Icon name="link" :size="14" />复制邀请
          </FpButton>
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
      <FpEmpty description="没有符合条件的会议，换个筛选或新建一场" :image-size="72" />
      <div style="text-align: center; padding-bottom: 8px">
        <FpButton variant="primary" size="sm" @click="openCreate">新建会议</FpButton>
      </div>
    </FpCard>
  </div>

  <FpModal v-model:visible="createOpen" title="新建会议">
    <template #header>
      <h3 class="modal-title">新建会议</h3>
    </template>
    <p class="modal-note">创建后先进入设备检测，确认麦克风与网络后再开始会议。</p>
    <div class="label">会议标题</div>
    <FpInput v-model="form.title" placeholder="例：产品周会（留空自动生成）" />
    <div class="toggle-row">
      <div>
        <div class="t-label">开启录音</div>
        <div class="t-sub">逐人分轨录制，会后生成文字稿；开始后不可再开启</div>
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
      单场最多 10 人，最长 4 小时。邀请链接 24 小时内有效。
    </p>
    <template #footer>
      <FpButton variant="ghost" @click="createOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="creating" @click="createMeeting">
        {{ creating ? '创建中…' : '创建并检测设备' }}
      </FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="joinOpen" title="加入会议">
    <template #header>
      <h3 class="modal-title">加入会议</h3>
    </template>
    <p class="modal-note">粘贴主持人发来的邀请链接，或输入 6 位邀请码。入会即视为知晓本场录音。</p>
    <div class="label">邀请链接或邀请码</div>
    <FpInput v-model="inviteCode" placeholder="https://voxnote.app/j/... 或 8K2M4Q" />
    <template #footer>
      <FpButton variant="ghost" @click="joinOpen = false">取消</FpButton>
      <FpButton variant="primary" :loading="joining" @click="joinMeeting">
        {{ joining ? '校验中…' : '继续' }}
      </FpButton>
    </template>
  </FpModal>
</template>
