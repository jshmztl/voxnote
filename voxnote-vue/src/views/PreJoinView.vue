<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting, armedMeeting } from '../data/session'
import { displayName } from '../data/auth'
import { loadSettings, saveSettings } from '../data/settings'
import { createEnhancedMic, normalizeDenoiseMode, engineLabel } from '../data/denoise'
import { listAudioInputs, stopStream, describeMicError, deviceLabel } from '../utils/audio'
import { fmtMeetingNo, inviteUrl, isBookedMeeting } from '../utils/meeting'
import { copyText } from '../utils/clipboard'

const route = useRoute()
const router = useRouter()

const meeting = ref(null)
/* 会议议程：会前先让参会者知道要讨论什么，会中再进入倒计时 */
const agenda = ref([])
const loading = ref(true)
const error = ref('')
const joining = ref(false)
const deviceError = ref('')

const prefs = loadSettings()
const mic = ref(prefs.mic || 'default')
/* 降噪与设置页「麦克风调试」保持一致：关闭 / 标准 / 增强（本地 DeepFilterNet3） */
const denoise = ref(normalizeDenoiseMode(prefs))
const monitorOn = ref(false)
const enhancedEngine = ref('')
const muteOnJoin = ref(Boolean(prefs.autoMute))
const recordOnJoin = ref(true)
const captionOnJoin = ref(true)
/* 录音告知：会议开了录音就必须先确认，才能进房 */
const consent = ref(false)
const needConsent = computed(() => Boolean(meeting.value && meeting.value.recording !== false))
const canJoin = computed(() => !needConsent.value || consent.value)

const deviceOptions = ref([{ label: '系统默认麦克风', value: 'default' }])

const checks = ref([
  { key: 'permission', label: '麦克风权限', value: '待授权', ok: false, icon: 'shield-check' },
  { key: 'device', label: '输入设备', value: '—', ok: false, icon: 'mic' },
  { key: 'echo', label: '回声消除', value: '—', ok: false, icon: 'check-circle' },
  { key: 'network', label: '网络质量', value: '检测中…', ok: false, icon: 'wifi' },
  { key: 'env', label: '环境噪声', value: '等待采样', ok: false, icon: 'volume-2' }
])

const level = ref(0)
const rmsDb = ref(-100)
let audioStream = null
let enhancedMic = null
let audioCtx = null
let analyser = null
let sourceNode = null
let monitorNode = null
let rafId = null
let sampleBuf = null

const denoiseOptions = [
  { value: 'off', label: '关闭', desc: '关闭软件降噪，仅保留回声消除与自动增益，适合安静房间或自带降噪的麦克风。' },
  { value: 'standard', label: '标准', desc: '浏览器轻量稳态降噪，主要压低风扇、空调等持续底噪；对键盘鼠标等突发噪声作用有限。' },
  { value: 'enhanced', label: '增强', desc: '本地 DeepFilterNet3（48 kHz 全带宽），保留高频并抑制键盘鼠标等突发噪声；初始化失败或算力不足时自动回退标准降噪。' }
]
const denoiseItems = denoiseOptions.map((item) => ({ label: item.label, value: item.value }))
const denoiseHint = computed(() => {
  const item = denoiseOptions.find((entry) => entry.value === denoise.value)
  return item ? item.desc : ''
})
const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
const primaryLabel = computed(() => {
  if (!meeting.value) return '加入会议'
  if (meeting.value.status === 'live') return '回到会议'
  return isHost.value ? '开始会议' : '加入会议'
})

const meterCount = 26
const activeBars = computed(() => Math.round(level.value * meterCount))
const dbText = computed(() => (rmsDb.value <= -99 ? '-∞ dB' : `${Math.round(rmsDb.value)} dB`))
const permissionLabel = computed(() => {
  const item = checks.value.find((entry) => entry.key === 'permission')
  return item && item.ok ? '已授权' : '待授权'
})

