/* 本地 AI 能力：会议纪要、章节切分、字幕翻译
 * 统一走本机 Ollama（Node 内置 fetch 调用，不引入第三方依赖）。
 * 模型不可用时抛错，由调用方降级：章节走规则兜底，纪要 / 翻译返回失败信息，不影响录制、字幕与原文导出。
 */
import { createHash } from 'node:crypto'

const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:7b'
const AI_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS) || 120000
const AI_CHUNK_CHARS = Number(process.env.OLLAMA_CHUNK_CHARS) || 6000

export function aiConfig() {
  return { baseUrl: OLLAMA_BASE_URL, model: OLLAMA_MODEL }
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (v) => String(v).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/* 片段当前有效文本：定稿 > 会后校正 > 实时识别 */
export function segmentText(seg) {
  return String((seg && (seg.final || seg.post || seg.realtime)) || '').trim()
}

/* 统一成带时间与说话人的行，供模型阅读与哈希 */
export function buildAiSource(segments, participants) {
  const nameOf = (pid) => {
    const person = (participants || []).find((item) => item.id === pid)
    return person ? person.name : '未知说话人'
  }
  const lines = []
  const items = []
  ;(segments || [])
    .slice()
    .sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0))
    .forEach((seg) => {
      const text = segmentText(seg)
      if (!text) return
      const startMs = Math.max(0, Math.round((Number(seg.start) || 0) * 1000))
      const speaker = nameOf(seg.pid)
      lines.push(`[${formatClock(startMs)}] ${speaker}：${text}`)
      items.push({ id: seg.id, speaker, startMs, endMs: Math.max(startMs, Math.round((Number(seg.end) || 0) * 1000)), text })
    })
  const text = lines.join('\n')
  const sourceHash = createHash('sha1').update(text).digest('hex')
  return { text, items, sourceHash }
}

async function ollamaChat(messages, { json = false, timeoutMs = AI_TIMEOUT_MS, temperature = 0.2 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        format: json ? 'json' : undefined,
        options: { temperature },
        messages
      })
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`本地模型返回 ${res.status}${detail ? `：${detail.slice(0, 120)}` : ''}`)
    }
    const data = await res.json()
    const content = data && data.message && data.message.content ? String(data.message.content) : ''
    if (!content.trim()) throw new Error('本地模型返回了空内容')
    return content
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('本地模型响应超时')
    if (err && /fetch failed|ECONNREFUSED|ENOTFOUND/i.test(String(err.message || err))) {
      throw new Error('本地模型不可用，请确认 Ollama 已启动')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

function parseJsonLoose(text) {
  const raw = String(text || '').trim()
  try {
    return JSON.parse(raw)
  } catch (e) {
    /* 模型偶尔会在 JSON 外包一层 ```json 代码块 */
    const match = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
    if (match) {
      try {
        return JSON.parse(match[1].trim())
      } catch (err) {
        return null
      }
    }
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1))
      } catch (err) {
        return null
      }
    }
    return null
  }
}

function normalizeTodos(list, participants) {
  const names = (participants || []).map((item) => item.name).filter(Boolean)
  return (Array.isArray(list) ? list : [])
    .map((item, index) => {
      const raw = typeof item === 'string' ? { text: item } : item || {}
      const text = String(raw.text || raw.task || raw.content || '').trim().slice(0, 200)
      if (!text) return null
      let owner = String(raw.owner || raw.assignee || '').trim().slice(0, 40)
      if (owner && !names.includes(owner)) {
        const hit = names.find((name) => owner.includes(name) || name.includes(owner))
        owner = hit || ''
      }
      return {
        id: `todo_${index + 1}`,
        text,
        owner,
        due: String(raw.due || raw.deadline || '').trim().slice(0, 40),
        done: Boolean(raw.done)
      }
    })
    .filter(Boolean)
    .slice(0, 20)
}

function normalizeMinutes(parsed, participants) {
  const data = parsed && typeof parsed === 'object' ? parsed : {}
  const summary = String(data.summary || '').trim().slice(0, 500)
  const decisions = (Array.isArray(data.decisions) ? data.decisions : [])
    .map((item) => String(typeof item === 'string' ? item : item && item.text ? item.text : '').trim())
    .filter(Boolean)
    .slice(0, 20)
  const keywords = (Array.isArray(data.keywords) ? data.keywords : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 8)
  return {
    summary,
    decisions,
    todos: normalizeTodos(data.todos, participants),
    keywords
  }
}

