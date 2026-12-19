/* 字幕导出：SRT / ASS 文本生成（无第三方依赖） */

function pad(value, len = 2) {
  return String(value).padStart(len, '0')
}

export function srtTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${pad(h)}:${pad(m)}:${pad(s)},000`
}

export function assTime(seconds) {
  const totalCs = Math.max(0, Math.round((Number(seconds) || 0) * 100))
  const h = Math.floor(totalCs / 360000)
  const m = Math.floor((totalCs % 360000) / 6000)
  const s = Math.floor((totalCs % 6000) / 100)
  const cs = totalCs % 100
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`
}

function nameOf(pid, participants) {
  const person = (participants || []).find((item) => item.id === pid)
  return person ? person.name : '未知说话人'
}

function textOf(seg, content) {
  if (content === 'finalonly') return seg.final ? seg.final : null
  const base = seg.final || seg.post || ''
  return content === 'raw' ? `${base} （实时：${seg.realtime}）` : base
}

/* range: all=合并时间轴，per=逐人轨（每人一个文件），one=仅指定片段 */
function pickSegments(segments, participants, range, segmentId) {
  const list = (segments || []).map((seg, index) => ({ seg, index }))
  if (range === 'one') {
    const target = segmentId ? list.find((item) => item.seg.id === segmentId) : null
    return (target ? [target] : list.slice(0, 1)).map((item) => item.seg)
  }
  if (range === 'per') {
    const order = (participants || []).map((item) => item.id)
    return list
      .sort((a, b) => {
        const ia = order.indexOf(a.seg.pid)
        const ib = order.indexOf(b.seg.pid)
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.index - b.index
      })
      .map((item) => item.seg)
  }
  return list.sort((a, b) => a.seg.start - b.seg.start || a.index - b.index).map((item) => item.seg)
}

/* 逐人拆文件：一个说话人一组，顺序按参会者列表，不在列表里的放最后 */
export function groupBySpeaker(segments, participants) {
  const groups = new Map()
  ;(segments || []).forEach((seg) => {
    const pid = String(seg.pid || '')
    if (!groups.has(pid)) groups.set(pid, [])
    groups.get(pid).push(seg)
  })
  const order = (participants || []).map((item) => item.id)
  return Array.from(groups.entries())
    .map(([pid, list]) => ({
      pid,
      name: nameOf(pid, participants),
      segments: list.slice().sort((a, b) => a.start - b.start)
    }))
    .sort((a, b) => {
      const ia = order.indexOf(a.pid)
      const ib = order.indexOf(b.pid)
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
    })
}

function normalizeOptions(options) {
  const raw = options || {}
  return {
    range: raw.range === 'per' || raw.range === 'one' ? raw.range : 'all',
    content: raw.content === 'finalonly' || raw.content === 'raw' ? raw.content : 'final',
    showWho: Boolean(raw.showWho),
    segmentId: String(raw.segmentId || ''),
    /* 双语导出：segmentId → 译文；为空表示只导出原文 */
    translations: raw.translations && typeof raw.translations === 'object' ? raw.translations : null,
    lang: String(raw.lang || ''),
    chapters: Array.isArray(raw.chapters) ? raw.chapters : [],
    summary: String(raw.summary || ''),
    title: String(raw.title || '会议'),
    date: String(raw.date || ''),
    participants: Array.isArray(raw.participants) ? raw.participants : null
  }
}

function clock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

function translatedOf(seg, opts) {
  if (!opts.translations) return ''
  const value = opts.translations[seg.id]
  return typeof value === 'string' ? value.trim() : ''
}

export function buildSrt(segments, participants, options) {
  const opts = normalizeOptions(options)
  const blocks = []

  pickSegments(segments, participants, opts.range, opts.segmentId).forEach((seg) => {
    const text = textOf(seg, opts.content)
    if (text === null) return
    const who = opts.showWho ? `${nameOf(seg.pid, participants)}：` : ''
    const translated = translatedOf(seg, opts)
    const body = translated ? `${who}${text}\n${translated}` : `${who}${text}`
    blocks.push(`${blocks.length + 1}\n${srtTime(seg.start)} --> ${srtTime(seg.end)}\n${body}`)
  })

  return blocks.length ? `${blocks.join('\n\n')}\n` : ''
}