const meta = computed(() => {
  if (!meeting.value) return []
  const items = []
  if (meeting.value.meetingNo) items.push({ text: `会议号 ${fmtMeetingNo(meeting.value.meetingNo)}`, mono: true })
  if (isBookedMeeting(meeting.value)) items.push({ text: `预约 ${meeting.value.startedAt}` })
  items.push({ text: meeting.value.role === 'host' ? '我主持' : '我参与' })
  items.push({ text: meeting.value.members && meeting.value.members.length ? `主持人 ${meeting.value.members[0]}` : `主持人 ${displayName()}` })
  items.push({ text: '纯语音' })
  return items
})

const readyCount = computed(() => checks.value.filter((item) => item.ok).length)

function setCheck(key, patch) {
  const item = checks.value.find((entry) => entry.key === key)
  if (item) Object.assign(item, patch)
}

function micIdOf(stream) {
  if (enhancedMic && enhancedMic.settings && enhancedMic.settings.deviceId) {
    return enhancedMic.settings.deviceId
  }
  if (!stream) return ''
  const track = stream.getAudioTracks()[0]
  const settings = track && track.getSettings ? track.getSettings() : {}
  return settings.deviceId || ''
}

async function refreshDevices() {
  try {
    const inputs = await listAudioInputs()
    if (inputs.length) {
      deviceOptions.value = inputs.map((device) => ({
        label: deviceLabel(device),
        value: device.id
      }))
    }
  } catch (e) {
    /* 无权限时保留默认项 */
  }
  const current = micIdOf(audioStream)
  if (current && deviceOptions.value.some((item) => item.value === current)) {
    mic.value = current
  } else if (!deviceOptions.value.some((item) => item.value === mic.value)) {
    mic.value = deviceOptions.value[0].value
  }
}

let quietFrames = []
let envReported = false

function loop() {
  rafId = requestAnimationFrame(loop)
  if (!analyser) return
  analyser.getFloatTimeDomainData(sampleBuf)
  let sum = 0
  for (let i = 0; i < sampleBuf.length; i += 1) sum += sampleBuf[i] * sampleBuf[i]
  const rms = Math.sqrt(sum / sampleBuf.length)
  level.value = level.value * 0.72 + Math.min(1, rms * 6) * 0.28
  rmsDb.value = rms > 0.00001 ? 20 * Math.log10(rms) : -100

  quietFrames.push(rms)
  if (quietFrames.length > 240) quietFrames.shift()
  if (!envReported && quietFrames.length >= 120) {
    envReported = true
    const sorted = [...quietFrames].sort((a, b) => a - b)
    const floor = sorted[Math.floor(sorted.length * 0.1)]
    const db = floor > 0.00001 ? 20 * Math.log10(floor) : -100
    setCheck('env', { value: `${Math.round(db)} dB FS · ${db < -45 ? '安静' : '略高'}`, ok: db < -45 })
  }
}

function connectMonitor() {
  if (!audioCtx || !sourceNode) return
  if (audioCtx.state === 'suspended') audioCtx.resume()
  if (!monitorNode) {
    monitorNode = audioCtx.createGain()
    monitorNode.gain.value = 0.6
    monitorNode.connect(audioCtx.destination)
  }
  try {
    sourceNode.disconnect(monitorNode)
  } catch (e) {
    /* 尚未连接 */
  }
  try {
    sourceNode.connect(monitorNode)
  } catch (e) {
    /* 连接失败时保持静默，不影响电平检测 */
  }
}

function disconnectMonitor() {
  if (sourceNode && monitorNode) {
    try {
      sourceNode.disconnect(monitorNode)
    } catch (e) {
      /* 已断开 */
    }
  }
  if (monitorNode) {
    try {
      monitorNode.disconnect()
    } catch (e) {
      /* 已断开 */
    }
    monitorNode = null
  }
}

function toggleMonitor(value) {
  monitorOn.value = value
  if (value) {
    connectMonitor()
    showToast({ message: '已开启实时监听，建议佩戴耳机，外放可能产生啸叫', tone: 'info' })
  } else {
    disconnectMonitor()
  }
}

