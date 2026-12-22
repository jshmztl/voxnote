<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { loadSettings } from '../data/settings'
import { fmtDuration } from '../utils/meeting'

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
/* 双语导出：off = 原文，en = 中译英，zh = 英译中；译文由服务端本地模型生成并缓存 */
const translateTo = ref('off')
/* 原始分轨音频：主持人可下载全部，参会者仅可下载本人音轨 */
const assets = ref([])
const downloadingAsset = ref('')
const mixing = ref(false)

/* 音频导出格式：mp4 = AAC 通用兼容（默认），mkv = Opus 无损封装，webm = 原始分轨不转换；
 * 合并多音轨支持 mp4 / mkv（统一编码 AAC，保证时间轴对齐与等长）；
 * 选择记在本地，下次进来保持上次的格式 */
const audioFormatOptions = [
  { value: 'mp4', label: 'MP4', hint: 'MP4 · AAC 编码，Windows / 手机 / 剪辑软件（PR）都能直接打开；支持合并多音轨' },
  { value: 'mkv', label: 'MKV', hint: 'MKV · 单轨为原始 Opus 无损封装；合并多音轨时统一转成 AAC' },
  { value: 'webm', label: 'WebM', hint: 'WebM · 原始分轨格式，不做转换（仅支持单轨下载）' }
]
const audioFormat = ref('mp4')
try {
  const savedFormat = localStorage.getItem('voxnote-export-format')
  if (audioFormatOptions.some((opt) => opt.value === savedFormat)) audioFormat.value = savedFormat
} catch (e) {
  /* 隐私模式下用默认 MP4 */
}
const audioFormatHint = computed(() => {
  const found = audioFormatOptions.find((opt) => opt.value === audioFormat.value)
  return found ? found.hint : audioFormatOptions[0].hint
})

function setAudioFormat(value) {
  if (!audioFormatOptions.some((opt) => opt.value === value)) return
  audioFormat.value = value
  try {
    localStorage.setItem('voxnote-export-format', value)
  } catch (e) {
    /* 忽略 */
  }
}

/* 导出目录（桌面端）：选择后音频等导出文件直接写到该目录；不选则走浏览器 / 系统默认下载 */
const exportDirCapable =
  typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.exportDir)
const exportDir = ref('')
try {
  exportDir.value = (exportDirCapable && localStorage.getItem('voxnote-export-dir')) || ''
} catch (e) {
  exportDir.value = ''
}

async function chooseExportDir() {
  if (!exportDirCapable) return
  try {
    const picked = await window.voxnote.exportDir.choose(exportDir.value || '')
    if (!picked || picked.canceled || !picked.dir) return
    exportDir.value = picked.dir
    try {
      localStorage.setItem('voxnote-export-dir', picked.dir)
    } catch (e) {
      /* 隐私模式下忽略 */
    }
    showToast({ message: '已设置导出目录，音频将保存到这里', tone: 'success' })
  } catch (e) {
    showToast({ message: (e && e.message) || '选择目录失败', tone: 'error' })
  }
}

function clearExportDir() {
  exportDir.value = ''
  try {
    localStorage.removeItem('voxnote-export-dir')
  } catch (e) {
    /* 忽略 */
  }
}

/* 选了导出目录时传给下载函数：绕过浏览器下载，直接由主进程写到所选目录，返回保存后的路径 */
async function saveBlobToDir(blob, fileName) {
  const buffer = await blob.arrayBuffer()
  const saved = await window.voxnote.exportDir.save({
    dir: exportDir.value,
    fileName,
    data: buffer
  })
  return saved && saved.path ? saved.path : ''
}

/* 导出保留天数跟着设置页走（7 / 30 天），服务端按这个值算过期时间 */
const retentionDays = Number(loadSettings().exportRetention) || 7

const formatCards = [
  { value: 'srt', title: 'SRT 字幕', desc: '通用兼容，保留文本与时间', icon: 'file-text' },
  { value: 'ass', title: 'ASS 样式字幕', desc: '字体、颜色、位置可进样式表', icon: 'captions' },
  { value: 'png', title: 'PNG 图片', desc: '按画布尺寸渲染字幕画面', icon: 'image' },
  { value: 'txt', title: '纯文稿 TXT', desc: '只保留文字，便于二次整理', icon: 'file-text' },
  { value: 'md', title: 'Markdown 文稿', desc: '含标题、章节与纪要摘要', icon: 'file-text' }
]

