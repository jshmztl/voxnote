<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import TRTC from 'trtc-sdk-v5'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { displayName, fetchRtcCredential } from '../data/auth'
import { avatarColor } from '../utils/meeting'

const route = useRoute()
const router = useRouter()

const meeting = ref(null)
const participants = ref([])
const subs = ref([])
const loading = ref(true)
const error = ref('')
const elapsed = ref(0)
const tab = ref('subs')
const captions = ref(true)
const denoiseOn = ref(true)
const recording = ref(true)
const inviteOpen = ref(false)
const leaveOpen = ref(false)
const inviteLink = ref('')
const subListRef = ref(null)
const volumes = ref({})
const selfMuted = ref(false)
const connectionState = ref('')
const roomReady = ref(false)

let subCursor = 0
let trtc = null
let localUserId = ''
let recorder = null
let recChunks = []
let recStartedAt = 0

const tabItems = [
  { label: '实时字幕', value: 'subs' },
  { label: '参会者', value: 'members' }
]

const meta = computed(() => {
  if (!meeting.value) return []
  const items = [
    { text: `房间 ${meeting.value.roomId || meeting.value.id}`, mono: true },
    { text: fmtTime(elapsed.value), mono: true },
    { text: `${participants.value.length} 人 · 纯语音` },
    { text: meeting.value.languages || '中文（普通话）' }
  ]
  if (connectionState.value) items.push({ text: connectionState.value })
  return items
})

const speakingId = computed(() => {
  let top = ''
  let max = 0
  Object.keys(volumes.value).forEach((id) => {
    const value = volumes.value[id] || 0
    if (value > max) {
      max = value
      top = id
    }
  })
  return max > 10 ? top : ''
})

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

function volumeOf(pid) {
  const value = volumes.value[pid]
  return typeof value === 'number' ? value : 0
}

function volOn(pid, bar) {
  return bar <= Math.round((volumeOf(pid) / 100) * 7)
}

function volHeight(pid, bar) {
  if (!volOn(pid, bar)) return 26
  return 32 + Math.min(58, volumeOf(pid))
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
  scrollSubs()
}

function upsertRemote(userId) {
  if (!userId || userId === localUserId) return
  if (participants.value.some((item) => item.id === userId)) return
  participants.value.push({
    id: userId,
    name: `参会者 ${userId.slice(-4)}`,
    role: '参会者',
    c: avatarColor(userId),
    muted: false
  })
}

function attachTrtcEvents() {
  const EVT = TRTC.EVENT || {}
  trtc.on(EVT.REMOTE_USER_ENTER, ({ userId }) => {
    upsertRemote(userId)
    showToast({ message: `有人进入房间（${userId.slice(-4)}）`, tone: 'info' })
  })
  trtc.on(EVT.REMOTE_USER_EXIT, ({ userId }) => {
    participants.value = participants.value.filter((item) => item.id !== userId)
    delete volumes.value[userId]
  })
  trtc.on(EVT.REMOTE_AUDIO_AVAILABLE, ({ userId }) => {
    upsertRemote(userId)
  })
  trtc.on(EVT.AUDIO_VOLUME, (payload) => {
    const list = payload && Array.isArray(payload.result) ? payload.result : []
    const next = { ...volumes.value }
    list.forEach((info) => {
      if (!info) return
      next[info.userId || localUserId] = Number(info.volume) || 0
    })
    volumes.value = next
  })
  trtc.on(EVT.CONNECTION_STATE_CHANGED, (payload) => {
    const state = typeof payload === 'string' ? payload : (payload && payload.state) || ''
    connectionState.value = state === 'CONNECTED' || state === 'RECONNECTED' ? '' : '连接中…'
  })
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}超时`)), ms)
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

async function enterRoom(target) {
  const credential = await fetchRtcCredential()
  localUserId = credential.userId

  trtc = TRTC.create()
  attachTrtcEvents()
  trtc.enableAudioVolumeEvaluation(200)

  const numericRoomId = Number(String(target.roomId || target.id).replace(/\D/g, '')) || 1001
  // 信令不可达时 SDK 会一直重试，这里必须自己收口，否则页面永远停在“正在接入会议”
  await withTimeout(
    trtc.enterRoom({
      sdkAppId: credential.sdkAppId,
      userId: credential.userId,
      userSig: credential.userSig,
      roomId: numericRoomId,
      scene: 'rtc'
    }),
    20000,
    '进房'
  )
  await withTimeout(
    trtc.startLocalAudio({ publish: true, audioQuality: 'speech' }),
    25000,
    '打开麦克风'
  )
  roomReady.value = true

  participants.value = [
    {
      id: credential.userId,
      name: credential.displayName || displayName(),
      role: '主持人',
      c: '#0A84FF',
      muted: false
    },
    ...participants.value
  ]
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const target = route.query.id || activeMeeting.get()
    if (!target) throw new Error('还没有选中的会议，请先在会议列表里新建或进入一场')

    let current = await API.fetchMeeting(target)
    if (current.status !== 'live') {
      const started = await API.startMeeting(current.id)
      current = started.meeting
    }
    meeting.value = current
    activeMeeting.set(current.id)
    elapsed.value = current.durationSec || 0
    inviteLink.value = current.invite || `https://voxnote.app/j/${current.inviteCode || current.id}`
    recording.value = Boolean(current.recording)

    await enterRoom(current)

    if (recording.value) await startLocalRecording()

    const feed = await API.fetchSubtitles(current.id, 0).catch(() => ({ items: [], cursor: 0 }))
    subCursor = feed.cursor || 0
    applySubtitles(feed.items || [], true)
  } catch (e) {
    error.value = e.message
    meeting.value = null
    teardown()
  } finally {
    loading.value = false
  }
}

