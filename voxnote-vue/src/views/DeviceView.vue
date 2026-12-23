<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { listAudioInputs, listAudioOutputs, playTestTone, stopStream, describeMicError, deviceLabel } from '../utils/audio'
import { createEnhancedMic, engineLabel } from '../data/denoise'

const router = useRouter()

const mic = ref('')
const deviceOptions = ref([])
const aec = ref(true)
const agc = ref(true)
const denoise = ref('standard')
const enhancedEngine = ref('')
const checking = ref(false)
const initializing = ref(true)
const deviceError = ref('')
const deviceErrorTitle = ref('')

const checks = ref([
  { key: 'permission', label: '麦克风权限', value: '待授权', ok: false, icon: 'shield-check' },
  { key: 'device', label: '输入设备', value: '—', ok: false, icon: 'mic' },
  { key: 'echo', label: '回声消除', value: '—', ok: false, icon: 'check-circle' },
  { key: 'network', label: '网络质量', value: '检测中…', ok: false, icon: 'wifi' },
  { key: 'env', label: '环境噪声', value: '等待采样', ok: false, icon: 'volume-2' }
])

/* 扬声器：自检页也做一次真实试听，输出设备切换后才能确认声音到底从哪出来 */
const speaker = ref('')
const speakerOptions = ref([])
const speakerTesting = ref(false)

/* ---- 真实麦克风：电平与底噪都来自 WebAudio 采样 ---- */
const level = ref(0)
const rmsDb = ref(-100)
/* 实时监听：把当前档位处理后的麦克风声音送到默认输出，便于戴耳机直接对比三档听感 */
const monitorOn = ref(false)
let audioStream = null
/* 增强降噪链路：analyser 直接分析处理后的流，波形与底噪反映真实降噪效果 */
let enhancedMic = null
let audioCtx = null
let analyser = null
let sourceNode = null
let monitorNode = null
let rafId = null
let sampleBuf = null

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
  const inputs = await listAudioInputs()
  deviceOptions.value = inputs.map((device) => ({
    label: deviceLabel(device),
    value: device.id
  }))
  if (!deviceOptions.value.length) {
    deviceOptions.value = [{ label: '系统默认麦克风', value: 'default' }]
  }
  const current = micIdOf(audioStream)
  if (current && deviceOptions.value.some((item) => item.value === current)) {
    mic.value = current
  } else if (!deviceOptions.value.some((item) => item.value === mic.value)) {
    mic.value = deviceOptions.value[0].value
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
    /* 连接失败时保持静默，不影响波形检测 */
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
  if (value) connectMonitor()
  else disconnectMonitor()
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

let quietFrames = []
let envReported = false

function loop() {
  rafId = requestAnimationFrame(loop)
  if (!analyser) return
  analyser.getFloatTimeDomainData(sampleBuf)
  let sum = 0
  for (let i = 0; i < sampleBuf.length; i += 1) sum += sampleBuf[i] * sampleBuf[i]
  const rms = Math.sqrt(sum / sampleBuf.length)

  /* 放大到 0–1 便于电平条与波形使用，dB 仍按真实 rms 计算 */
  const next = Math.min(1, rms * 6)
  level.value = level.value * 0.72 + next * 0.28
  rmsDb.value = rms > 0.00001 ? 20 * Math.log10(rms) : -100

  quietFrames.push(rms)
  if (quietFrames.length > 240) quietFrames.shift()
  if (!envReported && quietFrames.length >= 120) {
    envReported = true
    const sorted = [...quietFrames].sort((a, b) => a - b)
    const floor = sorted[Math.floor(sorted.length * 0.1)]
    const db = floor > 0.00001 ? 20 * Math.log10(floor) : -100
    const ok = db < -45
    setCheck('env', {
      value: `${Math.round(db)} dB FS · ${ok ? '安静' : '略高'}`,
      ok
    })
  }
}

async function refreshSpeakers() {
  const outputs = await listAudioOutputs()
  speakerOptions.value = outputs.map((device) => ({
    label: deviceLabel(device),
    value: device.id
  }))
  if (!speakerOptions.value.length) {
    speakerOptions.value = [{ label: '系统默认扬声器', value: 'default' }]
  }
  if (!speakerOptions.value.some((item) => item.value === speaker.value)) {
    speaker.value = speakerOptions.value[0].value
  }
}

async function testSpeaker() {
  if (speakerTesting.value) return
  speakerTesting.value = true
  try {
    const mode = await playTestTone(speaker.value)
    showToast({
      message:
        mode === 'none'
          ? '当前环境不支持播放测试音'
          : mode === 'sink'
            ? '测试音已送到所选扬声器'
            : '当前环境只能从默认扬声器播放',
      tone: mode === 'sink' ? 'success' : 'warning'
    })
  } finally {
    speakerTesting.value = false
  }
}

async function openMic(deviceId) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    deviceError.value = '当前环境不支持麦克风采集，请用 localhost 或 HTTPS 打开'
    initializing.value = false
    return
  }
  closeMic()
  try {
    let settings = {}
    if (denoise.value === 'enhanced') {
      /* 增强档：本地 WASM 处理后的流既是试听源，也是波形与底噪的分析源 */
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
          echoCancellation: aec.value,
          noiseSuppression: denoise.value !== 'off',
          autoGainControl: agc.value
        }
      })
      const track = audioStream.getAudioTracks()[0]
      settings = track && track.getSettings ? track.getSettings() : {}
      enhancedEngine.value = ''
    }
    deviceError.value = ''
    deviceErrorTitle.value = ''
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
    await refreshSpeakers()
  } catch (err) {
    /* 增强降噪初始化失败：回退标准降噪，而不是判定麦克风不可用 */
    if (denoise.value === 'enhanced') {
      denoise.value = 'standard'
      enhancedEngine.value = ''
      showToast({ message: '增强降噪不可用，已回退标准降噪', tone: 'warning' })
      await openMic(deviceId)
      return
    }
    const info = describeMicError(err)
    deviceErrorTitle.value = info.title
    deviceError.value = info.message
    setCheck('permission', { value: info.label, ok: false })
  } finally {
    initializing.value = false
  }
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

