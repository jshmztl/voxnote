<script setup>
import { ref, computed, reactive, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { DB } from '../data/mock'
import { API } from '../data/api'

const router = useRouter()

const DUR = DB.meeting.durationSec
const CANVAS_W = 1720
const scale = CANVAS_W / DUR

const segments = reactive(DB.segments.map((item) => ({ ...item })))
const selectedId = ref('s4')
const source = ref('post')
const speaker = ref('all')
const lowOnly = ref(false)
const query = ref('')
const playT = ref(0)
const playing = ref(false)
const saving = ref(false)
const rerunning = ref(false)

const finalText = ref('')
const correctedText = ref('')
const timeStart = ref('00:00')
const timeEnd = ref('00:00')

const sourceItems = [
  { label: '会后识别', value: 'post' },
  { label: '实时识别', value: 'realtime' }
]

const selected = computed(() => segments.find((item) => item.id === selectedId.value) || null)
const pending = computed(() => segments.filter((item) => item.conf < 0.85 && !item.final).length)
const confPct = computed(() => (selected.value ? Math.round(selected.value.conf * 100) : 0))
const rawText = computed(() => {
  if (!selected.value) return ''
  return source.value === 'post' ? selected.value.post : selected.value.realtime
})

const ticks = computed(() => {
  const list = []
  for (let t = 0; t <= DUR; t += 300) list.push({ t, left: t * scale })
  return list
})

const speakerChips = computed(() => [
  { id: 'all', name: '全部', color: 'var(--color-accent)' },
  ...DB.participants.map((item) => ({ id: item.id, name: item.name, color: item.c }))
])

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pById(id) {
  return DB.participants.find((item) => item.id === id) || DB.participants[0]
}

function visible(seg) {
  if (speaker.value !== 'all' && seg.pid !== speaker.value) return false
  if (lowOnly.value && seg.conf >= 0.85) return false
  const keyword = query.value.trim()
  if (keyword && !(seg.post + seg.realtime + (seg.final || '')).includes(keyword)) return false
  return true
}

function segsOf(pid) {
  return segments.filter((seg) => seg.pid === pid && visible(seg))
}

function segStyle(seg) {
  return {
    '--c': pById(seg.pid).c,
    left: `${seg.start * scale}px`,
    width: `${Math.max(22, (seg.end - seg.start) * scale)}px`
  }
}

function selectSeg(id) {
  selectedId.value = id
  const seg = segments.find((item) => item.id === id)
  if (seg) {
    playT.value = seg.start
    playing.value = false
  }
}

function parseTime(value) {
  const matched = String(value).trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!matched) return null
  return Number(matched[1]) * 60 + Number(matched[2])
}

function applyTime() {
  if (!selected.value) return
  const start = parseTime(timeStart.value)
  const end = parseTime(timeEnd.value)
  if (start === null || end === null || end <= start) {
    showToast({ message: '时间格式应为 mm:ss，且结束晚于开始', tone: 'warning' })
    return
  }
  selected.value.start = start
  selected.value.end = end
  playT.value = start
  showToast({ message: '时间已更新，字幕对齐已复核', tone: 'success' })
}

async function saveSegment() {
  if (!selected.value) return
  const text = finalText.value.trim()
  if (!text) {
    showToast({ message: '定稿内容不能为空，可直接使用自动校正结果', tone: 'warning' })
    return
  }
  saving.value = true
  await API.saveSegment({
    id: selected.value.id,
    finalText: text,
    revision: selected.value.revision || 1
  })
  selected.value.final = text
  selected.value.revision = (selected.value.revision || 1) + 1
  saving.value = false
  showToast({ message: '已定稿并锁定当前片段', tone: 'success' })
  goNext()
}

function goNext() {
  const index = segments.findIndex((item) => item.id === selectedId.value)
  const next = segments[index + 1]
  if (next) selectSeg(next.id)
  else showToast({ message: '已经是最后一段', tone: 'info' })
}

function goPrev() {
  const index = segments.findIndex((item) => item.id === selectedId.value)
  const prev = segments[index - 1]
  if (prev) selectSeg(prev.id)
  else showToast({ message: '已经是第一段', tone: 'info' })
}