async function pollSubtitles() {
  if (!meeting.value || !roomReady.value) return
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

async function toggleMute() {
  if (!trtc || !roomReady.value) return
  const next = !selfMuted.value
  try {
    if (next) await trtc.muteLocalAudio()
    else await trtc.unmuteLocalAudio()
    selfMuted.value = next
    // 静音期间录音暂停，避免录进去一段空白
    if (recorder && recorder.state !== 'inactive') {
      if (next) recorder.pause()
      else recorder.resume()
    }
    participants.value = participants.value.map((item) =>
      item.id === localUserId ? { ...item, muted: next } : item
    )
    showToast({
      message: next ? '已静音，其他人听不到你' : '已取消静音',
      tone: next ? 'warning' : 'success'
    })
  } catch (e) {
    showToast({ message: `操作失败：${e.message}`, tone: 'error' })
  }
}

function toggleDenoise() {
  denoiseOn.value = !denoiseOn.value
  showToast({ message: 'AI 降噪插件尚未随包分发，暂不生效', tone: 'warning' })
}

/* 本地录音：录自己的麦克风，文件留在本机，不产生云端费用 */
async function startLocalRecording() {
  if (recorder) return
  if (!window.voxnote || !window.voxnote.recording) {
    recording.value = false
    showToast({ message: '本地录音仅在桌面端可用', tone: 'warning' })
    return
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm'
    recChunks = []
    recStartedAt = Date.now()
    recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) recChunks.push(event.data)
    }
    recorder.start(2000)
    recording.value = true
  } catch (e) {
    recording.value = false
    showToast({ message: `录音启动失败：${e.message}`, tone: 'error' })
  }
}

async function stopLocalRecording() {
  if (!recorder) return null
  const active = recorder
  recorder = null
  const blob = await new Promise((resolve) => {
    active.onstop = () => resolve(new Blob(recChunks, { type: active.mimeType || 'audio/webm' }))
    active.stop()
  })
  active.stream.getTracks().forEach((track) => track.stop())
  recording.value = false

  const durationSec = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000))
  const buffer = await blob.arrayBuffer()
  const saved = await window.voxnote.recording.save(
    {
      meetingId: meeting.value.id,
      userId: localUserId,
      mimeType: blob.type,
      durationSec,
      startedAt: new Date(recStartedAt).toISOString()
    },
    buffer
  )
  recChunks = []
  return saved
}

async function toggleRecording() {
  if (recorder) {
    try {
      const saved = await stopLocalRecording()
      showToast({
        message: saved ? `录音已保存（${Math.max(1, Math.round(saved.sizeBytes / 1024))} KB）` : '录音已停止',
        tone: 'success'
      })
    } catch (e) {
      showToast({ message: `保存录音失败：${e.message}`, tone: 'error' })
    }
    return
  }
  await startLocalRecording()
  if (recording.value) {
    showToast({ message: '本地录音已开始，仅保存在本机', tone: 'success' })
  }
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

function teardown() {
  if (!trtc) return
  const current = trtc
  trtc = null
  roomReady.value = false
  Promise.resolve()
    .then(() => current.exitRoom())
    .catch(() => {})
    .then(() => current.destroy())
    .catch(() => {})
}

async function leaveMeeting() {
  leaveOpen.value = false
  const current = meeting.value

  if (recorder) {
    try {
      const saved = await stopLocalRecording()
      if (saved) {
        showToast({
          message: `本地录音已保存（${Math.max(1, Math.round(saved.sizeBytes / 1024))} KB）`,
          tone: 'success'
        })
      }
    } catch (e) {
      showToast({ message: `保存录音失败：${e.message}`, tone: 'error' })
    }
  }

  teardown()
  if (current) {
    if (current.role === 'host') {
      try {
        await API.endMeeting(current.id, elapsed.value)
        activeMeeting.set('')
      } catch (e) {
        showToast({ message: `结束会议失败：${e.message}`, tone: 'error' })
      }
    } else {
      activeMeeting.set('')
    }
  }
  router.push('/')
}

let timers = []
onMounted(() => {
  load()
  timers = [
    setInterval(() => { if (meeting.value) elapsed.value += 1 }, 1000),
    setInterval(pollSubtitles, 5000)
  ]
})

onBeforeUnmount(() => {
  timers.forEach((timer) => clearInterval(timer))
  timers = []
  if (recorder) stopLocalRecording().catch(() => {})
  teardown()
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