async function probeNetwork() {
  try {
    const rtt = await API.ping()
    setCheck('network', {
      value: `${rtt} ms · ${rtt < 120 ? '良好' : rtt < 300 ? '一般' : '较差'}`,
      ok: rtt < 300
    })
  } catch (e) {
    setCheck('network', { value: '接口不可达', ok: false })
  }
}

const meterCount = 30
const activeBars = computed(() => Math.round(level.value * meterCount))
const dbText = computed(() => (rmsDb.value <= -99 ? '-∞ dB' : `${Math.round(rmsDb.value)} dB`))
const wave = computed(() =>
  Array.from({ length: 64 }, (_, index) => {
    const distance = Math.abs(index - 32) / 32
    const envelope = 1 - distance * distance * 0.55
    const center = 1 - distance * distance
    return Math.max(4, level.value * 116 * envelope * (0.55 + center * 0.75))
  })
)

const permissionLabel = computed(() => {
  const item = checks.value.find((entry) => entry.key === 'permission')
  return item.ok ? '已授权' : '待授权'
})

const micTitle = computed(() => {
  const item = deviceOptions.value.find((entry) => entry.value === mic.value)
  return item ? item.label : ''
})
const speakerTitle = computed(() => {
  const item = speakerOptions.value.find((entry) => entry.value === speaker.value)
  return item ? item.label : ''
})

/* 降噪三档，全部零成本：
 * 标准档用浏览器 3A 的噪声抑制；增强档在本地跑 DeepFilterNet3 WASM 神经网络，
 * 初始化失败或算力不足时自动回退标准降噪，不启用 TRTC 按分钟计费的 AI 降噪。 */
const denoiseOptions = [
  {
    value: 'off',
    label: '关闭',
    desc: '关闭软件降噪，仅保留回声消除与自动增益，适合安静房间或自带硬件降噪的麦克风。'
  },
  {
    value: 'standard',
    label: '标准降噪',
    desc: '浏览器轻量稳态降噪，主要压低风扇、空调等持续底噪；对键盘鼠标等突发噪声作用有限。'
  },
  {
    value: 'enhanced',
    label: '增强降噪',
    desc: '本地 WASM 神经网络（DeepFilterNet3，48 kHz 全带宽），保留高频并抑制键盘鼠标等突发噪声；初始化失败或算力不足时自动回退标准降噪。',
    tag: 'DeepFilterNet3 · 零费用'
  }
]

