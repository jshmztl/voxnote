import { computed, ref } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { copyText } from '../utils/clipboard'

/* 本地 AI 会议纪要、章节与议程（来自详情接口与 /minutes） */
export function useMeetingMinutes({ meeting, detail, isHost, router, load }) {
  const minutes = ref(null)
  const minutesStale = ref(false)
  const minutesHasText = ref(true)
  const aiInfo = ref(null)
  const minutesBusy = ref(false)
  const chapters = ref([])
  const agenda = ref({ items: [], index: -1, startedAtMs: 0 })

  let pollTimer = null
  let chapterTimer = null
  let chapterTries = 0

  function resetChapterTries() {
    chapterTries = 0
  }

  /* 纪要仍在排队 / 生成中时每 2 秒静默刷新一次（会后识别进度已改为 SSE 推送） */
  function schedulePoll() {
    window.clearTimeout(pollTimer)
    if (!meeting.value) return
    const status = minutes.value ? minutes.value.status : ''
    if (status === 'pending' || status === 'running') {
      pollTimer = window.setTimeout(() => load(true), 2000)
    }
  }

  async function refreshMinutes() {
    if (!meeting.value) return
    const id = meeting.value.id
    try {
      const data = await API.fetchMinutes(id)
      if (!meeting.value || meeting.value.id !== id) return
      minutes.value = data.minutes || null
      minutesStale.value = Boolean(data.stale)
      minutesHasText.value = Boolean(data.hasText)
      aiInfo.value = data.ai || null
      /* 纪要成功或失败后章节任务都还在跑（失败时走规则兜底），空列表就补拉几次 */
      if (
        minutes.value &&
        ['ready', 'failed'].includes(minutes.value.status) &&
        !chapters.value.length &&
        chapterTries < 15
      ) {
        chapterTries += 1
        chapterTimer = window.setTimeout(() => loadChapters(id), 2000)
      }
    } catch (e) {
      /* 纪要查询失败不阻塞详情页，保留详情接口里已有的纪要数据 */
    }
    schedulePoll()
  }

  async function loadChapters(id) {
    try {
      const data = await API.fetchChapters(id)
      if (!meeting.value || meeting.value.id !== id) return
      chapters.value = (data && data.chapters) || []
      if (
        !chapters.value.length &&
        chapterTries < 15 &&
        minutes.value &&
        ['ready', 'failed'].includes(minutes.value.status)
      ) {
        chapterTries += 1
        chapterTimer = window.setTimeout(() => loadChapters(id), 2500)
      }
    } catch (e) {
      /* 章节拉取失败保留已有列表 */
    }
  }

  const minutesStatus = computed(() => {
    const status = minutes.value ? minutes.value.status : ''
    if (status === 'pending' || status === 'running') return { label: '生成中', type: 'warning' }
    if (status === 'ready') return { label: '已生成', type: 'success' }
    if (status === 'failed') return { label: '生成失败', type: 'danger' }
    return { label: '未生成', type: '' }
  })

  /* Ollama 不可用时服务端会用本地规则摘要兜底，此时 minutes.model === 'rule' */
  const minutesFallback = computed(() => Boolean(minutes.value && minutes.value.model === 'rule'))
  const aiModelName = computed(() => (aiInfo.value && aiInfo.value.model) || 'qwen2.5:7b')

  const canGenerateMinutes = computed(() => {
    const m = meeting.value
    if (!m || !isHost.value) return false
    return ['ready', 'partial_ready', 'ended_unexpected'].includes(m.status) && minutesHasText.value
  })

  /* 纪要纯文本 / Markdown：复制与本地导出共用 */
  function minutesMarkdown() {
    const m = minutes.value
    if (!m) return ''
    const lines = [`# ${meeting.value ? meeting.value.title : '会议'} · 会议纪要`, '']
    if (m.summary) lines.push('## 摘要', '', m.summary, '')
    if (m.decisions && m.decisions.length) {
      lines.push('## 决议', '')
      m.decisions.forEach((item) => lines.push(`- ${item}`))
      lines.push('')
    }
    if (m.todos && m.todos.length) {
      lines.push('## 待办', '')
      m.todos.forEach((todo) => {
        const who = [todo.owner, todo.due].filter(Boolean).join(' · ')
        lines.push(`- [${todo.done ? 'x' : ' '}] ${todo.text}${who ? `（${who}）` : ''}`)
      })
      lines.push('')
    }
    if (m.keywords && m.keywords.length) {
      lines.push('## 关键词', '', m.keywords.map((word) => `\`${word}\``).join(' '), '')
    }
    return `${lines.join('\n').trim()}\n`
  }

  async function copyMinutes() {
    const text = minutesMarkdown()
    if (!text) return
    const ok = await copyText(text)
    showToast(
      ok
        ? { message: '纪要已复制为 Markdown', tone: 'success' }
        : { message: '复制失败，请检查剪贴板权限', tone: 'error' }
    )
  }

  function exportMinutes() {
    const text = minutesMarkdown()
    if (!text) return
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${meeting.value ? meeting.value.title : '会议'}_纪要.md`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  async function regenerateMinutes() {
    if (minutesBusy.value || !meeting.value) return
    minutesBusy.value = true
    chapterTries = 0
    /* 重新生成会同时重切章节：先清空旧章节，任务完成后由轮询补拉新结果 */
    chapters.value = []
    try {
      const data = await API.generateMinutes(meeting.value.id)
      minutes.value = data.minutes || minutes.value
      showToast({
        message: data.queued ? '已开始重新生成会议纪要' : '纪要任务已在生成中',
        tone: 'success'
      })
      schedulePoll()
    } catch (e) {
      showToast({ message: e.message, tone: 'error' })
    } finally {
      minutesBusy.value = false
    }
  }

  async function toggleTodo(todo) {
    if (!meeting.value) return
    const previous = todo.done
    todo.done = !previous
    try {
      const data = await API.updateMinutesTodo(meeting.value.id, todo.id, todo.done)
      if (data && data.minutes) minutes.value = data.minutes
    } catch (e) {
      todo.done = previous
      showToast({ message: e.message, tone: 'error' })
    }
  }

  /* 章节跳转：统一进入后期工作台定位；有录音时自动开始合流试听 */
  function openChapter(chapter) {
    const id = meeting.value.id
    const t = Math.max(0, Math.floor((Number(chapter.startMs) || 0) / 1000))
    const hasAudio = detail.value && detail.value.assets && detail.value.assets.length
    const query = {}
    if (t > 0) query.t = t
    if (hasAudio) query.play = '1'
    router.push({ path: `/meetings/${id}/timeline`, query })
  }

  function stopMinutesTimers() {
    window.clearTimeout(pollTimer)
    window.clearTimeout(chapterTimer)
  }

  return {
    minutes,
    minutesStale,
    minutesHasText,
    aiInfo,
    minutesBusy,
    chapters,
    agenda,
    minutesStatus,
    minutesFallback,
    aiModelName,
    canGenerateMinutes,
    resetChapterTries,
    schedulePoll,
    refreshMinutes,
    copyMinutes,
    exportMinutes,
    regenerateMinutes,
    toggleTodo,
    openChapter,
    stopMinutesTimers
  }
}