function startAnalyser() {
  if (!audioStream) return
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    audioCtx = new Ctx()
  }
  if (audioCtx.state === 'suspended') audioCtx.resume()
  if (sourceNode) {
    try {
      sourceNode.disconnect()
    } catch (e) {
      /* 旧连接已断开 */
    }
    sourceNode = null
  }
  analyser = audioCtx.createAnalyser()
  analyser.fftSize = 1024
  sampleBuf = new Float32Array(analyser.fftSize)
  sourceNode = audioCtx.createMediaStreamSource(audioStream)
  sourceNode.connect(analyser)
  if (monitorOn.value) connectMonitor()
  if (!rafId) rafId = requestAnimationFrame(loop)
}

function closeMic() {
  if (enhancedMic) {
    enhancedMic.destroy().catch(() => {})
    enhancedMic = null
    enhancedEngine.value = ''
  }
  disconnectMonitor()
  if (sourceNode) {
    try {
      sourceNode.disconnect()
    } catch (e) {
      /* 已断开 */
    }
    sourceNode = null
  }
  stopStream(audioStream)
  audioStream = null
  analyser = null
}

async function openMic(deviceId) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    deviceError.value = '当前环境不支持麦克风采集，请用桌面端或 localhost 打开'
    return
  }
  closeMic()
  try {
    let settings = {}
    if (denoise.value === 'enhanced') {
      enhancedMic = await createEnhancedMic({
        deviceId: deviceId && deviceId !== 'default' ? deviceId : ''
      })
      audioStream = enhancedMic.stream
      settings = enhancedMic.settings || {}
      enhancedEngine.value = enhancedMic.engine
    } else {
      const exact = deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined
      audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: exact,
          echoCancellation: true,
          noiseSuppression: denoise.value === 'standard',
          autoGainControl: true
        }
      })
      const track = audioStream.getAudioTracks()[0]
      settings = track && track.getSettings ? track.getSettings() : {}
      enhancedEngine.value = ''
    }
    deviceError.value = ''
    setCheck('permission', { value: '已授权', ok: true })
    setCheck('device', {
      value: `${Math.round((settings.sampleRate || 48000) / 1000)} kHz · ${settings.channelCount || 1} 声道`,
      ok: true
    })
    setCheck('echo', {
      value: settings.echoCancellation === false ? '未启用' : '已启用',
      ok: settings.echoCancellation !== false
    })
    startAnalyser()
    await refreshDevices()
  } catch (err) {
    /* 增强降噪初始化失败：回退标准降噪，而不是判定麦克风不可用 */
    if (denoise.value === 'enhanced') {
      denoise.value = 'standard'
      enhancedEngine.value = ''
      saveSettings({ denoiseMode: 'standard', enhanceDenoise: false })
      showToast({ message: '增强降噪不可用，已回退标准降噪', tone: 'warning' })
      await openMic(deviceId)
      return
    }
    const info = describeMicError(err)
    deviceError.value = info.message
    setCheck('permission', { value: info.label, ok: false })
  }
}

async function onMicChange(value) {
  saveSettings({ mic: value })
  await openMic(value)
}

async function changeDenoise(value) {
  if (value === denoise.value) return
  denoise.value = value
  saveSettings({ denoiseMode: value, enhanceDenoise: value === 'enhanced' })
  envReported = false
  quietFrames = []
  await openMic(mic.value)
}

async function probeNetwork() {
  try {
    const rtt = await API.ping()
    setCheck('network', { value: `${rtt} ms · ${rtt < 120 ? '良好' : rtt < 300 ? '一般' : '较差'}`, ok: rtt < 300 })
  } catch (e) {
    setCheck('network', { value: '接口不可达', ok: false })
  }
}

