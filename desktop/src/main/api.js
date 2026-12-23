/* 主进程 · 接口层（REST 契约 → IPC）
 * 与 server/index.js 的路由、错误码、响应结构一一对应，仅把 JSON 文件换成 SQLite。
 * 渲染层通过 preload 的 window.voxnote.api.request({ method, path, body }) 调用，
 * 返回与服务端相同的信封：成功 { code: 0, data }，失败 { code, message }。
 */
import { getDatabase } from './db.js'
import { buildMeetingDetail } from '../../../server/detail.js'
import { buildSrt, buildAss } from '../../../server/exporters.js'
import { newMeetingNo, parseJoinCode } from '../../../server/meetingNo.js'

function pad(value) {
  return String(value).padStart(2, '0')
}

function ok(data) {
  return { code: 0, data }
}

function fail(code, message) {
  return { code, message }
}

const METHOD_NOT_ALLOWED = () => fail(40001, '不支持的请求方法')
const NOT_FOUND_API = () => fail(40401, '接口不存在')

/* 会议成员 → 带颜色的参会者对象 */
function meetingParticipants(meeting, participants) {
  const members = meeting && meeting.members && meeting.members.length ? meeting.members : []
  const list = members.map((name, index) => {
    const person = participants.find((item) => item.name === name)
    if (person) return { ...person }
    return { id: `p${index + 1}`, name, role: '参会者', c: '#8E8E93', muted: false }
  })
  return list.length ? list : participants.map((item) => ({ ...item }))
}

function titleBase(meeting) {
  const base = String((meeting && meeting.title) || '会议').split('·')[0].trim()
  const safe = base.replace(/[\\/:*?"<>|]/g, '')
  return safe || '会议'
}

function monthDay(meeting) {
  const month = parseInt(String((meeting && meeting.month) || '').replace(/[^\d]/g, ''), 10)
  const day = parseInt(String((meeting && meeting.day) || '').replace(/[^\d]/g, ''), 10)
  const now = new Date()
  const m = Number.isFinite(month) && month > 0 ? month : now.getMonth() + 1
  const d = Number.isFinite(day) && day > 0 ? day : now.getDate()
  return `${pad(m)}${pad(d)}`
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

function stamp(now) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function randomCode(len) {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let out = ''
  for (let i = 0; i < len; i += 1) {
    out += charset[Math.floor(Math.random() * charset.length)]
  }
  return out
}

/* ---------- 读取 ---------- */

function listParticipants(db) {
  return db
    .prepare('SELECT * FROM participants ORDER BY seq ASC')
    .all()
    .map((row) => {
      const item = { id: row.id, name: row.name, role: row.role, c: row.color, muted: Boolean(row.muted) }
      if (row.tag) item.tag = row.tag
      return item
    })
}

function meetingMembers(db, meetingId) {
  return db
    .prepare('SELECT name FROM meeting_members WHERE meeting_id = ? ORDER BY seq ASC')
    .all(meetingId)
    .map((row) => row.name)
}

function rowToMeeting(db, row) {
  if (!row) return null
  const meeting = {
    id: row.id,
    title: row.title,
    status: row.status,
    role: row.role,
    day: row.day,
    month: row.month,
    startedAt: row.started_at,
    durationSec: row.duration_sec,
    participants: row.participants,
    segments: row.segments
  }
  if (row.progress !== null) meeting.progress = row.progress
  if (row.done_tracks !== null) meeting.doneTracks = row.done_tracks
  if (row.total_tracks !== null) meeting.totalTracks = row.total_tracks
  if (row.recording !== null) meeting.recording = Boolean(row.recording)
  if (row.captions !== null) meeting.captions = Boolean(row.captions)
  if (row.invite !== null) meeting.invite = row.invite
  if (row.invite_code !== null) meeting.inviteCode = row.invite_code
  if (row.room_id !== null) meeting.roomId = row.room_id
  if (row.meeting_no !== null) meeting.meetingNo = row.meeting_no
  if (row.locked !== null) meeting.locked = Boolean(row.locked)
  if (row.scheduled_ms !== null && row.scheduled_ms !== undefined) meeting.scheduledMs = Number(row.scheduled_ms) || 0
  meeting.members = meetingMembers(db, row.id)
  return meeting
}

function listMeetings(db) {
  return db
    .prepare('SELECT * FROM meetings ORDER BY seq DESC')
    .all()
    .map((row) => rowToMeeting(db, row))
}

function findMeeting(db, meetingId) {
  return rowToMeeting(db, db.prepare('SELECT * FROM meetings WHERE id = ?').get(meetingId))
}

function rowToSegment(row) {
  const segment = {
    id: row.id,
    pid: row.pid,
    start: row.start,
    end: row.end,
    conf: row.conf,
    realtime: row.realtime,
    post: row.post,
    final: row.final
  }
  if (row.revision !== null) segment.revision = row.revision
  return segment
}

function listSegments(db) {
  return db
    .prepare('SELECT * FROM segments ORDER BY seq ASC')
    .all()
    .map(rowToSegment)
}

function currentMeeting(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('current_meeting')
  return row ? JSON.parse(row.value) : { id: '', durationSec: 0 }
}

function segmentsOf(db, meetingId) {
  return meetingId === currentMeeting(db).id ? listSegments(db) : []
}

function listExports(db) {
  return db
    .prepare('SELECT * FROM exports ORDER BY seq DESC')
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      size: row.size,
      at: row.at,
      status: row.status
    }))
}

