/* 会议详情：只读真实数据，不再用公式合成
 * 参会者来自会议成员，资产来自 recording_assets，事件来自 track_event，
 * 缺口按同一路音轨相邻资产的时间间隔算出，识别进度来自 asr_jobs。
 */

const PALETTE = [
  '#007AFF', '#00C7BE', '#FF9500', '#FF375F', '#5856D6',
  '#34C759', '#30B0C7', '#AF52DE', '#A2845E', '#6C6C70'
]

/* 同一路音轨相邻资产间隔超过这个阈值才算缺口 */
const GAP_THRESHOLD_MS = 1500

/* 服务端签发 TRTC 凭证时用的 userId 规则，录音资产的 pid 就是它 */
export function trtcIdForUser(userId) {
  const id = String(userId || '').replace(/-/g, '').slice(0, 16)
  return id ? `u_${id}` : ''
}

function colorOf(name) {
  const text = String(name || '')
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) % 100000
  }
  return PALETTE[hash % PALETTE.length]
}

function fmtSize(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  const kb = value / 1024
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

/* 事件类型 → 时间轴上的标题与语气 */
const EVENT_META = {
  join: { tone: 'ok', title: '加入会议', detail: () => '发布麦克风音轨' },
  leave: { tone: 'idle', title: '离开会议', detail: (body) => (body && body.detail) || '音轨停止' },
  reconnect: { tone: 'warn', title: '断线重连', detail: (body) => (body && body.detail) || '网络中断后恢复' },
  device: { tone: 'warn', title: '切换输入设备', detail: (body) => (body && body.detail) || '' },
  mute: { tone: 'idle', title: '静音', detail: (body) => (body && body.detail) || '停止发布本机麦克风' },
  unmute: { tone: 'ok', title: '取消静音', detail: () => '恢复发布本机麦克风' },
  gap: { tone: 'warn', title: '录音缺口', detail: (body) => (body && body.detail) || '这一路音轨出现中断' },
  recording: { tone: 'warn', title: '录音暂停 / 恢复', detail: (body) => (body && body.detail) || '主持人调整了录音状态' }
}

export function buildMeetingDetail(meeting, participants = [], extra = {}) {
  const assetRows = Array.isArray(extra.assets) ? extra.assets : []
  const segmentRows = Array.isArray(extra.segments) ? extra.segments : []
  const eventRows = Array.isArray(extra.events) ? extra.events : []
  const trackStatus = new Map(
    (Array.isArray(extra.trackStatuses) ? extra.trackStatuses : []).map((item) => [item.assetId, item])
  )

  const base = {
    stats: {
      duration: meeting ? meeting.durationSec || 0 : 0,
      participants: 0,
      assets: 0,
      segments: meeting ? meeting.segments || 0 : 0,
      gaps: 0
    },
    participants: [],
    assets: [],
    events: []
  }

  if (!meeting) return base

  const names = Array.isArray(meeting.members) ? meeting.members : []
  const memberIds = Array.isArray(meeting.memberIds) ? meeting.memberIds : []
  const memberProfiles = Array.isArray(meeting.memberProfiles) ? meeting.memberProfiles : []
  const isLive = meeting.status === 'live'
  const isExpired = meeting.status === 'expired'

  /* 成员 → 详情页的人；pid 用服务端签发凭证时的 userId 规则对齐录音资产 */
  const people = names.map((name, index) => {
    const seeded = participants.find((item) => item.name === name)
    const userId = memberIds[index] || ''
    const profile = memberProfiles[index] || {}
    return {
      id: trtcIdForUser(userId) || `p${index + 1}`,
      pid: trtcIdForUser(userId),
      userId,
      name,
      avatar: profile.avatar || '',
      role: index === 0 ? '主持人' : (seeded && seeded.role) || '参会者',
      color: (seeded && seeded.c) || colorOf(name),
      joinSec: null,
      leaveSec: null,
      speakingSec: 0,
      segments: 0,
      assets: 0,
      gaps: 0
    }
  })

  const ownerOf = (pid) => {
    if (!pid) return null
    return people.find((person) => person.pid === pid || person.userId === pid) || null
  }

  /* 资产里出现没登记成成员的人（例如主持人自己没进成员表），补一条，别丢数据 */
  const ownerForAsset = (asset) => {
    const found = ownerOf(asset.pid)
    if (found) return found
    const person = {
      id: asset.pid || `p${people.length + 1}`,
      pid: asset.pid || '',
      userId: '',
      name: asset.pid ? `参会者 ${asset.pid.slice(-4)}` : '未知成员',
      avatar: '',
      role: '参会者',
      color: colorOf(asset.pid),
      joinSec: null,
      leaveSec: null,
      speakingSec: 0,
      segments: 0,
      assets: 0,
      gaps: 0
    }
    people.push(person)
    return person
  }

  if (meeting.status === 'scheduled') {
    base.stats.participants = people.length
    return base
  }

  base.stats.participants = people.length

  /* 事件先按人归位，入会/离会时间从真实事件里取 */
  const events = []
  eventRows.forEach((row) => {
    const meta = EVENT_META[row.type]
    if (!meta) return
    const person = ownerOf(row.pid)
    events.push({
      id: row.id,
      t: Math.round(Number(row.t) || 0),
      type: row.type,
      tone: meta.tone,
      title: person ? `${person.name} ${meta.title}` : meta.title,
      detail: meta.detail(row.body)
    })
    if (!person) return
    if (row.type === 'join') {
      person.joinSec = person.joinSec === null ? Math.round(row.t) : Math.min(person.joinSec, Math.round(row.t))
    }
    if (row.type === 'leave') {
      person.leaveSec = person.leaveSec === null ? Math.round(row.t) : Math.max(person.leaveSec, Math.round(row.t))
    }
  })

  if (isExpired) {
    base.participants = people
    base.stats.participants = people.length
    return base
  }

  /* 资产按人归位，同时算缺口 */
  const assets = []
  const perPerson = new Map()
  assetRows.forEach((row) => {
    const person = ownerForAsset(row)
    if (!perPerson.has(person.id)) perPerson.set(person.id, [])
    perPerson.get(person.id).push(row)

    /* 资产状态：录制中 → 识别中 → 已完成 / 识别失败，看的是真实任务状态 */
    const track = trackStatus.get(row.id)
    const state = track ? track.status : ''
    const status = isLive
      ? 'recording'
      : state === 'failed'
        ? 'failed'
        : state === 'done'
          ? 'uploaded'
          : state === 'pending' || state === 'running'
            ? 'processing'
            : 'uploaded'

    assets.push({
      id: row.id,
      participantId: person.id,
      name: person.name,
      avatar: person.avatar || '',
      color: person.color,
      part: Number(row.part) || 1,
      offsetMs: Number(row.offsetMs) || 0,
      durationMs: Number(row.durationMs) || 0,
      status,
      progress: status === 'processing' ? Number(track && track.progress) || 0 : status === 'uploaded' || status === 'failed' ? 100 : 0,
      stage: status === 'processing' ? String((track && track.stage) || '') : '',
      key: `recordings/${meeting.id}/${row.pid || person.id}_${Number(row.part) || 1}.webm`,
      size: fmtSize(row.sizeBytes)
    })
  })

  perPerson.forEach((list, personId) => {
    const person = people.find((item) => item.id === personId)
    if (!person) return
    const ordered = [...list].sort((a, b) => (Number(a.offsetMs) || 0) - (Number(b.offsetMs) || 0))
    person.assets = ordered.length
    const firstStart = Number(ordered[0].offsetMs) || 0
    const lastEnd = ordered.reduce(
      (max, item) => Math.max(max, (Number(item.offsetMs) || 0) + (Number(item.durationMs) || 0)),
      0
    )
    if (person.joinSec === null) person.joinSec = Math.round(firstStart / 1000)
    if (person.leaveSec === null && !isLive) person.leaveSec = Math.round(lastEnd / 1000)

    for (let i = 1; i < ordered.length; i += 1) {
      const previousEnd = (Number(ordered[i - 1].offsetMs) || 0) + (Number(ordered[i - 1].durationMs) || 0)
      const currentStart = Number(ordered[i].offsetMs) || 0
      const missing = currentStart - previousEnd
      if (missing <= GAP_THRESHOLD_MS) continue
      person.gaps += 1
      events.push({
        id: `gap-${person.id}-${i}`,
        t: Math.round(currentStart / 1000),
        type: 'gap',
        tone: 'warn',
        title: `录音缺口 ${(missing / 1000).toFixed(1)} 秒`,
        detail: `${person.name} 的音轨在此处断开，${(missing / 1000).toFixed(1)} 秒后继续`
      })
    }
  })

  /* 发言时长与字幕段数按片段统计 */
  const segmentsByPid = new Map()
  segmentRows.forEach((segment) => {
    const key = String(segment.pid || '')
    if (!key) return
    const stat = segmentsByPid.get(key) || { count: 0, speaking: 0 }
    stat.count += 1
    stat.speaking += Math.max(0, (Number(segment.end) || 0) - (Number(segment.start) || 0))
    segmentsByPid.set(key, stat)
  })
  people.forEach((person) => {
    const stat = segmentsByPid.get(person.pid) || segmentsByPid.get(person.userId)
    if (!stat) return
    person.segments = stat.count
    person.speakingSec = Math.round(stat.speaking)
  })

  events.sort((a, b) => a.t - b.t)

  base.participants = people
  base.assets = assets
  base.events = events
  base.stats.assets = assets.length
  base.stats.gaps = people.reduce((sum, person) => sum + person.gaps, 0)
  if (segmentRows.length) base.stats.segments = segmentRows.length
  return base
}