async function recheck() {
  envReported = false
  quietFrames = []
  await probeNetwork()
  await openMic(mic.value)
  const failed = checks.value.filter((item) => !item.ok)
  showToast({
    message: failed.length ? `${failed.map((item) => item.label).join('、')} 需要处理` : '检测完成：设备与网络正常',
    tone: failed.length ? 'warning' : 'success'
  })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const id = route.params.id
    const [current, agendaData] = await Promise.all([
      API.fetchMeeting(id),
      API.fetchAgenda(id).catch(() => ({ items: [] }))
    ])
    if (current.status === 'ready' || current.status === 'expired') {
      showToast({ message: '这场会议已经结束，可以查看会议记录', tone: 'info' })
      router.replace(`/meetings/${current.id}`)
      return
    }
    meeting.value = current
    agenda.value = (agendaData && agendaData.items) || []
    activeMeeting.set(current.id)
    recordOnJoin.value = current.recording !== false
    captionOnJoin.value = current.captions !== false
    await openMic(mic.value)
    await probeNetwork()
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

async function join() {
  if (!meeting.value) return
  if (!canJoin.value) {
    showToast({ message: '请先确认录音告知', tone: 'warning' })
    return
  }
  joining.value = true
  try {
    /* 录音会议必须先把告知确认落到服务端，再进房 */
    if (needConsent.value) await API.consentRecording(meeting.value.id)
    /* 主持人进来即开始会议；参会者只进房等待，开始权限在服务端 */
    if (meeting.value.status === 'scheduled' && meeting.value.role === 'host') {
      const started = await API.startMeeting(meeting.value.id)
      /* 同步服务端状态：会议已开始后不再是待开始草稿，离开会前预览时不能再触发删除 */
      meeting.value = started && started.meeting ? { ...meeting.value, ...started.meeting } : { ...meeting.value, status: 'live' }
    }
    saveSettings({
      mic: mic.value,
      autoMute: muteOnJoin.value,
      denoiseMode: denoise.value,
      enhanceDenoise: denoise.value === 'enhanced'
    })
    closeMic()
    armedMeeting.arm(meeting.value.id, {
      recording: recordOnJoin.value && meeting.value.recording !== false,
      captions: captionOnJoin.value
    })
    /* 等导航完成后再结束 joining：离开路由守卫据此跳过草稿清理 */
    await router.push(`/room/${meeting.value.id}`)
  } catch (e) {
    showToast({ message: `${isHost.value ? '开始会议' : '加入'}失败：${e.message}`, tone: 'error' })
  } finally {
    joining.value = false
  }
}

/* 取消/离开会前预览：
 * - 立即发起、尚未开始的待开始会议是草稿，离开时删除；
 * - 预约会议保留在最近会议中，离开会前预览不删除；
 * 正在尝试删除时失败则留在当前页提示重试 */
const canceling = ref(false)
let draftDiscardPromise = null
let draftDiscarded = false

function discardDraft() {
  if (draftDiscarded) return Promise.resolve(true)
  const current = meeting.value
  if (!current || current.role !== 'host' || current.status !== 'scheduled' || isBookedMeeting(current)) {
    return Promise.resolve(true)
  }
  if (!draftDiscardPromise) {
    draftDiscardPromise = API.deleteMeeting(current.id)
      .then(() => {
        draftDiscarded = true
        if (activeMeeting.get() === current.id) activeMeeting.set('')
        return true
      })
      .catch((e) => {
        draftDiscardPromise = null
        showToast({ message: `取消会议失败：${e.message}`, tone: 'error' })
        return false
      })
  }
  return draftDiscardPromise
}

async function cancel() {
  if (canceling.value || joining.value) return
  canceling.value = true
  const current = meeting.value
  const wasDraft = Boolean(
    current && current.role === 'host' && current.status === 'scheduled' && !isBookedMeeting(current)
  )
  const wasBooked = isBookedMeeting(current)
  try {
    const ok = await discardDraft()
    if (!ok) return
    if (wasDraft) showToast({ message: '已取消会议，记录已移除', tone: 'info' })
    else if (wasBooked) showToast({ message: '预约会议已保留在最近会议中', tone: 'info' })
    closeMic()
    await router.push('/')
  } finally {
    canceling.value = false
  }
}

onBeforeRouteLeave(async () => {
  if (joining.value || draftDiscarded) return true
  /* 未通过「取消」按钮离开（返回、点侧栏等）时也清理立即发起的会议草稿；预约会议会保留 */
  return discardDraft()
})

async function copyInvite() {
  if (!meeting.value) return
  const link = inviteUrl(meeting.value.inviteCode || meeting.value.id)
  const ok = await copyText(link)
  showToast(
    ok
      ? { message: '邀请链接已复制', tone: 'success' }
      : { message: '复制失败，请手动复制', tone: 'error' }
  )
}

onMounted(load)

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = null
  closeMic()
  if (audioCtx) {
    audioCtx.close()
    audioCtx = null
  }
})
</script>