const translateOptions = [
  { label: '原文（不翻译）', value: 'off' },
  { label: '中文 → English', value: 'en' },
  { label: 'English → 中文', value: 'zh' }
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

const formatName = { srt: 'SRT', ass: 'ASS', png: 'PNG', txt: 'TXT', md: 'MD' }
const previewTitle = computed(() => `导出预览 · ${formatName[format.value]}`)
const sizeTooltip = (value) => `${value} px`
const finalized = computed(() => segments.value.filter((seg) => seg.final).length)
const isHost = computed(() => Boolean(meeting.value && meeting.value.role === 'host'))
/* 合并多音轨按人统计路数（同一人多段合为一条音轨） */
const mixTrackCount = computed(() => new Set(assets.value.map((item) => item.pid || '').filter(Boolean)).size)
const translating = computed(() => translateTo.value !== 'off' && format.value !== 'png')

/* 从时间轴进来时带着选中的片段，「仅当前段」导出的就是这一段 */
const segmentId = computed(() => String(route.query.segment || ''))

/* 预览只展示本次导出会包含的片段，避免预览与文件内容不一致 */
const rangeSegments = computed(() => {
  if (range.value !== 'one') return segments.value
  const target = segments.value.find((seg) => seg.id === segmentId.value)
  return target ? [target] : segments.value.slice(0, 1)
})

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

function clock(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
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
  const preview = rangeSegments.value.slice(0, 4)
  const suffix = rangeSegments.value.length > preview.length
    ? `\n\n… 共 ${rangeSegments.value.length} 段（此处仅预览前 ${preview.length} 段）`
    : ''

  if (format.value === 'srt') {
    const body = preview
      .map((seg, index) => `${index + 1}\n${srtTime(seg.start)} --> ${srtTime(seg.end)}\n${textOf(seg)}`)
      .join('\n\n')
    return `${body}${suffix}`
  }

  if (format.value === 'txt') {
    const body = preview
      .map((seg) => `[${clock(seg.start)}] ${pName(seg.pid)}：${textOf(seg)}`)
      .join('\n\n')
    return `${body}${suffix}`
  }

  if (format.value === 'md') {
    const names = participants.value.map((item) => item.name).filter(Boolean)
    const head = [`# ${meeting.value ? meeting.value.title : '会议'}`, '']
    if (names.length) head.push(`- 参会者：${names.join('、')}`, '')
    const body = preview
      .map((seg) => `**[${clock(seg.start)}] ${pName(seg.pid)}：** ${textOf(seg)}`)
      .join('\n\n')
    return `${head.join('\n')}${body}${suffix}`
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

const sampleSeg = computed(() => rangeSegments.value[0] || null)

const summary = computed(() => {
  const rangeLabel = rangeChips.find((item) => item.value === range.value).label
  const count =
    range.value === 'one'
      ? rangeSegments.value.length
      : range.value === 'per'
        ? participants.value.length
        : segments.value.length
  const sizeText =
    format.value === 'png'
      ? `1920 × 1080 画面 · 保留 ${retentionDays} 天`
      : range.value === 'per'
        ? `每人一个文件，保留 ${retentionDays} 天`
        : `按服务端生成结果为准，保留 ${retentionDays} 天`
  return `${rangeLabel} · ${count} ${range.value === 'per' ? '个文件' : '段'} · ${sizeText}`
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

function saveDataUrl(dataUrl, fileName) {
  const anchor = document.createElement('a')
  anchor.href = dataUrl
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

/* 按字符宽度断行：中英混排都按测量宽度来，避免长句溢出画面 */
function wrapText(ctx, text, maxWidth) {
  const lines = []
  let line = ''
  for (const char of String(text || '')) {
    const next = line + char
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line)
      line = char
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines.length ? lines : ['']
}

/* PNG 导出与样式预览用同一套参数：字号、颜色、位置、说话人、阴影
 * 画布按 1920 × 1080，字号相对预览放大 1.5 倍，缩放后观感一致 */
function renderPngDataUrl() {
  const canvas = document.createElement('canvas')
  canvas.width = 1920
  canvas.height = 1080
  const ctx = canvas.getContext('2d')
  const fontSize = Math.round(size.value * 1.5)
  ctx.font = `600 ${fontSize}px "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'

  const seg = sampleSeg.value
  const who = showWho.value ? `${seg ? pName(seg.pid) : '发言者'}：` : ''
  const text = seg ? textOf(seg) : '暂无字幕内容'
  const padX = 120
  const lines = wrapText(ctx, `${who}${text}`, canvas.width - padX * 2)
  const lineHeight = Math.round(fontSize * 1.38)
  const totalHeight = lines.length * lineHeight

  let startY = canvas.height - 120 - totalHeight + lineHeight
  if (position.value === 'top') startY = 120 + lineHeight
  if (position.value === 'center') startY = (canvas.height - totalHeight) / 2 + lineHeight

  lines.forEach((line, index) => {
    const y = startY + index * lineHeight
    ctx.shadowColor = shadow.value ? 'rgba(0, 0, 0, 0.75)' : 'transparent'
    ctx.shadowBlur = shadow.value ? 18 : 0
    ctx.shadowOffsetY = shadow.value ? 4 : 0
    let x = padX
    /* 第一行行首的说话人用另一种颜色，正文沿用导出颜色 */
    if (index === 0 && who && line.startsWith(who)) {
      ctx.fillStyle = whoColor.value
      ctx.fillText(who, x, y)
      x += ctx.measureText(who).width
      ctx.fillStyle = color.value
      ctx.fillText(line.slice(who.length), x, y)
      return
    }
    ctx.fillStyle = color.value
    ctx.fillText(line, x, y)
  })

  return canvas.toDataURL('image/png')
}

async function doExport() {
  if (exporting.value || !meetingId.value) return
  exporting.value = true
  try {
    /* PNG：浏览器 Canvas 渲染好后回传 dataURL，服务端校验、落库并支持从历史下载 */
    if (format.value === 'png') {
      const image = renderPngDataUrl()
      const data = await API.createExport(meetingId.value, {
        type: 'png',
        image,
        retentionDays,
        segmentId: segmentId.value
      })
      saveDataUrl(data.image || image, data.fileName)
      history.value.unshift({
        id: data.exportId,
        name: data.fileName,
        type: 'PNG',
        size: data.size,
        at: stampNow(),
        expiresAt: data.expiresAt || null,
        expired: false
      })
      showToast({ message: 'PNG 已生成并开始下载', tone: 'success' })
      return
    }

    const payload = {
      type: format.value,
      range: range.value,
      content: content.value,
      showWho: showWho.value,
      segmentId: range.value === 'one' ? segmentId.value : '',
      retentionDays
    }
    if (translating.value) payload.translateTo = translateTo.value
    const data = await API.createExport(meetingId.value, payload)
    /* 逐人轨服务端会返回多个文件，逐个落盘并各记一条历史 */
    const files = Array.isArray(data.files) && data.files.length ? data.files : [data]
    files.forEach((file, index) => {
      if (!file.content) return
      setTimeout(() => saveContent(file.content, file.fileName), index * 300)
      history.value.unshift({
        id: file.exportId,
        name: file.fileName,
        type: formatName[format.value],
        size: file.size,
        at: stampNow(),
        expiresAt: data.expiresAt || null,
        expired: false
      })
    })
    if (data.untranslated > 0) {
      showToast({
        message: `已生成并下载，其中 ${data.untranslated} 段译文失败已保留原文`,
        tone: 'warning'
      })
    } else {
      showToast({
        message:
          files.length > 1
            ? `已按人拆成 ${files.length} 个文件并开始下载`
            : `${formatName[format.value]} 已生成并开始下载`,
        tone: 'success'
      })
    }
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    exporting.value = false
  }
}

/* 历史导出的过期时间显示成 MM-DD，过期的直接标出来 */
function expiryText(ms) {
  if (!ms) return ''
  const date = new Date(ms)
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return ` · 保留至 ${m}-${d}`
}

async function download(item) {
  if (item.expired) {
    showToast({ message: '导出文件只保留 7 天，已过期，请重新导出', tone: 'warning' })
    return
  }
  try {
    /* 历史里的音频导出跟随「导出目录」设置；文本 / 图片导出仍走浏览器默认下载 */
    const toDir = exportDirCapable && exportDir.value && item.type === 'AUDIO'
    let savedPath = ''
    if (toDir) {
      savedPath = await API.downloadExport(item, saveBlobToDir)
      if (savedPath) showToast({ message: `已保存到 ${savedPath}`, tone: 'success' })
      return
    }
    await API.downloadExport(item)
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  }
}

function historyIcon(type) {
  if (type === 'PNG') return 'image'
  if (type === 'ASS') return 'captions'
  if (type === 'AUDIO') return 'mic'
  return 'file-text'
}

function assetSize(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

function assetDuration(ms) {
  return fmtDuration(Math.max(0, Math.round((Number(ms) || 0) / 1000)))
}

/* 下载原始分轨：主持人可下全部，参会者仅本人；成功后刷新历史记录 */
async function downloadAsset(asset) {
  if (downloadingAsset.value) return
  downloadingAsset.value = asset.id
  try {
    const ext = audioFormat.value
    const fileName = `${meeting.value ? meeting.value.title : '会议'}_${pName(asset.pid)}_第${asset.part || 1}段.${ext}`
    if (exportDirCapable && exportDir.value) {
      /* 选了导出目录：由主进程直接写到该目录（静默覆盖会有副作用，主进程遇到同名会自动加序号） */
      const savedPath = await API.downloadAsset(meetingId.value, asset.id, fileName, saveBlobToDir, ext)
      showToast({ message: `已导出到 ${savedPath || exportDir.value}`, tone: 'success' })
    } else {
      await API.downloadAsset(meetingId.value, asset.id, fileName, null, ext)
      showToast({ message: `已开始下载 ${ext.toUpperCase()} 音轨`, tone: 'success' })
    }
    API.listExports(meetingId.value)
      .then((items) => {
        history.value = items || []
      })
      .catch(() => {})
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    downloadingAsset.value = ''
  }
}

/* 合并导出：全部参会者音轨合成一个多音轨 MP4 / MKV，按时间轴对齐且等长，PR 一次导入全部音轨 */
async function downloadMix() {
  if (mixing.value || downloadingAsset.value) return
  if (!assets.value.length) {
    showToast({ message: '这场会议没有可合并的音轨', tone: 'warning' })
    return
  }
  if (audioFormat.value !== 'mp4' && audioFormat.value !== 'mkv') {
    showToast({ message: '合并多音轨仅支持 MP4 或 MKV，请先切换导出格式', tone: 'warning' })
    return
  }
  mixing.value = true
  try {
    const ext = audioFormat.value
    const raw = String((meeting.value && meeting.value.title) || '会议').split('·')[0].trim()
    const base = raw.replace(/[\\/:*?"<>|]/g, '') || '会议'
    const fileName = `${base}_多音轨.${ext}`
    if (exportDirCapable && exportDir.value) {
      const savedPath = await API.downloadAudioMix(meetingId.value, fileName, saveBlobToDir, ext)
      showToast({ message: `已导出到 ${savedPath || exportDir.value}`, tone: 'success' })
    } else {
      await API.downloadAudioMix(meetingId.value, fileName, null, ext)
      showToast({ message: `已开始下载多音轨 ${ext.toUpperCase()} 文件`, tone: 'success' })
    }
    API.listExports(meetingId.value)
      .then((items) => {
        history.value = items || []
      })
      .catch(() => {})
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    mixing.value = false
  }
}

async function load() {
  loading.value = true
  error.value = ''
  const id = String(route.params.id || '')
  if (!id) {
    loading.value = false
    error.value = '缺少会议 ID，请从会议详情进入'
    return
  }
  meetingId.value = id
  activeMeeting.set(id)
  try {
    const [timeline, exports, assetData] = await Promise.all([
      API.fetchTimeline(meetingId.value),
      API.listExports(meetingId.value),
      API.listAssets(meetingId.value).catch(() => ({ items: [] }))
    ])
    meeting.value = timeline.meeting
    participants.value = timeline.participants || []
    segments.value = timeline.segments || []
    history.value = exports || []
    assets.value = ((assetData && assetData.items) || []).filter((item) => item && item.sizeBytes > 0)
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

watch(() => route.params.id, load)

onMounted(load)
</script>

<template>
  <RouterLink :to="`/meetings/${route.params.id}`" class="back-link">
    <Icon name="chevron-left" :size="14" />会议详情
  </RouterLink>

  <PageHeader
    eyebrow="MEETING · 输出"
    title="导出"
    :sub="meeting ? `${meeting.title} · ${segments.length} 段字幕，${finalized} 段已定稿` : ''"
  >
    <template #actions>
      <FpButton
        variant="ghost"
        @click="router.push(`/meetings/${route.params.id}/timeline`)"
      >
        <Icon name="skip-back" :size="16" />返回后期工作台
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

  <template v-else>
  <div class="export-grid">
    <FpCard class="glass-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>导出格式</h2>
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

      <template v-if="format !== 'png'">
        <div class="divider" />
        <div class="label">语言</div>
        <FpSelect v-model="translateTo" :options="translateOptions" />
        <p v-if="translating" class="tiny" style="margin-top: 8px">
          译文由本机 Ollama 生成并缓存；模型不可用时提示退回原文导出
        </p>
      </template>

      <div class="divider" />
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
      </div>
    </FpCard>

    <div class="export-side">
      <FpCard class="glass-card reveal" :bordered="false" shadow="never">
        <div class="card-head">
          <div>
            <h2>样式</h2>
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
            </div>
            <FpSwitch v-model="showWho" size="sm" />
          </div>
          <div class="toggle-row">
            <div>
              <div class="t-label">描边阴影</div>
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
      </FpCard>

      <FpCard class="glass-card reveal" :bordered="false" shadow="never" style="margin-top: 16px">
        <div class="card-head">
          <div>
            <h2>历史导出</h2>
          </div>
        </div>
        <div class="history">
          <div v-for="item in history.slice(0, 6)" :key="item.id" class="history-item">
            <span class="hi-ico"><Icon :name="historyIcon(item.type)" :size="15" /></span>
            <div>
              <strong>{{ item.name }}</strong>
              <span>
                {{ item.type }} · {{ item.size }} · {{ item.at
                }}{{ item.expired ? ' · 已过期' : expiryText(item.expiresAt) }}
              </span>
            </div>
            <FpButton size="sm" variant="glass" :disabled="item.expired" @click="download(item)">
              <Icon name="download" :size="13" />
            </FpButton>
          </div>
          <FpEmpty v-if="!history.length" description="还没有导出记录" :image-size="56" />
        </div>
      </FpCard>
    </div>
  </div>

  <FpCard class="glass-card reveal audio-card" :bordered="false" shadow="never">
    <div class="card-head">
      <div>
        <h2>原始分轨音频</h2>
        <p>
          逐人独立音轨，不混音 ·
          {{ isHost ? '主持人可合并导出多音轨文件，也可下载单路音轨' : '参会者仅可下载本人音轨' }}
        </p>
      </div>
      <span class="badge neutral mono">{{ mixTrackCount }} 人 · {{ assets.length }} 段</span>
    </div>
    <div v-if="isHost" class="export-dir-bar mix-bar">
      <span class="export-dir-ico"><Icon name="audio-lines" :size="15" /></span>
      <div class="export-dir-meta">
        <span class="export-dir-label">合并为多音轨文件</span>
        <span class="export-dir-value">
          把全部 {{ mixTrackCount }} 人的音轨按时间轴对齐合成一个
          {{ audioFormat === 'webm' ? 'MP4 / MKV' : audioFormat.toUpperCase() }}，每条等长并带姓名，PR 一次导入即可
        </span>
      </div>
      <FpButton
        size="sm"
        variant="primary"
        :loading="mixing"
        :disabled="Boolean(downloadingAsset) || !assets.length || meeting.status === 'expired'"
        @click="downloadMix"
      >
        <Icon name="download" :size="13" />{{ mixing ? '正在合并…' : '合并导出' }}
      </FpButton>
    </div>
    <div class="export-dir-bar export-format-bar">
      <span class="export-dir-ico"><Icon name="file-text" :size="15" /></span>
      <div class="export-dir-meta">
        <span class="export-dir-label">导出格式</span>
        <span class="export-dir-value" :title="audioFormatHint">{{ audioFormatHint }}</span>
      </div>
      <div class="fmt-chips" role="group" aria-label="音频导出格式">
        <button
          v-for="opt in audioFormatOptions"
          :key="opt.value"
          type="button"
          class="fmt-chip"
          :class="{ on: audioFormat === opt.value }"
          :aria-pressed="audioFormat === opt.value"
          @click="setAudioFormat(opt.value)"
        >{{ opt.label }}</button>
      </div>
    </div>
    <div v-if="exportDirCapable" class="export-dir-bar">
      <span class="export-dir-ico"><Icon name="folder" :size="15" /></span>
      <div class="export-dir-meta">
        <span class="export-dir-label">导出目录</span>
        <span class="export-dir-value" :title="exportDir || ''">{{ exportDir || '默认（系统下载文件夹）' }}</span>
      </div>
      <FpButton size="sm" variant="glass" @click="chooseExportDir">
        <Icon name="folder" :size="13" />{{ exportDir ? '更换目录' : '选择目录' }}
      </FpButton>
      <FpButton v-if="exportDir" size="sm" variant="ghost" @click="clearExportDir">恢复默认</FpButton>
    </div>
    <div v-if="assets.length" class="audio-list">
      <div v-for="asset in assets" :key="asset.id" class="audio-row">
        <span class="audio-ico"><Icon name="mic" :size="15" /></span>
        <div class="audio-meta">
          <strong>{{ pName(asset.pid) }} · 第 {{ asset.part || 1 }} 段</strong>
          <span>{{ assetDuration(asset.durationMs) }} · {{ assetSize(asset.sizeBytes) }}</span>
        </div>
        <FpButton
          size="sm"
          variant="glass"
          :loading="downloadingAsset === asset.id"
          :disabled="Boolean(downloadingAsset) || meeting.status === 'expired'"
          @click="downloadAsset(asset)"
        >
          <Icon name="download" :size="13" />下载
        </FpButton>
      </div>
    </div>
    <FpEmpty v-else description="这场会议没有原始分轨音频" :image-size="56" />
  </FpCard>
  </template>
</template>

<style scoped>
.audio-card { margin-top: 16px; }
.export-dir-bar.mix-bar {
  background: color-mix(in srgb, var(--color-accent) 9%, var(--surface-3));
  border-color: color-mix(in srgb, var(--color-accent) 32%, var(--color-border));
}
.mix-bar .export-dir-label { color: var(--color-accent); }
.export-dir-bar {
  display: flex; align-items: center; gap: 10px;
  margin: 2px 0 8px; padding: 10px 12px;
  border-radius: var(--r-lg); background: var(--surface-3);
  border: 1px solid var(--color-border);
}
.export-dir-ico { color: var(--color-accent); display: inline-flex; flex: none; }
.export-dir-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.export-dir-label { font-size: var(--text-xs); color: var(--color-text-tertiary); }
.export-dir-value {
  font-size: var(--text-sm); color: var(--color-text-primary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.fmt-chips {
  display: inline-flex; align-items: center; gap: 2px; padding: 2px; flex: none;
  border-radius: var(--r-md, 8px); background: var(--color-bg, rgba(255, 255, 255, 0.04));
  border: 1px solid var(--color-border);
}
.fmt-chip {
  appearance: none; border: 0; background: transparent; cursor: pointer;
  padding: 4px 10px; border-radius: var(--r-sm, 6px);
  font-size: var(--text-sm); font-weight: 600; letter-spacing: 0.02em;
  color: var(--color-text-secondary);
  transition: background 0.15s ease, color 0.15s ease;
}
.fmt-chip:hover { color: var(--color-text-primary); }
.fmt-chip.on {
  background: var(--color-accent); color: #fff;
}
.audio-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 0 24px; }
.audio-row {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px 0;
  border-bottom: 1px solid var(--color-border);
}
.audio-ico {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  flex-shrink: 0;
}
.audio-meta { min-width: 0; flex: 1; }
.audio-meta strong { display: block; font-size: var(--text-sm); font-weight: 600; }
.audio-meta span {
  display: block;
  margin-top: 2px;
  font-size: var(--text-2xs);
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
}
</style>
