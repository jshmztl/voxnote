<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { resolveMeetingId } from '../data/session'

const route = useRoute()
const router = useRouter()

const meetingId = ref('')
const meeting = ref(null)
const participants = ref([])
const segments = ref([])
const history = ref([])
const loading = ref(true)
const error = ref('')

const format = ref('srt')
const range = ref('all')
const content = ref('final')
const size = ref(40)
const color = ref('#FFFFFF')
const position = ref('bottom')
const showWho = ref(true)
const shadow = ref(true)
const exporting = ref(false)

const formatCards = [
  { value: 'srt', title: 'SRT 字幕', desc: '通用兼容，保留文本与时间', icon: 'file-text' },
  { value: 'ass', title: 'ASS 样式字幕', desc: '字体、颜色、位置可进样式表', icon: 'captions' },
  { value: 'png', title: 'PNG 图片', desc: '按画布尺寸渲染字幕画面', icon: 'image' }
]

const rangeChips = [
  { value: 'all', label: '合并时间轴' },
  { value: 'per', label: '逐人轨' },
  { value: 'one', label: '仅当前段' }
]

const contentOptions = [
  { label: '定稿优先，缺失时用自动校正', value: 'final' },
  { label: '仅已定稿段落', value: 'finalonly' },
  { label: '包含识别原文（附注）', value: 'raw' }
]

const positionItems = [
  { label: '顶部', value: 'top' },
  { label: '居中', value: 'center' },
  { label: '底部', value: 'bottom' }
]

const colorOptions = [
  { value: '#FFFFFF', label: '纯白' },
  { value: '#0A84FF', label: '亮蓝' },
  { value: '#FF9500', label: '橙色' }
]

const formatName = { srt: 'SRT', ass: 'ASS', png: 'PNG' }
const previewTitle = computed(() => `导出预览 · ${formatName[format.value]}`)
const sizeTooltip = (value) => `${value} px`
const finalized = computed(() => segments.value.filter((seg) => seg.final).length)

function textOf(seg) {
  return seg.final || seg.post
}

function pName(pid) {
  const person = participants.value.find((item) => item.id === pid)
  return person ? person.name : '发言者'
}

function srtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},000`
}

function assTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.00`
}

const codeText = computed(() => {
  if (format.value === 'png') return ''
  const preview = segments.value.slice(0, 4)
  const suffix = segments.value.length > preview.length
    ? `\n\n… 共 ${segments.value.length} 段（此处仅预览前 ${preview.length} 段）`
    : ''

  if (format.value === 'srt') {
    const body = preview
      .map((seg, index) => `${index + 1}\n${srtTime(seg.start)} --> ${srtTime(seg.end)}\n${textOf(seg)}`)
      .join('\n\n')
    return `${body}${suffix}`
  }

  const header = [
    '[Script Info]',
    `Title: ${meeting.value ? meeting.value.title : '会议字幕'}`,
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BorderStyle, Outline, Shadow, Alignment, MarginV',
    'Style: Default,Source Han Sans SC,40,&H00FFFFFF,&H00000000,1,2,1,2,72',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, Text'
  ].join('\n')
  const lines = preview
    .map((seg) => `Dialogue: 0,${assTime(seg.start)},${assTime(seg.end)},Default,${pName(seg.pid)},${textOf(seg)}`)
    .join('\n')
  return `${header}\n${lines}${suffix}`
})

const stageStyle = computed(() => ({
  fontSize: `${size.value}px`,
  color: color.value,
  textShadow: shadow.value ? '0 2px 18px rgba(0, 0, 0, 0.75)' : 'none'
}))

const stageAlign = computed(() => {
  if (position.value === 'top') return 'flex-start'
  if (position.value === 'center') return 'center'
  return 'flex-end'
})

const whoColor = computed(() => (color.value === '#0A84FF' ? '#FFFFFF' : '#0A84FF'))

const sampleSeg = computed(() => segments.value[0] || null)