<template>
  <PageHeader
    eyebrow="PRE-JOIN · 会前预览"
    :title="meeting ? meeting.title : '会前预览'"
    :meta="meta"
  >
    <template #actions>
      <FpButton variant="ghost" :loading="canceling" :disabled="joining" @click="cancel">取消</FpButton>
      <FpButton variant="glass" :disabled="!meeting" @click="recheck">
        <Icon name="refresh-cw" :size="16" />重新检测
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在准备会前预览…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>无法打开这场会议</strong>
    <span>{{ error }}</span>
    <div class="state-actions">
      <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
      <FpButton size="sm" variant="ghost" @click="router.push('/')">返回首页</FpButton>
    </div>
  </div>

  <div v-else-if="meeting" class="prejoin-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>麦克风</h2>
        </div>
        <FpTag :type="permissionLabel === '已授权' ? 'success' : 'warning'" size="sm">
          {{ permissionLabel }}
        </FpTag>
      </div>

      <div class="label">输入设备</div>
      <FpSelect v-model="mic" :options="deviceOptions" @change="onMicChange" />

      <div class="prejoin-denoise">
        <div class="label">降噪模式</div>
        <FpSegmented
          :model-value="denoise"
          :items="denoiseItems"
          size="sm"
          @update:model-value="changeDenoise"
        />
        <p class="t-hint">
          {{ denoiseHint }}
          <template v-if="denoise === 'enhanced' && enhancedEngine"> 当前引擎：{{ engineLabel(enhancedEngine) }}。</template>
        </p>
      </div>

      <div class="meter-row">
        <div class="meter">
          <i
            v-for="index in meterCount"
            :key="index"
            :class="{
              on: index <= activeBars,
              hot: index <= activeBars && level > 0.86 && index > meterCount * 0.7
            }"
          />
        </div>
        <span class="meter-db mono">{{ dbText }}</span>
      </div>

      <div v-if="deviceError" class="prejoin-warn">
        <Icon name="alert-triangle" :size="15" />
        <span>{{ deviceError }}</span>
      </div>

      <div class="toggle-row">
        <div>
          <div class="t-label">实时监听（返听）</div>
          <div class="t-hint">打开后可实时试听当前降噪效果，建议佩戴耳机，外放可能产生啸叫</div>
        </div>
        <FpSwitch
          :model-value="monitorOn"
          size="sm"
          label="实时监听（返听）"
          @update:model-value="toggleMonitor"
        />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">入会时静音</div>
        </div>
        <FpSwitch v-model="muteOnJoin" size="sm" />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">本地录音</div>
        </div>
        <FpSwitch v-model="recordOnJoin" size="sm" :disabled="meeting.recording === false" />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">实时字幕</div>
        </div>
        <FpSwitch v-model="captionOnJoin" size="sm" />
      </div>

      <div v-if="needConsent" class="consent-row">
        <label class="consent-label">
          <input v-model="consent" type="checkbox" />
          <span>本次会议会录音。录音文件只保存在主持人这一侧，用于生成会后文字稿，参会者设备不会留录音。</span>
        </label>
        <p v-if="!consent" class="consent-hint">勾选后才能{{ isHost ? '开始会议' : '加入会议' }}</p>
      </div>

      <div class="prejoin-join">
        <FpButton
          class="prejoin-primary"
          variant="primary"
          size="lg"
          :loading="joining"
          :disabled="!canJoin"
          @click="join"
        >
          {{ primaryLabel }}
        </FpButton>
      </div>
    </FpCard>

    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>会前自检</h2>
        </div>
        <FpTag :type="readyCount === checks.length ? 'success' : 'warning'" size="sm">
          {{ readyCount }}/{{ checks.length }} 通过
        </FpTag>
      </div>

      <div class="checklist">
        <div v-for="item in checks" :key="item.key" class="check-item" :class="{ warn: !item.ok }">
          <span class="ico-slot"><Icon :name="item.icon" :size="16" /></span>
          <span>{{ item.label }}</span>
          <span class="check-val">{{ item.value }}</span>
        </div>
      </div>

      <div class="divider" />

      <div class="prejoin-info">
        <div class="info-row">
          <span>会议号</span>
          <strong class="mono">{{ meeting.meetingNo ? fmtMeetingNo(meeting.meetingNo) : '—' }}</strong>
        </div>
        <div v-if="isBookedMeeting(meeting)" class="info-row">
          <span>预约时间</span>
          <strong>{{ meeting.startedAt }}</strong>
        </div>
        <div class="info-row">
          <span>主持人</span>
          <strong>{{ meeting.members && meeting.members.length ? meeting.members[0] : displayName() }}</strong>
        </div>
        <div class="info-row">
          <span>身份</span>
          <strong>{{ isHost ? '主持人' : '参会者' }}</strong>
        </div>
        <div class="info-row">
          <span>邀请</span>
          <button type="button" class="link-btn" @click="copyInvite">复制邀请链接</button>
        </div>
      </div>
    </FpCard>

    <FpCard v-if="agenda.length" class="glass-card agenda-preview reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>会议议程</h2>
          <p>会中会按议题显示倒计时，由主持人切换当前议题</p>
        </div>
        <span class="meeting-count">{{ agenda.length }} 项</span>
      </div>
      <div class="agenda-preview-list">
        <div v-for="(item, index) in agenda" :key="item.id || index" class="agenda-preview-item">
          <span class="agenda-preview-no mono">{{ index + 1 }}</span>
          <strong>{{ item.title }}</strong>
          <span class="agenda-preview-min">{{ item.durationMin }} 分钟</span>
        </div>
      </div>
    </FpCard>
  </div>
