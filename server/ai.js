/* AI 能力：会议纪要、章节切分、字幕翻译
 * 优先使用管理后台配置的外部 OpenAI 兼容大模型 API，未配置或失败时回退服务端 Ollama；
 * 仍不可用时纪要降级为本地规则摘要、章节走规则兜底、翻译保留原文；不引入第三方依赖。
 */
import { createHash } from 'node:crypto'
import { getMeta } from './db.js'
import {
  AI_CONFIG_KEY,
  chatCompletionsUrl,
  externalApiReady,
  normalizeAiSettings
} from './ai-config.js'

const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:7b'
const AI_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS) || 120000
const AI_CHUNK_CHARS = Number(process.env.OLLAMA_CHUNK_CHARS) || 6000
const OLLAMA_DOWN_MESSAGE = '本地模型不可用，请确认 Ollama 已启动'
/* 纪要生成走本地规则兜底时保存的模型标识，前端据此提示「当前为规则摘要」 */
export const FALLBACK_MODEL = 'rule'
/* Ollama 连不上时短暂冷却，避免紧接着的章节 / 翻译请求再次等待连接失败 */
let ollamaCooldownUntil = 0

function readAiSettings() {
  let raw = {}
  try {
    const stored = getMeta(AI_CONFIG_KEY)
    if (stored) raw = JSON.parse(stored) || {}
  } catch (e) {
    raw = {}
  }
  return normalizeAiSettings(raw)
}