function togglePlay() {
  playing.value = !playing.value
  if (playing.value) {
    if (selected.value) playT.value = selected.value.start
    schedulePlay()
  }
}

function schedulePlay() {
  if (!playing.value) return
  playT.value = Math.min(DUR, playT.value + 0.5)
  if (playT.value >= DUR) {
    playing.value = false
    return
  }
  setTimeout(schedulePlay, 500)
}

async function rerun() {
  rerunning.value = true
  const res = await API.rerunAsr()
  rerunning.value = false
  showToast({ message: `重识别任务已排队：${res.data.queued} 路音轨，完成后会通知`, tone: 'success' })
}

watch(
  selectedId,
  () => {
    if (!selected.value) return
    finalText.value = selected.value.final || selected.value.post
    correctedText.value = selected.value.post
    timeStart.value = fmtTime(selected.value.start)
    timeEnd.value = fmtTime(selected.value.end)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  playing.value = false
})
</script>

<template>
  <PageHeader
    eyebrow="STEP 03 · 会后处理"
    title="时间轴校对"
    sub="产品周会 · 12 月 14 日 · 后处理完成于 10:04。逐人音轨已对齐，实时与会后两套结果并列保留。"
  >
    <template #actions>
      <FpButton variant="glass" :loading="rerunning" @click="rerun">
        <Icon name="refresh-cw" :size="16" />重跑识别
      </FpButton>
      <FpButton variant="primary" @click="router.push('/export')">
        导出<Icon name="chevron-right" :size="16" />
      </FpButton>
    </template>
  </PageHeader>

  <div class="stat-strip reveal">
    <div class="stat"><span>会议时长</span><strong>42:18</strong></div>
    <div class="stat"><span>参会者</span><strong>10<em>人 · 10 路音轨</em></strong></div>
    <div class="stat"><span>字幕段</span><strong>128<em>段</em></strong></div>
    <div class="stat hot"><span>待确认</span><strong>{{ pending }}<em>段</em></strong></div>
  </div>

  <div class="tl-toolbar reveal">
    <div class="chips">
      <button
        v-for="chip in speakerChips"
        :key="chip.id"
        type="button"
        class="chip"
        :class="{ active: speaker === chip.id }"
        @click="speaker = chip.id"
      >
        <span class="swatch" :style="{ background: chip.color }" />{{ chip.name }}
      </button>
    </div>
    <div class="spacer" />
    <div class="search-wrap">
      <span class="ico-slot"><Icon name="search" :size="15" /></span>
      <FpInput v-model="query" class="search-input" placeholder="搜索字幕内容" size="sm" />
    </div>
    <div class="inline-switch">
      只看低置信度
      <FpSwitch v-model="lowOnly" size="sm" />
    </div>
    <FpButton size="sm" variant="glass" @click="togglePlay">
      <Icon :name="playing ? 'pause' : 'play'" :size="14" />{{ playing ? '暂停' : '试听' }}
    </FpButton>
    <span class="mono play-clock">{{ fmtTime(playT) }}</span>
  </div>

  <div class="tl-wrap">
    <section class="tl reveal" aria-label="会议时间轴">
      <div class="tl-labels">
        <div class="tl-corner">参会者 / 时间</div>
        <div
          v-for="p in DB.participants"
          :key="p.id"
          class="lane-label"
          :class="{ dim: speaker !== 'all' && speaker !== p.id }"
        >
          <div class="avatar" :style="{ '--c': p.c }">{{ p.name.charAt(0) }}</div>
          <div class="lane-name">
            <strong>{{ p.name }}</strong>
            <span>{{ p.role }}</span>
          </div>
        </div>
      </div>

      <div class="tl-scroll">
        <div class="tl-canvas" :style="{ width: `${CANVAS_W}px` }">
          <div class="ruler">
            <div
              v-for="tick in ticks"
              :key="tick.t"
              class="tick"
              :style="{ left: `${tick.left}px` }"
            >
              <span v-if="tick.t < DUR">{{ fmtTime(tick.t) }}</span>
            </div>
          </div>

          <div
            v-for="p in DB.participants"
            :key="p.id"
            class="lane"
            :class="{ dim: speaker !== 'all' && speaker !== p.id }"
          >
            <button
              v-for="seg in segsOf(p.id)"
              :key="seg.id"
              type="button"
              class="seg"
              :class="{ low: seg.conf < 0.82, done: !!seg.final, sel: seg.id === selectedId }"
              :style="segStyle(seg)"
              :title="`${fmtTime(seg.start)} · ${seg.post}`"
              @click="selectSeg(seg.id)"
            >
              {{ seg.post }}
            </button>
          </div>

          <div class="playhead" :style="{ left: `${playT * scale}px` }" />
        </div>
      </div>
    </section>

    <FpCard class="glass-card is-flush editor reveal" :bordered="false" shadow="never">
      <div class="editor-head">
        <div v-if="selected" class="editor-who">
          <div class="avatar sm" :style="{ '--c': pById(selected.pid).c }">
            {{ pById(selected.pid).name.charAt(0) }}
          </div>
          <div>
            <strong>{{ pById(selected.pid).name }} · {{ fmtTime(selected.start) }} – {{ fmtTime(selected.end) }}</strong>
            <span>{{ selected.final ? '已定稿 · 修订中' : '待确认' }} · 置信度 {{ confPct }}%</span>
          </div>
        </div>
        <div v-else class="editor-who">
          <div class="avatar sm" style="--c: var(--color-accent)">林</div>
          <div><strong>未选择片段</strong><span>从左侧时间轴点选一段</span></div>
        </div>
        <FpTag v-if="selected" :type="selected.conf < 0.85 ? 'warning' : 'success'" size="sm">
          {{ selected.conf < 0.85 ? '低置信度' : '高置信度' }}
        </FpTag>
      </div>

      <div v-if="selected" class="editor-body">
        <div>
          <div class="field-row">
            <span class="label">识别原文</span>
            <FpSegmented v-model="source" :items="sourceItems" size="sm" />
          </div>
          <FpTextarea :model-value="rawText" readonly :rows="3" />
        </div>

        <div>
          <div class="field-row">
            <span class="label">自动校正</span>
            <span class="tiny">专有词表 v3 · 未被人工覆盖</span>
          </div>
          <FpTextarea v-model="correctedText" :rows="3" />
        </div>

        <div>
          <div class="field-row">
            <span class="label">人工定稿</span>
            <span class="tiny">定稿后自动锁定</span>
          </div>
          <FpTextarea v-model="finalText" :rows="3" placeholder="确认无误可直接定稿，或在此改写" />
        </div>

        <div class="conf">
          <span>置信度</span>
          <div class="conf-bar">
            <i :class="{ warn: selected.conf < 0.85 }" :style="{ width: `${confPct}%` }" />
          </div>
          <span class="mono">{{ confPct }}%</span>
        </div>

        <div class="time-tune">
          <span class="label">时间</span>
          <FpInput v-model="timeStart" size="sm" />
          <span class="text-dim">—</span>
          <FpInput v-model="timeEnd" size="sm" />
          <FpButton size="sm" variant="glass" @click="applyTime">应用</FpButton>
        </div>
      </div>

      <div v-else class="editor-empty">
        点击时间轴上的任意片段开始校对<br />
        绿色圆点表示已经人工定稿
      </div>

      <div v-if="selected" class="editor-foot">
        <FpButton size="sm" variant="ghost" @click="goPrev">
          <Icon name="skip-back" :size="14" />上一段
        </FpButton>
        <FpButton size="sm" variant="primary" :loading="saving" @click="saveSegment">
          <Icon name="check" :size="14" />定稿
        </FpButton>
        <FpButton size="sm" variant="ghost" @click="goNext">
          下一段<Icon name="skip-forward" :size="14" />
        </FpButton>
      </div>
    </FpCard>
  </div>

  <p class="card-body-note" style="margin-top: 14px">
    原型仅渲染 17 段示例片段；真实会议为 128 段，缺口会以虚线标记并可追溯到重连或设备变更事件。
  </p>
</template>