async function applyConstraint(patch) {
  if (!audioStream) return
  if (enhancedMic) {
    /* 增强档是自定义音轨，track 约束改不动它，改参数就重建整条链路 */
    await openMic(mic.value)
    return
  }
  const track = audioStream.getAudioTracks()[0]
  if (track && track.applyConstraints) {
    try {
      await track.applyConstraints(patch)
    } catch (e) {
      /* 设备不支持时忽略 */
    }
  }
}

async function setDenoise(value) {
  if (value === denoise.value) return
  denoise.value = value
  await openMic(mic.value)
  /* openMic 失败时会回退标准降噪或给出错误提示，这里不再弹重复的成功提示 */
  if (denoise.value !== value || deviceError.value) return
  if (value === 'off') {
    showToast({ message: '降噪已关闭，将保留完整环境声', tone: 'warning' })
  } else if (value === 'enhanced') {
    showToast({
      message: `增强降噪已开启${enhancedEngine.value ? ` · 本地 ${engineLabel(enhancedEngine.value)}` : ''}`,
      tone: 'success'
    })
  } else {
    showToast({ message: '降噪档位：标准降噪', tone: 'success' })
  }
}

async function toggleAec(value) {
  /* 增强档固定使用回声消除，避免关掉后产生啸叫 */
  if (denoise.value === 'enhanced') return
  aec.value = value
  await applyConstraint({ echoCancellation: value })
  setCheck('echo', { value: value ? '已启用' : '未启用', ok: value })
}

async function toggleAgc(value) {
  /* 增强档使用 DeepFilterNet3 的后置自动增益，不再使用采集端 AGC */
  if (denoise.value === 'enhanced') return
  agc.value = value
  await applyConstraint({ autoGainControl: value })
}

async function onMicChange(value) {
  const device = deviceOptions.value.find((item) => item.value === value)
  showToast({
    message: `已切换到 ${device ? device.label : '新设备'}，会议中切换会记录一次音轨事件`,
    tone: 'warning'
  })
  await openMic(value)
}

async function recheck() {
  checking.value = true
  envReported = false
  quietFrames = []
  await probeNetwork()
  await openMic(mic.value)
  checking.value = false
  const failed = checks.value.filter((item) => !item.ok)
  showToast({
    message: failed.length
      ? `检测完成，${failed.map((item) => item.label).join('、')} 需要处理`
      : '检测完成：权限、回声消除与网络均正常',
    tone: failed.length ? 'warning' : 'success'
  })
}

/* 热插拔：设备变化后重新枚举，拔掉的设备不会一直留在下拉框里 */
function handleDeviceChange() {
  refreshDevices().catch(() => {})
  refreshSpeakers().catch(() => {})
}

onMounted(async () => {
  await openMic('')
  await probeNetwork()
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange)
  }
})

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = null
  if (navigator.mediaDevices && navigator.mediaDevices.removeEventListener) {
    navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange)
  }
  closeMic()
  if (audioCtx) {
    audioCtx.close()
    audioCtx = null
  }
})
</script>

