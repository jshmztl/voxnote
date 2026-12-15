<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'
import { fmtDuration } from '../utils/meeting'

const route = useRoute()
const router = useRouter()

const CANVAS_W = 1720

const meetingId = ref('')
const meeting = ref(null)
const participants = ref([])
const segments = ref([])
const durationSec = ref(0)
const loading = ref(true)
const error = ref('')

const selectedId = ref('')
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

const duration = computed(() => durationSec.value || 1)
const scale = computed(() => CANVAS_W / duration.value)

const selected = computed(() => segments.value.find((item) => item.id === selectedId.value) || null)
const pending = computed(() => segments.value.filter((item) => item.conf < 0.85 && !item.final).length)
const confPct = computed(() => (selected.value ? Math.round(selected.value.conf * 100) : 0))
const rawText = computed(() => {
  if (!selected.value) return ''
  return source.value === 'post' ? selected.value.post : selected.value.realtime
})

const ticks = computed(() => {
  const list = []
  for (let t = 0; t <= duration.value; t += 300) list.push({ t, left: t * scale.value })
  return list
})

const speakerChips = computed(() => [
  { id: 'all', name: '全部', color: 'var(--color-accent)' },
  ...participants.value.map((item) => ({ id: item.id, name: item.name, color: item.c }))
])

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function pById(id) {
  return (
    participants.value.find((item) => item.id === id) ||
    participants.value[0] || { id: '', name: '未知', role: '', c: '#8E8E93' }
  )
}

function visible(seg) {
  if (speaker.value !== 'all' && seg.pid !== speaker.value) return false
  if (lowOnly.value && seg.conf >= 0.85) return false
  const keyword = query.value.trim()
  if (keyword && !`${seg.post}${seg.realtime}${seg.final || ''}`.includes(keyword)) return false
  return true
}

function segsOf(pid) {
  return segments.value.filter((seg) => seg.pid === pid && visible(seg))
}

function segStyle(seg) {
  return {
    '--c': pById(seg.pid).c,
    left: `${seg.start * scale.value}px`,
    width: `${Math.max(22, (seg.end - seg.start) * scale.value)}px`
  }
}

function selectSeg(id) {
  selectedId.value = id
  const seg = segments.value.find((item) => item.id === id)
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
  showToast({ message: '时间已更新（当前仅本地预览）', tone: 'success' })
}

async function saveSegment() {
  if (!selected.value) return
  const text = finalText.value.trim()
  if (!text) {
    showToast({ message: '定稿内容不能为空，可直接使用自动校正结果', tone: 'warning' })
    return
  }
  saving.value = true
  try {
    const data = await API.saveSegment({
      id: selected.value.id,
      finalText: text,
      revision: selected.value.revision || 1
    })
    selected.value.final = data.final || text
    selected.value.revision = data.revision
    showToast({ message: '已定稿并锁定当前片段', tone: 'success' })
    goNext()
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    saving.value = false
  }
}

function goNext() {
  const index = segments.value.findIndex((item) => item.id === selectedId.value)
  const next = segments.value[index + 1]
  if (next) selectSeg(next.id)
  else showToast({ message: '已经是最后一段', tone: 'info' })
}

function goPrev() {
  const index = segments.value.findIndex((item) => item.id === selectedId.value)
  const prev = segments.value[index - 1]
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
  playT.value = Math.min(duration.value, playT.value + 0.5)
  if (playT.value >= duration.value) {
    playing.value = false
    return
  }
  setTimeout(schedulePlay, 500)
}

async function rerun() {
  if (!meetingId.value) return
  rerunning.value = true
  try {
    const data = await API.rerunAsr(meetingId.value)
    showToast({
      message: `重识别任务已排队：${data.queued} 路音轨，完成后会通知`,
      tone: 'success'
    })
  } catch (e) {
    showToast({ message: e.message, tone: 'error' })
  } finally {
    rerunning.value = false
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
    const data = await API.fetchTimeline(meetingId.value, 'post')
    meeting.value = data.meeting
    participants.value = data.participants || []
    segments.value = (data.segments || []).map((item) => ({ ...item }))
    durationSec.value = data.durationSec || (data.meeting && data.meeting.durationSec) || 0
    const first = segments.value.find((item) => item.conf < 0.85) || segments.value[0]
    selectedId.value = first ? first.id : ''
  } catch (e) {
    error.value = e.message
    meeting.value = null
    participants.value = []
    segments.value = []
  } finally {
    loading.value = false
  }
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

watch(() => route.params.id, load)

onMounted(load)

onBeforeUnmount(() => {
  playing.value = false
})
</script>

<template>
  <RouterLink :to="`/meetings/${route.params.id}`" class="back-link">
    <Icon name="chevron-left" :size="14" />会议详情
  </RouterLink>

  <PageHeader
    eyebrow="MEETING · 校对"
    title="时间轴校对"
    :sub="meeting ? `${meeting.title} · ${segments.length} 段字幕，${segments.length - pending} 段已定稿` : ''"
  >
    <template #actions>
      <FpButton variant="glass" :loading="rerunning" :disabled="!meetingId" @click="rerun">
        <Icon name="refresh-cw" :size="16" />重跑识别
      </FpButton>
      <FpButton
        variant="primary"
        :disabled="!meetingId"
        @click="router.push(`/meetings/${route.params.id}/export`)"
      >
        导出<Icon name="chevron-right" :size="16" />
      </FpButton>
    </template>
  </PageHeader>

  <div v-if="loading" class="state-panel">
    <span class="spinner" />
    <span>正在加载时间轴…</span>
  </div>

  <div v-else-if="error" class="state-panel error">
    <Icon name="alert-triangle" :size="20" />
    <strong>时间轴加载失败</strong>
    <span>{{ error }}</span>
    <FpButton size="sm" variant="glass" @click="load">重试</FpButton>
  </div>

  <template v-else>
    <div class="stat-strip reveal">
      <div class="stat"><span>会议时长</span><strong>{{ fmtDuration(durationSec) }}</strong></div>
      <div class="stat">
        <span>参会者</span>
        <strong>{{ participants.length }}<em>人 · {{ participants.length }} 路音轨</em></strong>
      </div>
      <div class="stat"><span>字幕段</span><strong>{{ segments.length }}<em>段</em></strong></div>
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
            v-for="p in participants"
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
                <span v-if="tick.t < duration">{{ fmtTime(tick.t) }}</span>
              </div>
            </div>

            <div
              v-for="p in participants"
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
              <strong>
                {{ pById(selected.pid).name }} · {{ fmtTime(selected.start) }} – {{ fmtTime(selected.end) }}
              </strong>
              <span>{{ selected.final ? '已定稿 · 修订中' : '待确认' }} · 置信度 {{ confPct }}%</span>
            </div>
          </div>
          <div v-else class="editor-who">
            <div class="avatar sm" style="--c: var(--color-accent)">未</div>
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
  </template>
</template>
