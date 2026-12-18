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
    segmentId: String(raw.segmentId || '')
  }
}

export function buildSrt(segments, participants, options) {
  const opts = normalizeOptions(options)
  const blocks = []

  pickSegments(segments, participants, opts.range, opts.segmentId).forEach((seg) => {
    const text = textOf(seg, opts.content)
    if (text === null) return
    const who = opts.showWho ? `${nameOf(seg.pid, participants)}：` : ''
    blocks.push(`${blocks.length + 1}\n${srtTime(seg.start)} --> ${srtTime(seg.end)}\n${who}${text}`)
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
    const body = `${who}${text}`.replace(/\r?\n/g, '\\N')
    lines.push(`Dialogue: 0,${assTime(seg.start)},${assTime(seg.end)},Default,${nameOf(seg.pid, participants)},${body}`)
  })

  return `${header}\n${lines.join('\n')}\n`
}