const MINUTES_SYSTEM = `你是会议纪要助手。根据带时间与说话人的会议字幕，输出严格 JSON：
{"summary":"不超过200字的会议摘要","decisions":["决议1","决议2"],"todos":[{"text":"待办内容","owner":"负责人姓名（必须是字幕里出现过的说话人，没有就留空）","due":"截止时间（没有就留空）"}],"keywords":["关键词"]}
要求：只依据字幕内容，不编造；使用简体中文；不要输出 JSON 以外的任何文字。`

async function summarizeChunk(chunkText, participants) {
  const content = await ollamaChat([
    { role: 'system', content: MINUTES_SYSTEM },
    { role: 'user', content: `会议字幕片段：\n${chunkText}` }
  ], { json: true })
  const parsed = parseJsonLoose(content)
  if (!parsed) throw new Error('本地模型输出不是合法 JSON')
  return normalizeMinutes(parsed, participants)
}

function mergeMinutes(list) {
  const summary = list
    .map((item) => item.summary)
    .filter(Boolean)
    .join(' ')
    .slice(0, 500)
  const decisions = []
  const todos = []
  const keywords = []
  list.forEach((item) => {
    item.decisions.forEach((text) => {
      if (!decisions.includes(text)) decisions.push(text)
    })
    item.todos.forEach((todo) => {
      if (!todos.some((entry) => entry.text === todo.text)) todos.push(todo)
    })
    item.keywords.forEach((word) => {
      if (!keywords.includes(word)) keywords.push(word)
    })
  })
  return {
    summary,
    decisions: decisions.slice(0, 20),
    todos: todos.map((todo, index) => ({ ...todo, id: `todo_${index + 1}` })).slice(0, 20),
    keywords: keywords.slice(0, 8)
  }
}

/* 生成会议纪要：长会议按片段切成多块分别摘要后合并 */
export async function generateMinutes({ segments, participants, agenda }) {
  const source = buildAiSource(segments, participants)
  if (!source.items.length) throw new Error('没有可用于生成纪要的字幕内容')

  const agendaText = (agenda || []).length
    ? `\n会议议程：${agenda.map((item, index) => `${index + 1}. ${item.title}（${item.durationMin} 分钟）`).join('；')}`
    : ''

  /* 按字符数分块，块之间保持顺序 */
  const chunks = []
  let current = []
  let size = 0
  source.items.forEach((item) => {
    const line = `[${formatClock(item.startMs)}] ${item.speaker}：${item.text}`
    if (current.length && size + line.length > AI_CHUNK_CHARS) {
      chunks.push(current.join('\n'))
      current = []
      size = 0
    }
    current.push(line)
    size += line.length
  })
  if (current.length) chunks.push(current.join('\n'))

  let result
  if (chunks.length === 1) {
    const content = await ollamaChat(
      [
        { role: 'system', content: MINUTES_SYSTEM },
        { role: 'user', content: `会议字幕：\n${chunks[0]}${agendaText}` }
      ],
      { json: true }
    )
    const parsed = parseJsonLoose(content)
    if (!parsed) throw new Error('本地模型输出不是合法 JSON')
    result = normalizeMinutes(parsed, participants)
  } else {
    const partials = []
    for (const chunk of chunks) {
      partials.push(await summarizeChunk(chunk, participants))
    }
    result = mergeMinutes(partials)
  }

  return { ...result, model: OLLAMA_MODEL, sourceHash: source.sourceHash }
}