/* ---------- 写入 ---------- */

function createMeeting(db, body) {
  const now = new Date()
  const hh = pad(now.getHours())
  const mm = pad(now.getMinutes())
  const id = `m_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${hh}${mm}${pad(now.getSeconds())}`
  const taken = db
    .prepare('SELECT meeting_no FROM meetings WHERE meeting_no IS NOT NULL')
    .all()
    .map((row) => row.meeting_no)
  const meetingNo = newMeetingNo(taken)
  const inviteCode = randomCode(6)
  const host = typeof body.host === 'string' && body.host.trim() ? body.host.trim() : '我'
  const scheduledMs = Number(body.scheduledAtMs) || 0
  const when = scheduledMs ? new Date(scheduledMs) : now

  const meeting = {
    id,
    title: (typeof body.title === 'string' && body.title.trim()) || `${host}的会议`,
    status: 'scheduled',
    role: 'host',
    day: String(when.getDate()),
    month: `${when.getMonth() + 1}月`,
    startedAt: scheduledMs
      ? `${when.getFullYear() === now.getFullYear() && when.getMonth() === now.getMonth() && when.getDate() === now.getDate() ? '今天' : `${when.getMonth() + 1}月${when.getDate()}日`} ${pad(when.getHours())}:${pad(when.getMinutes())}`
      : `今天 ${hh}:${mm}`,
    scheduledMs,
    durationSec: 0,
    participants: 0,
    segments: 0,
    recording: Boolean(body.recording),
    captions: Boolean(body.captions),
    inviteCode,
    meetingNo,
    roomId: meetingNo,
    locked: false,
    /* 邀请链接由客户端按实际访问地址拼（同源 + hash 路由），本机库不再存域名 */
    invite: '',
    members: [host]
  }

  const seq = (db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM meetings').get()).seq
  db.exec('BEGIN')
  try {
    db.prepare(`
      INSERT INTO meetings (
        id, seq, title, status, role, day, month, started_at, duration_sec, participants, segments,
        recording, captions, invite, invite_code, room_id, meeting_no, locked, scheduled_ms, progress, done_tracks, total_tracks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      meeting.id,
      seq,
      meeting.title,
      meeting.status,
      meeting.role,
      meeting.day,
      meeting.month,
      meeting.startedAt,
      meeting.durationSec,
      meeting.participants,
      meeting.segments,
      bool(meeting.recording),
      bool(meeting.captions),
      meeting.invite,
      meeting.inviteCode,
      meeting.roomId,
      meeting.meetingNo,
      bool(meeting.locked),
      scheduledMs,
      null,
      null,
      null
    )
    meeting.members.forEach((name, index) => {
      db.prepare('INSERT INTO meeting_members (meeting_id, seq, name) VALUES (?, ?, ?)').run(id, index, name)
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return { meetingId: id, roomId: meeting.roomId, inviteCode, meetingNo, meeting }
}

function bool(value) {
  return value ? 1 : 0
}

function updateMeeting(db, meetingId, patch) {
  const columns = Object.keys(patch)
  if (!columns.length) return findMeeting(db, meetingId)
  const assignments = columns.map((column) => `${column} = ?`).join(', ')
  const values = columns.map((column) => patch[column])
  db.prepare(`UPDATE meetings SET ${assignments} WHERE id = ?`).run(...values, meetingId)
  return findMeeting(db, meetingId)
}

function setCurrentMeeting(db, meetingId, durationSec) {
  db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(
    JSON.stringify({ id: meetingId, durationSec }),
    'current_meeting'
  )
}

/* 服务端会议的本地镜像：会议元数据以服务端为准，详情/时间轴/导出仍读本机库 */
function mirrorMeeting(db, payload) {
  const id = String(payload.id || '').trim()
  if (!id) return fail(40001, '缺少会议 id')
  const values = {
    title: String(payload.title || '会议'),
    status: String(payload.status || 'scheduled'),
    role: payload.role === 'member' ? 'member' : 'host',
    day: String(payload.day || ''),
    month: String(payload.month || ''),
    started_at: String(payload.startedAt || ''),
    duration_sec: Number(payload.durationSec) || 0,
    participants: Number(payload.participants) || 0,
    recording: bool(payload.recording),
    captions: bool(payload.captions),
    invite: payload.invite ? String(payload.invite) : null,
    invite_code: payload.inviteCode ? String(payload.inviteCode) : null,
    room_id: payload.roomId ? String(payload.roomId) : null,
    meeting_no: payload.meetingNo ? String(payload.meetingNo) : null,
    locked: bool(payload.locked),
    scheduled_ms: Number(payload.scheduledMs) || 0
  }
  const members = Array.isArray(payload.members)
    ? payload.members.map((name) => String(name)).filter(Boolean).slice(0, 20)
    : []

  db.exec('BEGIN')
  try {
    const exists = db.prepare('SELECT id FROM meetings WHERE id = ?').get(id)
    if (exists) {
      const columns = Object.keys(values)
      const assignments = columns.map((column) => `${column} = ?`).join(', ')
      db.prepare(`UPDATE meetings SET ${assignments} WHERE id = ?`).run(
        ...columns.map((column) => values[column]),
        id
      )
    } else {
      const seq = db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM meetings').get().seq
      db.prepare(`
        INSERT INTO meetings (
          id, seq, title, status, role, day, month, started_at, duration_sec, participants, segments,
          recording, captions, invite, invite_code, room_id, meeting_no, locked, scheduled_ms, progress, done_tracks, total_tracks
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)
      `).run(
        id,
        seq,
        values.title,
        values.status,
        values.role,
        values.day,
        values.month,
        values.started_at,
        values.duration_sec,
        values.participants,
        values.recording,
        values.captions,
        values.invite,
        values.invite_code,
        values.room_id,
        values.meeting_no,
        values.locked,
        values.scheduled_ms
      )
    }
    db.prepare('DELETE FROM meeting_members WHERE meeting_id = ?').run(id)
    members.forEach((name, index) => {
      db.prepare('INSERT INTO meeting_members (meeting_id, seq, name) VALUES (?, ?, ?)').run(id, index, name)
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return ok({ id })
}

/* 删除本机镜像：服务端会议删掉后，本地库里对应的成员、录音登记一起清掉 */
function deleteLocalMeeting(db, meeting) {
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM meeting_members WHERE meeting_id = ?').run(meeting.id)
    db.prepare('DELETE FROM recordings WHERE meeting_id = ?').run(meeting.id)
    db.prepare('DELETE FROM meetings WHERE id = ?').run(meeting.id)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return ok({ id: meeting.id })
}

/* 本地录音登记：文件在磁盘上，库里只存元信息 */
function listRecordings(db, meetingId) {
  return db
    .prepare('SELECT * FROM recordings WHERE meeting_id = ? ORDER BY created_at DESC')
    .all(meetingId)
    .map((row) => ({
      id: row.id,
      userId: row.user_id,
      path: row.file_path,
      fileName: String(row.file_path).split(/[\\/]/).pop(),
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      durationSec: row.duration_sec,
      startedAt: row.started_at,
      createdAt: row.created_at
    }))
}

function startMeeting(db, meeting) {
  const now = new Date()
  const updated = updateMeeting(db, meeting.id, {
    status: 'live',
    started_at: `今天 ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    duration_sec: 0,
    participants: Math.max(1, meetingMembers(db, meeting.id).length)
  })
  setCurrentMeeting(db, meeting.id, 0)
  return ok({ meeting: updated })
}

function endMeeting(db, meeting, body) {
  const raw = Number(body.durationSec)
  const durationSec = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
  const updated = updateMeeting(db, meeting.id, {
    status: 'ready',
    duration_sec: durationSec,
    participants: Math.max(1, meetingMembers(db, meeting.id).length),
    locked: 0
  })
  setCurrentMeeting(db, '', durationSec)
  return ok({ meeting: updated })
}

function saveSegment(db, id, body) {
  const row = db.prepare('SELECT * FROM segments WHERE id = ?').get(id)
  if (!row) return null
  const segment = rowToSegment(row)
  if (typeof body.finalText === 'string') segment.final = body.finalText
  const revision = Number(body.revision)
  segment.revision = Number.isFinite(revision) ? revision : (Number(segment.revision) || 0) + 1

  db.prepare('UPDATE segments SET final = ?, revision = ? WHERE id = ?').run(
    segment.final,
    segment.revision,
    segment.id
  )
  return { id: segment.id, revision: segment.revision, final: segment.final }
}

function createExport(db, meeting, body) {
  const type = String(body.type || 'srt').toLowerCase()
  if (type === 'png') return fail(40001, 'PNG 导出尚未实现')
  if (type !== 'srt' && type !== 'ass') return fail(40001, '不支持的导出格式')

  const segments = segmentsOf(db, meeting.id)
  const participants = listParticipants(db)
  const options = { range: body.range, content: body.content, showWho: body.showWho }
  const content =
    type === 'srt'
      ? buildSrt(segments, participants, options)
      : buildAss(segments, participants, { ...options, title: meeting.title })

  const now = new Date()
  const fileName = `${titleBase(meeting)}_${monthDay(meeting)}.${type}`
  const size = formatSize(Buffer.byteLength(content, 'utf8'))
  // 导出 ID 精确到秒；同一秒内连续导出（如先 SRT 后 ASS）时追加序号避免主键冲突
  let exportId = `exp_${stamp(now)}`
  for (let suffix = 2; db.prepare('SELECT 1 FROM exports WHERE id = ?').get(exportId); suffix += 1) {
    exportId = `exp_${stamp(now)}_${suffix}`
  }
  const seq = (db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM exports').get()).seq

  db.exec('BEGIN')
  try {
    db.prepare('INSERT INTO exports (id, seq, name, type, size, at, status) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      exportId,
      seq,
      fileName,
      type === 'srt' ? 'SRT' : 'ASS',
      size,
      `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
      'done'
    )
    db.prepare('INSERT INTO export_files (export_id, content) VALUES (?, ?)').run(exportId, content)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return ok({ exportId, fileName, size, content })
}

function downloadExport(db, exportId) {
  const item = db.prepare('SELECT * FROM exports WHERE id = ?').get(exportId)
  if (!item) return fail(40401, '导出文件不存在')

  const stored = db.prepare('SELECT content FROM export_files WHERE export_id = ?').get(exportId)
  let content = stored ? stored.content : null
  if (typeof content !== 'string') {
    if (item.type === 'SRT') content = buildSrt(listSegments(db), listParticipants(db), {})
    else if (item.type === 'ASS') content = buildAss(listSegments(db), listParticipants(db), {})
    else return fail(40401, '导出文件不存在')
  }

  return ok({ name: item.name, content })
}

/* ---------- 路由 ---------- */

function handleMeetings(db, method, rest, query) {
  if (rest.length === 0) {
    if (method === 'GET') return ok(listMeetings(db))
    if (method === 'POST') return ok(createMeeting(db, query.body || {}))
    return METHOD_NOT_ALLOWED()
  }

  if (rest[0] === 'join' && rest.length === 1) {
    if (method !== 'POST') return METHOD_NOT_ALLOWED()
    const raw = String((query.body || {}).code || '').trim()
    const code = parseJoinCode(raw)
    const row = code
      ? db
          .prepare('SELECT * FROM meetings WHERE meeting_no = ? OR invite_code = ? OR id = ?')
          .get(code, code, raw)
      : null
    if (!row) return fail(40403, '会议号或邀请码无效，请与主持人确认')
    if (row.locked) return fail(40303, '主持人已锁定会议，暂时无法加入')
    const built = rowToMeeting(db, row)
    return ok({ meetingId: built.id, meeting: built })
  }

  /* /v1/meetings/mirror：把服务端会议元数据同步到本机库 */
  if (rest[0] === 'mirror' && rest.length === 1) {
    if (method !== 'POST') return METHOD_NOT_ALLOWED()
    return mirrorMeeting(db, query.body || {})
  }

  if (rest[0] === 'live' && rest.length === 1) {
    if (method !== 'GET') return METHOD_NOT_ALLOWED()
    const meeting = rowToMeeting(db, db.prepare("SELECT * FROM meetings WHERE status = 'live' LIMIT 1").get())
    if (!meeting) return fail(40402, '当前没有进行中的会议')
    const participants = listParticipants(db)
    return ok({
      meeting,
      participants: meetingParticipants(meeting, participants),
      subtitles: db
        .prepare('SELECT pid, t, text, draft FROM subtitles ORDER BY seq ASC')
        .all()
        .map((row) => ({ pid: row.pid, t: row.t, text: row.text, draft: Boolean(row.draft) }))
    })
  }

  const meeting = findMeeting(db, rest[0])

  if (rest.length === 1) {
    if (method === 'DELETE') {
      if (!meeting) return fail(40401, '会议不存在')
      return deleteLocalMeeting(db, meeting)
    }
    if (method !== 'GET') return METHOD_NOT_ALLOWED()
    if (!meeting) return fail(40401, '会议不存在')
    return ok(meeting)
  }

  if (rest.length === 2) {
    if (!meeting) return fail(40401, '会议不存在')
    const sub = rest[1]

    if (sub === 'detail') {
      if (method !== 'GET') return METHOD_NOT_ALLOWED()
      const detail = buildMeetingDetail(meeting, listParticipants(db))
      return ok({
        meeting,
        stats: detail.stats,
        participants: detail.participants,
        assets: detail.assets,
        events: detail.events,
        recordings: listRecordings(db, meeting.id)
      })
    }

    if (sub === 'start') {
      if (method !== 'POST') return METHOD_NOT_ALLOWED()
      return startMeeting(db, meeting)
    }

    if (sub === 'end') {
      if (method !== 'POST') return METHOD_NOT_ALLOWED()
      return endMeeting(db, meeting, query.body || {})
    }

    if (sub === 'lock') {
      if (method !== 'POST') return METHOD_NOT_ALLOWED()
      const locked = Boolean((query.body || {}).locked)
      return ok({ meeting: updateMeeting(db, meeting.id, { locked: bool(locked) }) })
    }

    if (sub === 'timeline') {
      if (method !== 'GET') return METHOD_NOT_ALLOWED()
      const durationSec = meeting.durationSec || currentMeeting(db).durationSec
      return ok({
        meeting,
        participants: meetingParticipants(meeting, listParticipants(db)),
        segments: segmentsOf(db, meeting.id),
        durationSec
      })
    }

    if (sub === 'subtitles') {
      if (method !== 'GET') return METHOD_NOT_ALLOWED()
      const feed = meeting.id === currentMeeting(db).id
        ? db.prepare('SELECT pid, t, text, draft FROM subtitles ORDER BY seq ASC').all()
        : []
      const raw = Number(query.get('after'))
      const start = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
      return ok({
        items: feed.slice(start).map((row) => ({ pid: row.pid, t: row.t, text: row.text, draft: Boolean(row.draft) })),
        cursor: feed.length
      })
    }

    if (sub === 'exports') {
      if (method === 'GET') return ok(listExports(db))
      if (method === 'POST') return createExport(db, meeting, query.body || {})
      return METHOD_NOT_ALLOWED()
    }
  }

  /* 会后识别任务由服务端编排（录音资产也在服务端），本机没有对应接口 */
  return fail(40401, '接口不存在')
}

export function handleApiRequest({ method = 'GET', path = '/', body } = {}) {
  const db = getDatabase()
  const url = new URL(path, 'http://desktop.local')
  const parts = url.pathname.split('/').filter(Boolean)
  const query = { get: (key) => url.searchParams.get(key), body }

  try {
    if (parts[0] !== 'v1') return NOT_FOUND_API()

    const resource = parts[1]
    const rest = parts.slice(2)

    if (resource === 'health' && rest.length === 0) {
      if (method !== 'GET') return METHOD_NOT_ALLOWED()
      return ok({ ok: true, ts: Date.now() })
    }

    if (resource === 'meetings') return handleMeetings(db, method, rest, query)

    if (resource === 'segments' && rest.length === 1) {
      if (method !== 'PATCH') return METHOD_NOT_ALLOWED()
      const saved = saveSegment(db, rest[0], body || {})
      if (!saved) return fail(40401, '片段不存在')
      return ok(saved)
    }

    if (resource === 'exports' && rest.length === 2 && rest[1] === 'download') {
      if (method !== 'GET') return METHOD_NOT_ALLOWED()
      return downloadExport(db, rest[0])
    }

    return NOT_FOUND_API()
  } catch (err) {
    console.error('[voxnote] api error', err)
    return fail(50001, '服务器内部错误')
  }
}