export function buildAss(segments, participants, options) {
  const opts = normalizeOptions(options)
  const header = [
    '[Script Info]',
    `Title: ${(options && options.title) || 'Voxnote 导出'}`,
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Source Han Sans SC,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,72,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, Text'
  ].join('\n')

  const lines = []
  pickSegments(segments, participants, opts.range, opts.segmentId).forEach((seg) => {
    const text = textOf(seg, opts.content)
    if (text === null) return
    const who = opts.showWho ? `${nameOf(seg.pid, participants)}：` : ''
    const translated = translatedOf(seg, opts)
    const merged = translated ? `${who}${text}\n${translated}` : `${who}${text}`
    const body = merged.replace(/\r?\n/g, '\\N')
    lines.push(`Dialogue: 0,${assTime(seg.start)},${assTime(seg.end)},Default,${nameOf(seg.pid, participants)},${body}`)
  })

  return `${header}\n${lines.join('\n')}\n`
}

/* 把连续同一说话人的片段合并成段，用于纯文稿导出 */
function paragraphsOf(segments, participants, opts) {
  const paragraphs = []
  pickSegments(segments, participants, opts.range, opts.segmentId).forEach((seg) => {
    const text = textOf(seg, opts.content)
    if (text === null || !text.trim()) return
    const speaker = nameOf(seg.pid, participants)
    const translated = translatedOf(seg, opts)
    const last = paragraphs[paragraphs.length - 1]
    if (last && last.speaker === speaker) {
      last.lines.push(text)
      if (translated) last.translated.push(translated)
    } else {
      paragraphs.push({
        speaker,
        start: Number(seg.start) || 0,
        lines: [text],
        translated: translated ? [translated] : []
      })
    }
  })
  return paragraphs
}

/* TXT 纯文稿：按说话人分段，[HH:MM] 姓名：内容，段落间空行分隔 */
export function buildTxt(segments, participants, options) {
  const opts = normalizeOptions(options)
  const paragraphs = paragraphsOf(segments, participants, opts)
  if (!paragraphs.length) return ''
  const blocks = paragraphs.map((item) => {
    const head = `[${clock(item.start)}] ${item.speaker}：`
    const original = item.lines.join('')
    const translated = item.translated.length ? `\n${item.translated.join('')}` : ''
    return `${head}${original}${translated}`
  })
  return `${blocks.join('\n\n')}\n`
}

/* Markdown 纯文稿：标题、时间、参会者、可选摘要与章节，正文按说话人分段 */
export function buildMarkdown(segments, participants, options) {
  const opts = normalizeOptions(options)
  const paragraphs = paragraphsOf(segments, participants, opts)
  if (!paragraphs.length) return ''
  const lines = [`# ${opts.title || '会议'}`, '']
  if (opts.date) lines.push(`- 时间：${opts.date}`)
  const names = (opts.participants || participants || []).map((item) => item.name).filter(Boolean)
  if (names.length) lines.push(`- 参会者：${names.join('、')}`)
  lines.push('')

  if (opts.summary) {
    lines.push('## 摘要', '', opts.summary, '')
  }

  const bodyLine = (item) => {
    const original = item.lines.join('')
    const translated = item.translated.length ? `\n  ${item.translated.join('')}` : ''
    return `**[${clock(item.start)}] ${item.speaker}：** ${original}${translated}`
  }

  if (opts.chapters && opts.chapters.length) {
    opts.chapters.forEach((chapter) => {
      lines.push(`## ${chapter.title}`, '')
      if (chapter.summary) lines.push(`> ${chapter.summary}`, '')
      paragraphs
        .filter((item) => {
          const startMs = item.start * 1000
          return startMs >= chapter.startMs && startMs < chapter.endMs
        })
        .forEach((item) => {
          lines.push(bodyLine(item), '')
        })
    })
  } else {
    paragraphs.forEach((item) => {
      lines.push(bodyLine(item), '')
    })
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`
}
