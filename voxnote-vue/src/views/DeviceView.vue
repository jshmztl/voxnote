<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { listAudioInputs, stopStream } from '../utils/audio'

const router = useRouter()

const mic = ref('')
const deviceOptions = ref([])
const aec = ref(true)
const agc = ref(true)
const ans = ref(true)
const denoise = ref('basic')
const checking = ref(false)
const initializing = ref(true)
const deviceError = ref('')

const checks = ref([
  { key: 'permission', label: '麦克风权限', value: '待授权', ok: false, icon: 'shield-check' },
  { key: 'device', label: '输入设备', value: '—', ok: false, icon: 'mic' },
  { key: 'echo', label: '回声消除', value: '—', ok: false, icon: 'check-circle' },
  { key: 'network', label: '网络质量', value: '检测中…', ok: false, icon: 'wifi' },
  { key: 'env', label: '环境噪声', value: '等待采样', ok: false, icon: 'volume-2' }
])

/* ---- 真实麦克风：电平与底噪都来自 WebAudio 采样 ---- */
const level = ref(0)
const rmsDb = ref(-100)
let audioStream = null
let audioCtx = null
let analyser = null
let rafId = null
let sampleBuf = null

function setCheck(key, patch) {
  const item = checks.value.find((entry) => entry.key === key)
  if (item) Object.assign(item, patch)
}

function micIdOf(stream) {
  if (!stream) return ''
  const track = stream.getAudioTracks()[0]
  const settings = track && track.getSettings ? track.getSettings() : {}
  return settings.deviceId || ''
}

async function refreshDevices() {
  const inputs = await listAudioInputs()
  deviceOptions.value = inputs.map((device) => ({
    label: `${device.name} · ${device.kind}`,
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

function startAnalyser() {
  if (!audioStream) return
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    audioCtx = new Ctx()
  }
  if (audioCtx.state === 'suspended') audioCtx.resume()
  analyser = audioCtx.createAnalyser()
  analyser.fftSize = 1024
  sampleBuf = new Float32Array(analyser.fftSize)
  audioCtx.createMediaStreamSource(audioStream).connect(analyser)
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

async function openMic(deviceId) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    deviceError.value = '当前环境不支持麦克风采集，请用 localhost 或 HTTPS 打开'
    initializing.value = false
    return
  }
  closeMic()
  try {
    const exact = deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined
    audioStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: exact,
        echoCancellation: aec.value,
        noiseSuppression: denoise.value !== 'off',
        autoGainControl: agc.value
      }
    })
    deviceError.value = ''
    const track = audioStream.getAudioTracks()[0]
    const settings = track && track.getSettings ? track.getSettings() : {}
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
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
    deviceError.value = denied
      ? '麦克风权限被拒绝，请在地址栏重新允许后点击「重新检测」'
      : `无法打开麦克风：${err && err.message ? err.message : '未知错误'}`
    setCheck('permission', { value: '未授权', ok: false })
  } finally {
    initializing.value = false
  }
}

function closeMic() {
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

const denoiseOptions = [
  { value: 'off', label: '关闭', desc: '保持原始声音，适合录音棚或独立安静房间。' },
  { value: 'basic', label: '基础降噪', desc: '浏览器噪声抑制，几乎无额外延迟，覆盖键盘、风扇、空调。' },
  { value: 'ai', label: '增强降噪', desc: '本地 AI 模型，抑制瞬态噪声更彻底，需要额外打包插件资源。', tag: 'rtc-ai-denoiser' }
]

async function applyConstraint(patch) {
  if (!audioStream) return
  const track = audioStream.getAudioTracks()[0]
  if (track && track.applyConstraints) {
    try {
      await track.applyConstraints(patch)
    } catch (e) {
      /* 设备不支持时忽略 */
    }
  }
}

function setDenoise(value) {
  denoise.value = value
  applyConstraint({ noiseSuppression: value !== 'off' })
  if (value === 'ai') {
    showToast({ message: '增强降噪需加载 rtc-ai-denoiser，当前先用浏览器噪声抑制', tone: 'info' })
  } else if (value === 'off') {
    showToast({ message: '降噪已关闭，将保留完整环境声', tone: 'warning' })
  } else {
    showToast({ message: '降噪档位：基础降噪', tone: 'success' })
  }
}

function toggleAec(value) {
  aec.value = value
  applyConstraint({ echoCancellation: value })
  setCheck('echo', { value: value ? '已启用' : '未启用', ok: value })
}

function toggleAgc(value) {
  agc.value = value
  applyConstraint({ autoGainControl: value })
}

function toggleAns(value) {
  ans.value = value
  if (value) denoise.value = 'basic'
  else denoise.value = 'off'
  applyConstraint({ noiseSuppression: value })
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

onMounted(async () => {
  await openMic('')
  await probeNetwork()
})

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
    eyebrow="SETTINGS · 设备自检"
    title="设备检测"
    sub="会前预览里会自动做同样的检测；这里是完整的诊断工具，改动只影响本机。"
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
    <strong>麦克风不可用</strong>
    <span>{{ deviceError }}</span>
    <FpButton size="sm" variant="glass" @click="openMic(mic)">重新授权</FpButton>
  </div>

  <div class="device-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>输入设备</h2>
          <p>说话时电平条应有明显起伏</p>
        </div>
        <FpTag :type="permissionLabel === '已授权' ? 'success' : 'warning'" size="sm">
          {{ permissionLabel }}
        </FpTag>
      </div>

      <div class="label">麦克风</div>
      <FpSelect
        v-model="mic"
        :options="deviceOptions"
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
          <div class="t-sub">外放时避免对方听到自己的回声</div>
        </div>
        <FpSwitch :model-value="aec" @update:model-value="toggleAec" />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">自动增益 AGC</div>
          <div class="t-sub">自动拉平远近场音量，建议保持开启</div>
        </div>
        <FpSwitch :model-value="agc" @update:model-value="toggleAgc" />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">基础降噪 ANS</div>
          <div class="t-sub">抑制风扇、空调等稳态噪声</div>
        </div>
        <FpSwitch :model-value="ans" @update:model-value="toggleAns" />
      </div>

      <div class="divider" />
      <p class="card-body-note">
        会议中切换设备会中断当前音轨约 1 秒，系统会在时间轴里记录一次「设备变更」事件，便于事后解释录音缺口。
      </p>
    </FpCard>

    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>实时波形</h2>
          <p>请用正常音量说一句话</p>
        </div>
        <span class="badge neutral mono">48 kHz · 单声道</span>
      </div>

      <div class="wave" :class="{ paused: level < 0.02 }">
        <i
          v-for="(height, index) in wave"
          :key="index"
          :style="{ height: `${height}px`, opacity: Math.min(0.95, 0.35 + level) }"
        />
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
          <p>同一时间只启用一套降噪，叠加会导致断字与发闷</p>
        </div>
        <FpTag type="warning" size="sm">增强降噪需插件支持</FpTag>
      </div>

      <div class="denoise-options">
        <button
          v-for="option in denoiseOptions"
          :key="option.value"
          type="button"
          class="denoise-opt"
          :class="{ on: denoise === option.value }"
          @click="setDenoise(option.value)"
        >
          <strong>{{ option.label }}</strong>
          <span>{{ option.desc }}</span>
          <span v-if="option.tag" class="tag">
            <FpTag size="sm" effect="plain" tone="blue">{{ option.tag }}</FpTag>
          </span>
        </button>
      </div>
    </FpCard>
  </div>
</template>
