<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'

const router = useRouter()

const meeting = ref(null)
const participants = ref([])
const subs = ref([])
const loading = ref(true)
const error = ref('')
const speakingId = ref('')
const elapsed = ref(0)
const tab = ref('subs')
const captions = ref(true)
const denoiseOn = ref(true)
const recording = ref(true)
const inviteOpen = ref(false)
const leaveOpen = ref(false)
const inviteLink = ref('')
const subListRef = ref(null)
const volTick = ref(0)

let subCursor = 0

const tabItems = [
  { label: '实时字幕', value: 'subs' },
  { label: '参会者', value: 'members' }
]

const meta = computed(() => {
  if (!meeting.value) return []
  return [
    { text: `房间 ${meeting.value.roomId || meeting.value.id}`, mono: true },
    { text: fmtTime(elapsed.value), mono: true },
    { text: `${participants.value.length} 人 · 纯语音` },
    { text: meeting.value.languages || '中文（普通话）' }
  ]
})

const selfMuted = computed(() => !!(participants.value[0] && participants.value[0].muted))

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pById(id) {
  return (
    participants.value.find((item) => item.id === id) ||
    participants.value[0] || { name: '未知', role: '', c: '#8E8E93' }
  )
}

function volOn(pid, index) {
  if (pid !== speakingId.value) return false
  return ((volTick.value * 7 + index * 13) % 10) > index * 0.9
}

function volHeight(pid, index) {
  return volOn(pid, index) ? 40 + ((volTick.value * 11 + index * 17) % 60) : 26
}

