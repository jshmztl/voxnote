<script setup>
import { ref, computed, reactive, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { DB } from '../data/mock'

const router = useRouter()

const participants = reactive(DB.participants.map((item) => ({ ...item })))
const speakingId = ref('p1')
const elapsed = ref(DB.meeting.durationSec)
const tab = ref('subs')
const captions = ref(true)
const denoiseOn = ref(true)
const recording = ref(true)
const subs = reactive(DB.subsFeed.map((item, index) => ({ ...item, id: `feed-${index}` })))
const inviteOpen = ref(false)
const leaveOpen = ref(false)
const inviteLink = ref('https://voxnote.app/j/m_0912?k=7f3a')
const subListRef = ref(null)
const volTick = ref(0)

const tabItems = [
  { label: '实时字幕', value: 'subs' },
  { label: '参会者', value: 'members' }
]

const meta = computed(() => [
  { text: `房间 ${DB.meeting.roomId}`, mono: true },
  { text: fmtTime(elapsed.value), mono: true },
  { text: `${participants.length} 人 · 纯语音` },
  { text: DB.meeting.languages }
])

const selfMuted = computed(() => participants[0].muted)

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pById(id) {
  return DB.participants.find((item) => item.id === id) || DB.participants[0]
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

watch(() => subs.length, scrollSubs)

/* ---- 说话人轮换 ---- */
function rotateSpeaker() {
  const available = participants.filter((item) => !item.muted)
  if (!available.length) {
    speakingId.value = ''
    return
  }
  const next = available[Math.floor(Math.random() * available.length)]
  speakingId.value = next.id
}

/* ---- 模拟实时字幕流 ---- */
const feedPool = [
  { pid: 'p6', text: '这周的访谈我们约了六个用户，重点问录音重听的习惯。' },
  { pid: 'p7', text: '断线重连的场景我再补一个用例，模拟电梯里掉线。' },
  { pid: 'p4', text: '字幕的字号我想再小一档，现在有点抢注意力。' },
  { pid: 'p3', text: '会后处理的队列我加一个失败重试，最多三次。' }
]
let feedIndex = 0

function pushFeed() {
  const source = feedPool[feedIndex % feedPool.length]
  feedIndex += 1
  const id = `feed-live-${Date.now()}`
  subs.push({
    id,
    pid: source.pid,
    t: DB.meeting.durationSec + feedIndex * 6,
    text: source.text,
    draft: true
  })
  if (subs.length > 12) subs.shift()
  nextTick(() => {
    const target = subs.find((item) => item.id === id)
    if (target) {
      setTimeout(() => {
        target.draft = false
      }, 2600)
    }
  })
  scrollSubs()
}

/* ---- 控制条 ---- */
function toggleMute() {
  const me = participants[0]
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

/* ---- 定时器 ---- */
let timers = []
onMounted(() => {
  timers = [
    setInterval(rotateSpeaker, 3200),
    setInterval(() => { volTick.value += 1 }, 160),
    setInterval(pushFeed, 8000),
    setInterval(() => { elapsed.value += 1 }, 1000)
  ]
  scrollSubs()
})
onBeforeUnmount(() => {
  timers.forEach((timer) => clearInterval(timer))
  timers = []
})
</script>

<template>
  <PageHeader
    eyebrow="STEP 02 · 会议中"
    :title="DB.meeting.title"
    :meta="meta"
  >
    <template #actions>
      <FpTag v-if="recording" type="danger" size="md">
        <span class="rec-dot-sm" />录音中
      </FpTag>
      <FpButton variant="glass" @click="inviteOpen = true">
        <Icon name="link" :size="16" />邀请
      </FpButton>
      <FpButton variant="danger" @click="leaveOpen = true">
        <Icon name="phone-off" :size="16" />离开
      </FpButton>
    </template>
  </PageHeader>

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
      <span>{{ recording ? '录音中 · 10 路音轨' : '录音已停止 · 参会者仍可继续' }}</span>
    </div>
    <button type="button" class="ctrl danger" @click="leaveOpen = true">
      <span class="ctrl-ico"><Icon name="phone-off" :size="20" /></span>
      <span>离开</span>
    </button>
  </div>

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