<template>
  <PageHeader
    eyebrow="SETTINGS · 设备检测"
    title="设备检测"
  >
    <template #actions>
      <FpButton variant="glass" :loading="checking" @click="recheck">
        <Icon name="refresh-cw" :size="16" />重新检测
      </FpButton>
      <FpButton variant="primary" @click="router.push('/settings')">
        返回设置<Icon name="chevron-right" :size="16" />
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="deviceError" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>{{ deviceErrorTitle || '麦克风不可用' }}</strong>
    <span>{{ deviceError }}</span>
    <FpButton size="sm" variant="glass" @click="openMic(mic)">重新授权</FpButton>
  </div>

  <div class="device-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>输入设备</h2>
        </div>
        <FpTag :type="permissionLabel === '已授权' ? 'success' : 'warning'" size="sm">
          {{ permissionLabel }}
        </FpTag>
      </div>

      <div class="label">麦克风</div>
      <FpSelect
        v-model="mic"
        :options="deviceOptions"
        :title="micTitle"
        :placeholder="initializing ? '正在检测麦克风…' : '未发现麦克风'"
        @change="onMicChange"
      />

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

      <div class="toggle-row">
        <div>
          <div class="t-label">回声消除 AEC</div>
          <div v-if="denoise === 'enhanced'" class="t-hint">增强降噪固定启用回声消除</div>
        </div>
        <FpSwitch
          :model-value="denoise === 'enhanced' || aec"
          :disabled="denoise === 'enhanced'"
          label="回声消除 AEC"
          @update:model-value="toggleAec"
        />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">自动增益 AGC</div>
          <div v-if="denoise === 'enhanced'" class="t-hint">增强降噪使用模型后置自动增益</div>
        </div>
        <FpSwitch
          :model-value="denoise === 'enhanced' || agc"
          :disabled="denoise === 'enhanced'"
          label="自动增益 AGC"
          @update:model-value="toggleAgc"
        />
      </div>

      <div class="divider" />

      <div class="label">扬声器</div>
      <div class="speaker-row">
        <FpSelect v-model="speaker" :options="speakerOptions" :title="speakerTitle" placeholder="选择扬声器" />
        <FpButton variant="glass" :loading="speakerTesting" @click="testSpeaker">
          <Icon name="volume-2" :size="16" />试听
        </FpButton>
      </div>
    </FpCard>

    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>实时波形</h2>
        </div>
        <span class="badge neutral mono">48 kHz · 单声道</span>
      </div>

      <div class="wave" :class="{ paused: level < 0.02 }">
        <i
          v-for="(height, index) in wave"
          :key="index"
          :style="{ height: `${height}px`, opacity: Math.min(0.95, 0.35 + level) }"
        />
        <span v-if="level < 0.02" class="wave-hint">对着麦克风说句话，波形会实时起伏</span>
      </div>

      <div class="checklist">
        <div
          v-for="item in checks"
          :key="item.key"
          class="check-item"
          :class="{ warn: !item.ok }"
        >
          <span class="ico-slot"><Icon :name="item.icon" :size="16" /></span>
          <span>{{ item.label }}</span>
          <span class="check-val">{{ item.value }}</span>
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card span-2 reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>降噪档位</h2>
        </div>
        <FpTag :tone="denoise === 'enhanced' ? 'green' : denoise === 'standard' ? 'blue' : 'default'" size="sm">
          {{ denoise === 'enhanced'
            ? `本地 WASM · ${enhancedEngine ? engineLabel(enhancedEngine) : '加载中'}`
            : denoise === 'standard'
              ? '浏览器 3A · 零延迟'
              : '已关闭 · 保留原始声音' }}
        </FpTag>
      </div>

      <div class="denoise-options">
        <button
          v-for="option in denoiseOptions"
          :key="option.value"
          type="button"
          class="denoise-opt"
          :class="{ on: denoise === option.value }"
          :aria-pressed="denoise === option.value"
          @click="setDenoise(option.value)"
        >
          <strong>{{ option.label }}</strong>
          <span>{{ option.desc }}</span>
          <span v-if="option.tag" class="tag">
            <FpTag size="sm" effect="plain" tone="blue">{{ option.tag }}</FpTag>
          </span>
        </button>
      </div>

      <div class="toggle-row monitor-row">
        <div>
          <div class="t-label">实时监听对比</div>
          <div class="t-hint">建议佩戴耳机后切换档位，直接听出关闭 / 标准 / 增强的差异；外放可能产生啸叫</div>
        </div>
        <FpSwitch
          :model-value="monitorOn"
          label="实时监听对比"
          @update:model-value="toggleMonitor"
        />
      </div>
    </FpCard>
  </div>
</template>

<style scoped>
.speaker-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.speaker-row :deep(.fp-select) {
  flex: 1;
}
.monitor-row {
  margin-top: 14px;
  padding-top: 14px;
  align-items: center;
}
.t-hint {
  margin-top: 4px;
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--color-text-tertiary);
}
</style>
