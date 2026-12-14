<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { DB } from '../data/mock'
import { API } from '../data/api'

const router = useRouter()

const mic = ref(DB.devices[0].id)
const aec = ref(true)
const agc = ref(true)
const ans = ref(true)
const denoise = ref('basic')
const checking = ref(false)

const checks = ref(DB.checks.map((item) => ({ ...item })))
const deviceOptions = DB.devices.map((device) => ({
  label: `${device.name} · ${device.kind}`,
  value: device.id
}))

/* ---- 电平与波形：真实项目里由 TRTC AUDIO_VOLUME 事件驱动 ---- */
const level = ref(0.45)
const tick = ref(0)
let tickTimer = null

onMounted(() => {
  tickTimer = setInterval(() => {
    tick.value += 1
    const phase = tick.value * 0.11
    const speech = Math.sin(phase) * 0.5 + 0.5
    const syllable = Math.abs(Math.sin(phase * 4.6)) * 0.55
    level.value = denoise.value === 'off'
      ? 0.02
      : Math.min(1, speech * 0.55 + syllable * 0.4 + Math.random() * 0.12)
  }, 90)
})

onBeforeUnmount(() => {
  if (tickTimer) clearInterval(tickTimer)
})

const meterCount = 30
const activeBars = computed(() => Math.round(level.value * meterCount))
const dbText = computed(() =>
  level.value < 0.04 ? '-∞ dB' : `-${Math.round(60 - level.value * 58)} dB`
)
const wave = computed(() =>
  Array.from({ length: 64 }, (_, index) => {
    const distance = Math.abs(index - 32) / 32
    const envelope = 1 - distance * distance * 0.55
    const noise = 0.35 + ((Math.sin(tick.value * 0.6 + index * 0.8) + 1) / 2) * 0.65
    return Math.max(4, level.value * 104 * envelope * noise)
  })
)

const denoiseOptions = [
  { value: 'off', label: '关闭', desc: '保持原始声音，适合录音棚或独立安静房间。' },
  { value: 'basic', label: '基础降噪', desc: 'SDK 内置，几乎无额外延迟，覆盖键盘、风扇、空调。' },
  { value: 'ai', label: '增强降噪', desc: '本地 AI 模型，抑制瞬态噪声更彻底，需要额外打包插件资源。', tag: 'rtc-ai-denoiser' }
]

function setDenoise(value) {
  denoise.value = value
  if (value === 'ai') {
    showToast({ message: '增强降噪已开启，首帧加载约需 1 秒', tone: 'info' })
  } else if (value === 'off') {
    showToast({ message: '降噪已关闭，将保留完整环境声', tone: 'warning' })
  } else {
    showToast({ message: '降噪档位：基础降噪', tone: 'success' })
  }
}

function onMicChange(value) {
  const device = DB.devices.find((item) => item.id === value)
  showToast({
    message: `已切换到 ${device ? device.name : '新设备'}，会议中切换会记录一次音轨事件`,
    tone: 'warning'
  })
}

async function recheck() {
  checking.value = true
  const res = await API.checkDevices()
  checking.value = false
  const network = checks.value.find((item) => item.key === 'network')
  if (network) network.value = `${res.data.latencyMs} ms · ${res.data.packetLoss}% 丢包`
  showToast({ message: '检测完成：回声消除与网络均正常', tone: 'success' })
}
</script>

<template>
  <PageHeader
    eyebrow="STEP 01 · 会前检查"
    title="设备检测"
    sub="入会前确认麦克风、回声消除和网络状态。检测只在本机进行，不会上传任何音频。"
  >
    <template #actions>
      <FpButton variant="glass" :loading="checking" @click="recheck">
        <Icon name="refresh-cw" :size="16" />重新检测
      </FpButton>
      <FpButton variant="primary" @click="router.push('/room')">
        进入会议室<Icon name="chevron-right" :size="16" />
      </FpButton>
    </template>
  </PageHeader>

  <div class="device-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>输入设备</h2>
          <p>说话时电平条应有明显起伏</p>
        </div>
        <FpTag type="success" size="sm">已授权</FpTag>
      </div>

      <div class="label">麦克风</div>
      <FpSelect v-model="mic" :options="deviceOptions" @change="onMicChange" />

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
        <FpSwitch v-model="aec" />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">自动增益 AGC</div>
          <div class="t-sub">自动拉平远近场音量，建议保持开启</div>
        </div>
        <FpSwitch v-model="agc" />
      </div>
      <div class="toggle-row">
        <div>
          <div class="t-label">基础降噪 ANS</div>
          <div class="t-sub">抑制风扇、空调等稳态噪声</div>
        </div>
        <FpSwitch v-model="ans" />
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

      <div class="wave" :class="{ paused: denoise === 'off' }">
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
        <FpTag type="warning" size="sm">增强降噪约增加 20 ms 延迟</FpTag>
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