</template>

<style scoped>
.agenda-preview { grid-column: 1 / -1; }
.agenda-preview-list { display: flex; flex-direction: column; }
.agenda-preview-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid var(--color-border);
  font-size: var(--text-md);
}
.agenda-preview-item:last-child { border-bottom: 0; }
.agenda-preview-no {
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
.agenda-preview-item strong { flex: 1; min-width: 0; font-weight: 600; }
.agenda-preview-min { flex-shrink: 0; font-size: var(--text-xs); color: var(--color-text-tertiary); }
.consent-row { margin-top: 14px; }
.consent-label {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: var(--text-md);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
  cursor: pointer;
}
.prejoin-denoise { margin-top: 14px; }
.prejoin-denoise .fp-segmented { width: 100%; }
.prejoin-denoise .label { margin-bottom: 8px; }
.t-hint {
  margin: 6px 0 0;
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--color-text-tertiary);
}
.toggle-row .t-hint { margin-top: 3px; }
.consent-label input {
  appearance: none;
  -webkit-appearance: none;
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  margin: 2px 0 0;
  display: inline-grid;
  place-content: center;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 5px;
  background: var(--glass-bg-input);
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}
.consent-label input::before {
  content: '';
  width: 9px;
  height: 5px;
  margin-top: -2px;
  border-left: 2px solid #fff;
  border-bottom: 2px solid #fff;
  transform: rotate(-45deg) scale(0);
  transition: transform 0.12s ease;
}
.consent-label input:checked {
  background: var(--color-accent);
  border-color: var(--color-accent);
}
.consent-label input:checked::before { transform: rotate(-45deg) scale(1); }
.consent-label input:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.consent-hint {
  margin: 6px 0 0 24px;
  font-size: var(--text-sm);
  color: var(--color-warning);
}
</style>