function scrollSubs() {
  nextTick(() => {
    const el = subListRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function applySubtitles(items, replace) {
  const mapped = items.map((item, index) => ({
    pid: item.pid,
    t: item.t,
    text: item.text,
    draft: !!item.draft,
    id: `sub-${replace ? index : `${subCursor}-${index}`}`
  }))
  subs.value = replace ? mapped : subs.value.concat(mapped)
  if (subs.value.length > 40) subs.value = subs.value.slice(-40)
  if (items.length) speakingId.value = items[items.length - 1].pid
  scrollSubs()
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await API.fetchLiveMeeting()
    meeting.value = data.meeting
    activeMeeting.set(data.meeting.id)
    participants.value = data.participants.map((item) => ({ ...item, muted: !!item.muted }))
    elapsed.value = data.meeting.durationSec || 0
    inviteLink.value = `https://voxnote.app/j/${data.meeting.roomId || data.meeting.id}`
    subCursor = data.subtitles.length
    applySubtitles(data.subtitles, true)
    if (!speakingId.value && participants.value.length) {
      speakingId.value = participants.value[0].id
    }
  } catch (e) {
    error.value = e.message
    meeting.value = null
  } finally {
    loading.value = false
  }
}

async function pollSubtitles() {
  if (!meeting.value) return
  try {
    const data = await API.fetchSubtitles(meeting.value.id, subCursor)
    if (data && data.items && data.items.length) {
      subCursor = data.cursor
      applySubtitles(data.items, false)
    }
  } catch (e) {
    /* 轮询失败静默，下一轮重试 */
  }
}

function toggleMute() {
  const me = participants.value[0]
  if (!me) return
  me.muted = !me.muted
  if (me.muted && speakingId.value === me.id) speakingId.value = ''
  showToast({
    message: me.muted ? '已静音，其他人听不到你' : '已取消静音',
    tone: me.muted ? 'warning' : 'success'
  })
}

function toggleDenoise() {
  denoiseOn.value = !denoiseOn.value
  showToast({
    message: denoiseOn.value ? '增强降噪已开启' : '降噪已关闭',
    tone: denoiseOn.value ? 'success' : 'warning'
  })
}

function toggleRecording() {
  recording.value = !recording.value
  showToast({
    message: recording.value
      ? '已恢复录音，本场结束后可重识别'
      : '录音已停止，本场结束后可对已有片段重识别',
    tone: recording.value ? 'success' : 'warning'
  })
}

function toggleCaptions() {
  captions.value = !captions.value
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(inviteLink.value)
    showToast({ message: '邀请链接已复制', tone: 'success' })
  } catch (e) {
    showToast({ message: '复制失败，请手动选择链接', tone: 'error' })
  }
  inviteOpen.value = false
}

function leaveMeeting() {
  leaveOpen.value = false
  router.push('/')
}

let timers = []
onMounted(() => {
  load()
  timers = [
    setInterval(() => { volTick.value += 1 }, 160),
    setInterval(() => { if (meeting.value) elapsed.value += 1 }, 1000),
    setInterval(pollSubtitles, 5000)
  ]
})

onBeforeUnmount(() => {
  timers.forEach((timer) => clearInterval(timer))
  timers = []
})
</script>

<template>
  <PageHeader
    eyebrow="STEP 02 · 会议中"
    :title="meeting ? meeting.title : '会议室'"
    :meta="meta"
  >
    <template #actions>
      <FpTag v-if="meeting && recording" type="danger" size="md">
        <span class="rec-dot-sm" />录音中
      </FpTag>
      <FpButton variant="glass" :disabled="!meeting" @click="inviteOpen = true">
        <Icon name="link" :size="16" />邀请
      </FpButton>
      <FpButton variant="danger" :disabled="!meeting" @click="leaveOpen = true">
        <Icon name="phone-off" :size="16" />离开
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在接入会议…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>无法进入会议</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push('/')">返回会议列表</FpButton>
    </div>
  </div>

  <template v-else-if="meeting">
    <div class="room-grid">
      <section class="tiles">
        <article
          v-for="(p, index) in participants"
          :key="p.id"
          class="tile reveal"
          :class="{ speaking: p.id === speakingId, muted: p.muted, self: index === 0 }"
          :style="{ animationDelay: `${index * 0.035}s` }"
        >
          <div class="tile-top">
            <div class="avatar" :style="{ '--c': p.c }">{{ p.name.charAt(0) }}</div>
            <div class="tile-id">
              <strong>{{ p.name }}</strong>
              <span>{{ p.role }}</span>
            </div>
          </div>
          <div class="tile-bottom">
            <div class="tile-tags">
              <FpTag v-if="p.id === speakingId" type="primary" size="sm">发言中</FpTag>
              <FpTag v-else-if="p.muted" type="danger" size="sm">已静音</FpTag>
              <FpTag v-else-if="p.tag" size="sm" effect="plain">{{ p.tag }}</FpTag>
              <FpTag v-else size="sm" effect="plain">在线</FpTag>
            </div>
            <div class="vol-bars">
              <i
                v-for="bar in 7"
                :key="bar"
                :class="{ on: volOn(p.id, bar) }"
                :style="{ height: `${volHeight(p.id, bar)}%` }"
              />
            </div>
          </div>
        </article>
      </section>

      <FpCard class="glass-card is-flush subs-panel reveal" :bordered="false" shadow="never">
        <div class="subs-head">
          <FpSegmented v-model="tab" :items="tabItems" size="sm" />
          <div class="subs-switch">
            <span class="text-dim">字幕</span>
            <FpSwitch v-model="captions" size="sm" />
          </div>
        </div>

        <div v-if="tab === 'subs'" ref="subListRef" class="subs-list">
          <template v-if="captions">
            <div v-for="item in subs" :key="item.id" class="sub-item">
              <div class="avatar" :style="{ '--c': pById(item.pid).c }">
                {{ pById(item.pid).name.charAt(0) }}
              </div>
              <div>
                <div class="sub-meta">
                  <strong>{{ pById(item.pid).name }}</strong>
                  <time>{{ fmtTime(item.t) }}</time>
                </div>
                <div class="sub-text" :class="{ draft: item.draft }">{{ item.text }}</div>
              </div>
            </div>
            <FpEmpty
              v-if="!subs.length"
              description="还没有字幕片段，开始说话后会自动出现"
              :image-size="56"
            />
          </template>
          <FpEmpty v-else description="字幕已关闭，实时识别仍在后台进行" :image-size="64" />
        </div>

        <div v-else class="subs-list">
          <div v-for="item in participants" :key="item.id" class="member-row">
            <div class="avatar sm" :style="{ '--c': item.c }">{{ item.name.charAt(0) }}</div>
            <div class="member-id">
              <strong>{{ item.name }}</strong>
              <span>{{ item.role }}</span>
            </div>
            <span class="ico-slot" :style="{ color: item.muted ? 'var(--color-text-tertiary)' : 'var(--color-accent)' }">
              <Icon :name="item.muted ? 'mic-off' : 'mic'" :size="15" />
            </span>
          </div>
        </div>

        <div class="subs-foot">
          <Icon name="radio" :size="13" />
          实时结果仅用于会中提示，会后将用录音重新识别
        </div>
      </FpCard>
    </div>

    <div class="ctrlbar">
      <button type="button" class="ctrl" :class="{ active: selfMuted }" @click="toggleMute">
        <span class="ctrl-ico"><Icon :name="selfMuted ? 'mic-off' : 'mic'" :size="20" /></span>
        <span>{{ selfMuted ? '已静音' : '静音' }}</span>
      </button>
      <button type="button" class="ctrl" :class="{ active: denoiseOn }" @click="toggleDenoise">
        <span class="ctrl-ico"><Icon name="headphones" :size="20" /></span>
        <span>降噪</span>
      </button>
      <button
        type="button"
        class="ctrl"
        @click="showToast({ message: '会议中切换设备会记录一次音轨事件', tone: 'warning' })"
      >
        <span class="ctrl-ico"><Icon name="sliders" :size="20" /></span>
        <span>设备</span>
      </button>
      <button type="button" class="ctrl rec" :class="{ on: recording }" @click="toggleRecording">
        <span class="ctrl-ico"><Icon name="radio" :size="20" /></span>
        <span>{{ recording ? '录音中' : '已停止' }}</span>
      </button>
      <button type="button" class="ctrl" :class="{ active: captions }" @click="toggleCaptions">
        <span class="ctrl-ico"><Icon name="captions" :size="20" /></span>
        <span>字幕</span>
      </button>
      <button type="button" class="ctrl" @click="inviteOpen = true">
        <span class="ctrl-ico"><Icon name="link" :size="20" /></span>
        <span>邀请</span>
      </button>
      <span class="ctrl-bar-sep" />
      <div class="ctrl-status">
        <span
          class="rec-dot"
          :style="{
            background: recording ? 'var(--color-danger)' : 'var(--color-text-tertiary)',
            animation: recording ? 'blink 2s infinite' : 'none'
          }"
        />
        <span>
          {{ recording ? `录音中 · ${participants.length} 路音轨` : '录音已停止 · 参会者仍可继续' }}
        </span>
      </div>
      <button type="button" class="ctrl danger" @click="leaveOpen = true">
        <span class="ctrl-ico"><Icon name="phone-off" :size="20" /></span>
        <span>离开</span>
      </button>
    </div>
  </template>

  <FpModal v-model:visible="inviteOpen" title="邀请参会者">
    <template #header>
      <h3 class="modal-title">邀请参会者</h3>
    </template>
    <p class="modal-note">对方打开链接即可入会，无需注册。链接 24 小时内有效，仅限 10 人房间。</p>
    <div class="label">邀请链接</div>
    <FpInput v-model="inviteLink" readonly />
    <template #footer>
      <FpButton variant="ghost" @click="inviteOpen = false">关闭</FpButton>
      <FpButton variant="primary" @click="copyLink">复制链接</FpButton>
    </template>
  </FpModal>

  <FpModal v-model:visible="leaveOpen" title="离开会议室">
    <template #header>
      <h3 class="modal-title">离开会议室？</h3>
    </template>
    <p class="modal-note">你离开后会议继续，录音与实时字幕不会中断。主持人离开会结束整场会议。</p>
    <template #footer>
      <FpButton variant="ghost" @click="leaveOpen = false">取消</FpButton>
      <FpButton variant="danger" @click="leaveMeeting">确认离开</FpButton>
    </template>
  </FpModal>
</template>