/* 章节切分：优先本地模型，失败或未启用时按停顿 / 时长规则兜底 */
export async function generateChapters({ segments, participants }) {
  const source = buildAiSource(segments, participants)
  if (!source.items.length) return { chapters: [], model: 'rule', fallback: false }

  const totalMs = source.items[source.items.length - 1].endMs || source.items[source.items.length - 1].startMs
  try {
    const lines = source.items
      .map((item) => `[${formatClock(item.startMs)}] ${item.speaker}：${item.text}`)
      .join('\n')
      .slice(0, AI_CHUNK_CHARS * 2)
    const content = await ollamaChat(
      [
        {
          role: 'system',
          content: `你是会议章节切分助手。根据带时间的字幕划分 3 到 12 个连续章节，输出严格 JSON：
{"chapters":[{"title":"不超过20字的章节标题","start":"mm:ss","end":"mm:ss","summary":"不超过60字的概述"}]}
要求：章节按时间升序、互不重叠、覆盖整场会议；使用简体中文；不要输出 JSON 以外的任何文字。`
        },
        { role: 'user', content: `会议字幕：\n${lines}` }
      ],
      { json: true, timeoutMs: Math.min(AI_TIMEOUT_MS, 60000) }
    )
    const parsed = parseJsonLoose(content)
    const raw = parsed && Array.isArray(parsed.chapters) ? parsed.chapters : []
    const toMs = (value, fallback) => {
      if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value)
      const parts = String(value || '')
        .trim()
        .split(':')
        .map((part) => Number(part))
      if (parts.some((part) => !Number.isFinite(part))) return fallback
      if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000
      if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000
      return fallback
    }
    const chapters = raw
      .map((item, index) => {
        const startMs = Math.max(0, toMs(item.start, index === 0 ? 0 : NaN))
        const endMs = Math.max(0, toMs(item.end, index === raw.length - 1 ? totalMs : NaN))
        const title = String(item.title || '').trim().slice(0, 30)
        if (!title || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null
        return {
          seq: 0,
          title,
          startMs,
          endMs: Math.min(endMs, Math.max(totalMs, endMs)),
          summary: String(item.summary || '').trim().slice(0, 120)
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.startMs - b.startMs)
      .slice(0, 12)
    if (chapters.length >= 2) {
      chapters.forEach((item, index) => {
        item.seq = index
      })
      return { chapters, model: OLLAMA_MODEL, fallback: false }
    }
  } catch (e) {
    /* 模型不可用或输出不合法：走规则兜底 */
  }

  /* 规则兜底：停顿 > 8 秒或累计满 10 分钟切一章，标题取该章前 8 个字 */
  const chapters = []
  let bucket = []
  const flush = () => {
    if (!bucket.length) return
    const first = bucket[0]
    const last = bucket[bucket.length - 1]
    const title = bucket
      .map((item) => item.text)
      .join('')
      .slice(0, 8)
    chapters.push({
      seq: chapters.length,
      title: title || `第 ${chapters.length + 1} 段`,
      startMs: first.startMs,
      endMs: Math.max(last.endMs, last.startMs + 1000),
      summary: ''
    })
    bucket = []
  }
  source.items.forEach((item) => {
    if (bucket.length) {
      const prev = bucket[bucket.length - 1]
      const gap = item.startMs - prev.endMs
      const span = item.endMs - bucket[0].startMs
      if (gap > 8000 || span >= 10 * 60 * 1000) flush()
    }
    bucket.push(item)
  })
  flush()
  return { chapters: chapters.slice(0, 12), model: 'rule', fallback: true }
}

/* 批量翻译：返回 { translations: Map<segmentId, text>, failed: number } */
export async function translateSegments(segments, lang) {
  const target = lang === 'en' ? '英文' : '中文'
  const source = lang === 'en' ? '中文' : '英文'
  const list = (segments || []).filter((seg) => segmentText(seg))
  const translations = new Map()
  let failed = 0
  const BATCH = 20
  for (let offset = 0; offset < list.length; offset += BATCH) {
    const batch = list.slice(offset, offset + BATCH)
    const payload = batch.map((seg, index) => `${index + 1}. ${segmentText(seg)}`).join('\n')
    try {
      const content = await ollamaChat(
        [
          {
            role: 'system',
            content: `你是字幕翻译助手。把每条${source}字幕翻译成${target}，保持口语自然、不增删信息。
输入是带序号的多行字幕，输出严格 JSON：{"lines":["译文1","译文2",...]}，行数与输入一一对应。不要输出 JSON 以外的任何文字。`
          },
          { role: 'user', content: payload }
        ],
        { json: true, timeoutMs: 60000, temperature: 0.1 }
      )
      const parsed = parseJsonLoose(content)
      const lines = parsed && Array.isArray(parsed.lines) ? parsed.lines : null
      if (!lines || lines.length !== batch.length) {
        failed += batch.length
        continue
      }
      batch.forEach((seg, index) => {
        const text = String(lines[index] || '').trim()
        if (text) translations.set(seg.id, text)
        else failed += 1
      })
    } catch (e) {
      failed += batch.length
    }
  }
  return { translations, failed }
}