const summary = computed(() => {
  const rangeLabel = rangeChips.find((item) => item.value === range.value).label
  const count =
    range.value === 'one'
      ? 1
      : range.value === 'per'
        ? participants.value.length
        : segments.value.length
  const sizeText = format.value === 'png' ? 'PNG 尚未实现' : '按服务端生成结果为准'
  return `${rangeLabel} · ${count} 段 · ${sizeText}`
})

function stampNow() {
  const now = new Date()
  return `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

function saveContent(text, fileName) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

async function doExport() {
  if (exporting.value || !meetingId.value) return
  exporting.value = true
  try {
    const data = await API.createExport(meetingId.value, {
      type: format.value,
      range: range.value,
      content: content.value,
      showWho: showWho.value
    })
    history.value.unshift({
      id: data.exportId,
      name: data.fileName,
      type: formatName[format.value],
      size: data.size,
      at: stampNow(),
      status: 'done'
    })
    saveContent(data.content, data.fileName)
    showToast({ message: `${formatName[format.value]} 已生成并开始下载`, tone: 'success' })
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    exporting.value = false
  }
}

async function download(item) {
  try {
    await API.downloadExport(item)
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  }
}

function historyIcon(type) {
  if (type === 'PNG') return 'image'
  if (type === 'ASS') return 'captions'
  return 'file-text'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    meetingId.value = await resolveMeetingId(route.query.id)
    const [timeline, exports] = await Promise.all([
      API.fetchTimeline(meetingId.value),
      API.listExports(meetingId.value)
    ])
    meeting.value = timeline.meeting
    participants.value = timeline.participants || []
    segments.value = timeline.segments || []
    history.value = exports || []
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <PageHeader
    eyebrow="STEP 04 · 输出"
    title="导出"
    :sub="meeting
      ? `${meeting.title} · ${segments.length} 段字幕，其中 ${finalized} 段已定稿。未定稿段落将使用自动校正结果。`
      : '根据定稿结果生成字幕文件。'"
  >
    <template #actions>
      <FpButton variant="ghost" @click="router.push({ path: '/timeline', query: { id: meetingId } })">
        <Icon name="skip-back" :size="16" />返回时间轴
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在加载字幕与导出记录…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>导出数据加载失败</strong>
    <span>{{ error }}</span>
    <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
  </div>

  <div v-else class="export-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>导出格式</h2>
          <p>一次只导出一种格式</p>
        </div>
      </div>

      <div class="format-cards">
        <button
          v-for="card in formatCards"
          :key="card.value"
          type="button"
          class="format-card"
          :class="{ on: format === card.value }"
          @click="format = card.value"
        >
          <span class="fc-ico"><Icon :name="card.icon" :size="19" /></span>
          <span>
            <strong>{{ card.title }}</strong>
            <span>{{ card.desc }}</span>
          </span>
        </button>
      </div>

      <div class="divider" />

      <div class="label">导出范围</div>
      <div class="chips">
        <button
          v-for="chip in rangeChips"
          :key="chip.value"
          type="button"
          class="chip"
          :class="{ active: range === chip.value }"
          @click="range = chip.value"
        >
          {{ chip.label }}
        </button>
      </div>

      <div class="divider" />

      <div class="label">包含内容</div>
      <FpSelect v-model="content" :options="contentOptions" />

      <div class="divider" />
      <p class="card-body-note">
        多人同时讲话时允许时间重叠。合并时间轴适合播放器，逐人轨适合后续剪辑与逐人对照。
      </p>
    </FpCard>

    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>{{ previewTitle }}</h2>
          <p>
            {{ format === 'png'
              ? '1920 × 1080 · 字幕画面'
              : (sampleSeg ? `${srtTime(sampleSeg.start)} → ${srtTime(sampleSeg.end)}` : '暂无可导出的片段') }}
          </p>
        </div>
        <span class="badge neutral mono">{{ format === 'png' ? 'PNG · 2x' : 'UTF-8 · LF' }}</span>
      </div>

      <pre v-if="format !== 'png'" class="preview-code">{{ codeText || '暂无字幕片段' }}</pre>

      <div v-else>
        <div class="preview-stage" :style="{ alignItems: stageAlign }">
          <span class="frame-info mono">1920 × 1080 · PNG</span>
          <div class="sub-line" :style="stageStyle">
            <span v-if="showWho" class="who" :style="{ color: whoColor }">
              {{ sampleSeg ? pName(sampleSeg.pid) : '发言者' }}
            </span>
            {{ sampleSeg ? textOf(sampleSeg) : '暂无字幕内容' }}
          </div>
        </div>
        <p class="card-body-note" style="margin-top: 12px">
          预览与导出使用同一套布局参数，所见即所得。背景为示意，实际导出为透明底或纯色底可选。
        </p>
      </div>
    </FpCard>

    <div class="export-side">
      <FpCard class="glass-card reveal" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>样式</h2>
            <p>{{ format === 'png' ? '只影响 PNG 导出' : '仅 PNG 导出需要样式' }}</p>
          </div>
        </div>

        <div class="style-controls" :class="{ disabled: format !== 'png' }">
          <div class="field-row">
            <span class="label">字号</span>
            <span class="tiny">{{ size }} px</span>
          </div>
          <FpSlider
            v-model="size"
            :min="24"
            :max="72"
            :step="2"
            :format-tooltip="sizeTooltip"
            aria-label="字幕字号"
          />

          <div class="field-row" style="margin-top: 16px">
            <span class="label">颜色</span>
          </div>
          <div class="chips">
            <button
              v-for="option in colorOptions"
              :key="option.value"
              type="button"
              class="chip"
              :class="{ active: color === option.value }"
              @click="color = option.value"
            >
              <span class="swatch" :style="{ background: option.value }" />{{ option.label }}
            </button>
          </div>

          <div class="field-row" style="margin-top: 16px">
            <span class="label">位置</span>
          </div>
          <FpSegmented v-model="position" :items="positionItems" size="sm" />

          <div class="divider" />
          <div class="toggle-row" style="border: 0; padding: 0">
            <div>
              <div class="t-label">显示说话人</div>
              <div class="t-sub">在字幕前加姓名</div>
            </div>
            <FpSwitch v-model="showWho" size="sm" />
          </div>
          <div class="toggle-row">
            <div>
              <div class="t-label">描边阴影</div>
              <div class="t-sub">提高复杂背景可读性</div>
            </div>
            <FpSwitch v-model="shadow" size="sm" />
          </div>
        </div>
      </FpCard>

      <FpCard class="glass-card reveal" :bordered="false" shadow="never" style="margin-top: 16px">
        <div class="card-head">
          <div>
            <h2>生成</h2>
            <p>{{ summary }}</p>
          </div>
        </div>
        <FpButton variant="primary" class="btn-block" :loading="exporting" @click="doExport">
          <Icon name="download" :size="16" />{{ exporting ? '正在生成…' : '开始导出' }}
        </FpButton>
        <p class="card-body-note" style="margin: 12px 0 0">
          文件由服务端按当前定稿状态生成，完成后立即下载，历史记录保留 7 天。
        </p>
      </FpCard>

      <FpCard class="glass-card reveal" :bordered="false" shadow="never" style="margin-top: 16px">
        <div class="card-head">
          <div>
            <h2>历史导出</h2>
            <p>最近 3 次</p>
          </div>
        </div>
        <div class="history">
          <div v-for="item in history.slice(0, 3)" :key="item.id" class="history-item">
            <span class="hi-ico"><Icon :name="historyIcon(item.type)" :size="15" /></span>
            <div>
              <strong>{{ item.name }}</strong>
              <span>{{ item.type }} · {{ item.size }} · {{ item.at }}</span>
            </div>
            <FpButton size="sm" variant="glass" @click="download(item)">
              <Icon name="download" :size="13" />
            </FpButton>
          </div>
          <FpEmpty v-if="!history.length" description="还没有导出记录" :image-size="56" />
        </div>
      </FpCard>
    </div>
  </div>
</template>