/* 只向客户端暴露提供方与模型名，不返回 API 地址与密钥 */
export function aiConfig() {
  const settings = readAiSettings()
  if (externalApiReady(settings)) {
    return { provider: 'external', model: settings.model }
  }
  return { provider: 'ollama', model: OLLAMA_MODEL }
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
  if (Date.now() < ollamaCooldownUntil) throw new Error(OLLAMA_DOWN_MESSAGE)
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
    if (err && err.name === 'AbortError') {
      ollamaCooldownUntil = Date.now() + 60000
      throw new Error('本地模型响应超时')
    }
    if (err && /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT/i.test(String(err.message || err))) {
      ollamaCooldownUntil = Date.now() + 60000
      throw new Error(OLLAMA_DOWN_MESSAGE)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

function externalMessageContent(data) {
  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null
  const message = choice && choice.message ? choice.message : null
  let content = message ? message.content : ''
  if (Array.isArray(content)) {
    content = content
      .map((part) => (typeof part === 'string' ? part : part && typeof part.text === 'string' ? part.text : ''))
      .join('')
  }
  return String(content || '').trim()
}

async function externalChat(settings, messages, { timeoutMs, temperature = 0.2 } = {}) {
  const url = chatCompletionsUrl(settings.baseUrl)
  const waitMs = Math.min(300000, Math.max(5000, Number(timeoutMs) || settings.timeoutMs || 60000))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), waitMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: settings.model,
        stream: false,
        temperature,
        messages
      })
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      let hint = `外部大模型 API 返回 ${res.status}`
      if (res.status === 401 || res.status === 403) {
        hint = '外部大模型 API 鉴权失败，请检查管理后台配置的 API Key'
      } else if (res.status === 404) {
        hint = '外部大模型 API 模型或接口地址不存在，请检查管理后台配置'
      } else if (res.status === 429) {
        hint = '外部大模型 API 请求过于频繁或额度不足'
      } else if (res.status >= 500) {
        hint = `外部大模型服务暂时异常（${res.status}）`
      }
      const safeDetail = String(detail || '').replace(/\s+/g, ' ').slice(0, 120)
      throw new Error(`${hint}${safeDetail ? `：${safeDetail}` : ''}`)
    }
    const data = await res.json().catch(() => null)
    const content = externalMessageContent(data)
    if (!content) throw new Error('外部大模型 API 返回了空内容')
    return content
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('外部大模型 API 响应超时')
    const message = String((err && err.message) || err)
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|socket/i.test(message)) {
      throw new Error(`外部大模型 API 连接失败：${message.slice(0, 100)}`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/* 统一入口：管理后台启用了外部 API 则优先调用，失败的请求回退到本地 Ollama；两者都失败才抛错。
 * 返回 { content, provider, model }，便于调用方记录实际使用的模型。 */
async function aiChat(messages, options = {}) {
  const settings = readAiSettings()
  if (externalApiReady(settings)) {
    try {
      const content = await externalChat(settings, messages, options)
      return { content, provider: 'external', model: settings.model }
    } catch (extErr) {
      const extReason = String((extErr && extErr.message) || extErr).slice(0, 160)
      console.warn(`[voxnote-ai] external API failed, trying Ollama: ${extReason}`)
      try {
        const content = await ollamaChat(messages, options)
        return { content, provider: 'ollama', model: OLLAMA_MODEL }
      } catch (ollamaErr) {
        const ollamaReason = String((ollamaErr && ollamaErr.message) || ollamaErr).slice(0, 120)
        throw new Error(`外部大模型 API 不可用（${extReason}）；本地 Ollama 也不可用（${ollamaReason}）`)
      }
    }
  }
  const content = await ollamaChat(messages, options)
  return { content, provider: 'ollama', model: OLLAMA_MODEL }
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

/* ---------- 规则兜底纪要：Ollama 不可用或输出异常时，直接基于字幕提取摘要 / 决议 / 待办 / 关键词 ---------- */

const FALLBACK_DECISION_RE =
  /(决定|决议|敲定|拍板|达成一致|一致同意|一致通过|得出结论|最终确定|就定|采用|选定|统一用|就这么定)/
const FALLBACK_TODO_RE =
  /(负责|跟进|对接|落实|推进|提交|整理|通知|发给|回复|修改|修复|优化|补充|反馈|处理|待办|deadline|ddl|记得|别忘了|确认一下|(?:需要|要|得).{0,10}(?:完成|处理|跟进|确认|提交|安排|准备|上线|修改|修复|测试|整理|通知|反馈|发|做|改|写|落实|推进))/
const FALLBACK_DUE_RE =
  /((?:下周[一二三四五六日天]?|本周[一二三四五六日天]?|这周[一二三四五六日天]?|下个月|月底|月初|周[一二三四五六日天]|星期[一二三四五六日天]|今天|明天|后天)(?:上午|下午|晚上|中午|下班前|之前|前|内)?|(?:\d{1,2}月\d{1,2}日(?:前|之前)?)|(?:\d{1,2}[号点](?:前|之前)?))/
const FALLBACK_STOP_WORDS = new Set([
  '我们', '你们', '他们', '大家', '这个', '那个', '这些', '那些', '然后', '就是', '其实', '所以', '因为',
  '但是', '不过', '如果', '的话', '可以', '没有', '什么', '怎么', '怎样', '现在', '今天', '明天', '昨天',
  '需要', '比较', '这样', '还是', '应该', '可能', '知道', '觉得', '时候', '一下', '这么', '那么', '进行',
  '一个', '一些', '以及', '或者', '而且', '当然', '主要', '相关', '方面', '内容', '情况', '同时', '之后',
  '之前', '目前', '后面', '开始', '结束', '只是', '不是', '有点', '真的', '非常', '特别', '东西', '事情',
  '时间', '地方', '这里', '那里', '已经', '还有', '比如', '关于', '对于', '通过', '一起', '直接', '具体',
  '应该', '能够', '希望', '感觉', '看到', '听到', '说话', '会议', '会上', '这边', '那边', '怎么样'
])
const ZH_SEGMENTER = (() => {
  try {
    return typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
  } catch (e) {
    return null
  }
})()

function cleanFallbackText(text) {
  return String(text || '')
    .replace(/^((嗯|啊|呃|哦|那个|然后|就是|其实|所以|但是|不过)[，,、\s]*)+/, '')
    .replace(/\s+/g, ' ')
    .replace(/[，,、；;：:\s]+$/, '')
    .trim()
}

function fallbackSentences(items) {
  const result = []
  ;(items || []).forEach((item) => {
    let pieces = String(item.text || '')
      .split(/[。！？!?；;\n]+/)
      .map((part) => part.trim())
      .filter(Boolean)
    if (pieces.length === 1 && pieces[0].length > 90) {
      pieces = pieces[0]
        .split(/[，,]+/)
        .map((part) => part.trim())
        .filter((part) => part.length >= 4)
    }
    pieces.forEach((piece) => {
      const text = cleanFallbackText(piece)
      if (!text) return
      result.push({ ...item, text: text.slice(0, 140) })
    })
  })
  return result
}

function fallbackKeywords(items, participants) {
  const counts = new Map()
  const names = new Set((participants || []).map((person) => String(person.name || '').trim()).filter(Boolean))
  const add = (word, weight = 1) => {
    const key = String(word || '').trim()
    if (!key || key.length < 2 || key.length > 8) return
    if (names.has(key) || FALLBACK_STOP_WORDS.has(key)) return
    if (/^\d+$/.test(key)) return
    counts.set(key, (counts.get(key) || 0) + weight)
  }
  ;(items || []).forEach((item) => {
    const text = String(item.text || '')
    if (ZH_SEGMENTER) {
      for (const part of ZH_SEGMENTER.segment(text)) {
        if (!part.isWordLike) continue
        add(part.segment, 1)
      }
    } else {
      const chunks = text.match(/[\u4e00-\u9fa5]{2,}/g) || []
      chunks.forEach((chunk) => {
        for (let size = 2; size <= Math.min(4, chunk.length); size += 1) {
          for (let i = 0; i + size <= chunk.length; i += 1) add(chunk.slice(i, i + size), 1)
        }
      })
    }
    const ascii = text.match(/[A-Za-z][A-Za-z0-9+#._-]{1,15}/g) || []
    ascii.forEach((word) => add(word, 1))
  })
  const ranked = [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .map(([word]) => word)
  if (ranked.length) return ranked.slice(0, 8)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([word]) => word)
}

function generateRuleMinutes({ source, participants, agenda }) {
  const items = (source && source.items) || []
  const sentences = fallbackSentences(items)
  const keywords = fallbackKeywords(items, participants)

  const decisions = []
  const decisionSeen = new Set()
  const todoSeen = new Set()
  const rawTodos = []

  sentences.forEach((sentence) => {
    const text = sentence.text
    if (!text || /[？?]$/.test(text)) return
    if (text.length >= 3 && text.length <= 100 && FALLBACK_DECISION_RE.test(text)) {
      const key = text.replace(/[\s，,。.；;：:]/g, '').slice(0, 18)
      if (key && !decisionSeen.has(key)) {
        decisionSeen.add(key)
        decisions.push(text.replace(/[。；;]+$/, '').slice(0, 100))
      }
    }
    if (FALLBACK_TODO_RE.test(text) && text.length >= 4) {
      const key = text.replace(/[\s，,。.；;：:]/g, '').slice(0, 18)
      if (!key || todoSeen.has(key)) return
      todoSeen.add(key)
      const dueMatch = text.match(FALLBACK_DUE_RE)
      rawTodos.push({
        text: text.replace(/[。；;]+$/, '').slice(0, 120),
        owner: sentence.speaker && sentence.speaker !== '未知说话人' ? sentence.speaker : '',
        due: dueMatch ? dueMatch[0].slice(0, 24) : ''
      })
    }
  })

  const todos = normalizeTodos(rawTodos, participants).slice(0, 12)

  const durationMs = items.length
    ? Math.max(0, Number(items[items.length - 1].endMs || 0) - Number(items[0].startMs || 0))
    : 0
  const durationText =
    durationMs >= 60000
      ? `${Math.max(1, Math.round(durationMs / 60000))} 分钟`
      : `${Math.max(1, Math.round(durationMs / 1000))} 秒`
  const speakers = [...new Set(items.map((item) => item.speaker).filter((name) => name && name !== '未知说话人'))]

  const scored = sentences
    .map((sentence, index) => {
      let score = Math.min(sentence.text.length, 50) / 20
      if (FALLBACK_DECISION_RE.test(sentence.text)) score += 2.5
      if (FALLBACK_TODO_RE.test(sentence.text)) score += 1.2
      if (/(方案|计划|目标|需求|进度|预算|时间|上线|客户|用户|功能|设计|测试|产品|项目|安排|确认|风险|发布|数据)/.test(sentence.text)) {
        score += 1.5
      }
      if (sentence.text.length < 8) score -= 2
      if (sentence.text.length > 110) score -= 1
      return { ...sentence, score, order: index }
    })
    .sort((a, b) => b.score - a.score)

  const picked = []
  for (const sentence of scored) {
    const prefix = sentence.text.slice(0, 10)
    if (picked.some((item) => item.text.includes(prefix) || sentence.text.includes(item.text.slice(0, 10)))) continue
    picked.push(sentence)
    if (picked.length >= 3) break
  }
  picked.sort((a, b) => a.order - b.order)

  const parts = [`本次会议约 ${durationText}`]
  if (speakers.length) parts.push(`${speakers.slice(0, 4).join('、')}${speakers.length > 4 ? '等' : ''}参会`)
  let summary = `${parts.join('，')}。`
  if (agenda && agenda.length) {
    summary += `会议议程包括「${agenda.slice(0, 4).map((item) => item.title).join('、')}」。`
  } else if (keywords.length) {
    summary += `主要围绕${keywords.slice(0, 3).join('、')}展开讨论。`
  }
  if (picked.length) {
    const highlight = picked
      .map((sentence) => {
        const who = sentence.speaker && sentence.speaker !== '未知说话人' ? `${sentence.speaker}：` : ''
        return `${who}${sentence.text.replace(/[。；;]+$/, '').slice(0, 48)}`
      })
      .join('；')
    summary += `主要内容：${highlight}。`
  }
  if (decisions.length || todos.length) {
    summary += `共整理 ${decisions.length} 项决议、${todos.length} 项待办。`
  }

  return {
    summary: summary.slice(0, 480),
    decisions: decisions.slice(0, 12),
    todos,
    keywords
  }
}

const MINUTES_SYSTEM = `你是会议纪要助手。根据带时间与说话人的会议字幕，输出严格 JSON：
{"summary":"不超过200字的会议摘要","decisions":["决议1","决议2"],"todos":[{"text":"待办内容","owner":"负责人姓名（必须是字幕里出现过的说话人，没有就留空）","due":"截止时间（没有就留空）"}],"keywords":["关键词"]}
要求：只依据字幕内容，不编造；使用简体中文；不要输出 JSON 以外的任何文字。`

async function summarizeChunk(chunkText, participants) {
  const reply = await aiChat([
    { role: 'system', content: MINUTES_SYSTEM },
    { role: 'user', content: `会议字幕片段：\n${chunkText}` }
  ], { json: true })
  const parsed = parseJsonLoose(reply.content)
  if (!parsed) throw new Error('模型输出不是合法 JSON')
  return { minutes: normalizeMinutes(parsed, participants), model: reply.model }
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

/* 生成会议纪要：优先本地 Ollama；模型不可用、超时或输出异常时降级为本地规则摘要 */
export async function generateMinutes({ segments, participants, agenda }) {
  const source = buildAiSource(segments, participants)
  if (!source.items.length) throw new Error('没有可用于生成纪要的字幕内容')

  try {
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
    let usedModel = OLLAMA_MODEL
    if (chunks.length === 1) {
      const reply = await aiChat(
        [
          { role: 'system', content: MINUTES_SYSTEM },
          { role: 'user', content: `会议字幕：\n${chunks[0]}${agendaText}` }
        ],
        { json: true }
      )
      usedModel = reply.model
      const parsed = parseJsonLoose(reply.content)
      if (!parsed) throw new Error('模型输出不是合法 JSON')
      result = normalizeMinutes(parsed, participants)
    } else {
      const partials = []
      for (const chunk of chunks) {
        const part = await summarizeChunk(chunk, participants)
        partials.push(part.minutes)
        usedModel = part.model
      }
      result = mergeMinutes(partials)
    }
    if (
      !result.summary &&
      !result.decisions.length &&
      !result.todos.length &&
      !result.keywords.length
    ) {
      throw new Error('模型未返回有效的纪要内容')
    }
    return { ...result, model: usedModel, fallback: false, sourceHash: source.sourceHash }
  } catch (err) {
    const reason = String((err && err.message) || err).slice(0, 160)
    console.warn(`[voxnote-ai] minutes AI unavailable, using rule fallback: ${reason}`)
    const fallback = generateRuleMinutes({ source, participants, agenda })
    return {
      ...fallback,
      model: FALLBACK_MODEL,
      fallback: true,
      fallbackReason: reason,
      sourceHash: source.sourceHash
    }
  }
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
    const { content } = await aiChat(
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
      const { content } = await aiChat(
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
