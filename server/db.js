/* 声笺 · 服务端存储（SQLite）
 * 会议、账号、字幕、片段、导出都落 SQLite；写操作按行更新，避免原来整份 JSON 覆盖导致的并发丢更新。
 * 首次启动若存在旧版 data.json，会自动导入并改名为 data.json.migrated。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const DIR = path.dirname(fileURLToPath(import.meta.url))
export const DB_FILE = process.env.VOXNOTE_DB || path.join(DIR, 'voxnote.db')
const LEGACY_FILE = path.join(DIR, 'data.json')

const db = new DatabaseSync(DB_FILE)
db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA synchronous = NORMAL')
db.exec('PRAGMA foreign_keys = ON')

db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(lower(username));

  CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    owner_id TEXT,
    day TEXT,
    month TEXT,
    started_at TEXT,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    participants INTEGER NOT NULL DEFAULT 0,
    segments_count INTEGER NOT NULL DEFAULT 0,
    recording INTEGER NOT NULL DEFAULT 0,
    captions INTEGER NOT NULL DEFAULT 0,
    invite TEXT,
    invite_code TEXT,
    meeting_no TEXT,
    room_id TEXT,
    locked INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    progress INTEGER,
    done_tracks INTEGER,
    total_tracks INTEGER,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_meetings_status ON meetings(status);

  CREATE TABLE IF NOT EXISTS meeting_members (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (meeting_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_members_user ON meeting_members(user_id);

  CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY,
    seq INTEGER NOT NULL,
    name TEXT NOT NULL,
    role TEXT,
    color TEXT,
    muted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS subtitles (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id TEXT NOT NULL,
    pid TEXT NOT NULL,
    t REAL,
    text TEXT NOT NULL,
    draft INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_subtitles_meeting ON subtitles(meeting_id, seq);

  CREATE TABLE IF NOT EXISTS segments (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    body TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_segments_meeting ON segments(meeting_id, seq);

  CREATE TABLE IF NOT EXISTS exports (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size TEXT,
    at TEXT,
    status TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_exports_meeting ON exports(meeting_id, created_at);

  CREATE TABLE IF NOT EXISTS export_files (
    export_id TEXT PRIMARY KEY REFERENCES exports(id) ON DELETE CASCADE,
    content TEXT NOT NULL
  );

  /* 逐人录音资产：主持人按人分轨录制，一路音轨一个文件、多个分片顺序追加。
   * offset_ms 相对会议开始；last_seq 记录已落盘的最大分片号，用来丢弃重传的分片 */
  CREATE TABLE IF NOT EXISTS recording_assets (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    pid TEXT NOT NULL,
    part INTEGER NOT NULL DEFAULT 1,
    offset_ms INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    mime TEXT,
    file_path TEXT NOT NULL,
    chunks INTEGER NOT NULL DEFAULT 0,
    last_seq INTEGER NOT NULL DEFAULT -1,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_assets_meeting ON recording_assets(meeting_id, offset_ms);
`)

/* 旧库升级：邀请有效期 24 小时，需要 expires_at 列 */
const meetingColumns = db.prepare('PRAGMA table_info(meetings)').all().map((col) => col.name)
if (!meetingColumns.includes('expires_at')) {
  db.exec('ALTER TABLE meetings ADD COLUMN expires_at INTEGER')
}

/* 旧库升级：录音改成边录边传后需要分片计数与最大分片号 */
const assetColumns = db.prepare('PRAGMA table_info(recording_assets)').all().map((col) => col.name)
if (!assetColumns.includes('chunks')) {
  db.exec('ALTER TABLE recording_assets ADD COLUMN chunks INTEGER NOT NULL DEFAULT 0')
}
if (!assetColumns.includes('last_seq')) {
  db.exec('ALTER TABLE recording_assets ADD COLUMN last_seq INTEGER NOT NULL DEFAULT -1')
}

/* ---------- meta ---------- */

export function getMeta(key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
  return row ? row.value : null
}

export function setMeta(key, value) {
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value))
}

/* ---------- 账号 ---------- */

function rowToUser(row) {
  if (!row) return null
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    salt: row.salt,
    passwordHash: row.password_hash,
    createdAt: row.created_at
  }
}

export function findUserByUsername(username) {
  return rowToUser(db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)').get(String(username || '')))
}

export function findUserById(id) {
  return rowToUser(db.prepare('SELECT * FROM users WHERE id = ?').get(String(id || '')))
}

export function insertUser(user) {
  db.prepare(
    'INSERT INTO users (id, username, display_name, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(user.id, user.username, user.displayName, user.salt, user.passwordHash, user.createdAt)
}

/* JWT 签名密钥：首次生成后固定，重启不会把所有人登出 */
export function getAuthSecret() {
  let secret = getMeta('auth_secret')
  if (!secret) {
    secret = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString('hex')
    setMeta('auth_secret', secret)
  }
  return secret
}

/* ---------- 会议 ---------- */

function hydrateMeeting(row) {
  if (!row) return null
  const members = db
    .prepare('SELECT user_id, name FROM meeting_members WHERE meeting_id = ? ORDER BY seq')
    .all(row.id)
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    ownerId: row.owner_id || '',
    memberIds: members.map((item) => item.user_id),
    members: members.map((item) => item.name),
    day: row.day || '',
    month: row.month || '',
    startedAt: row.started_at || '',
    durationSec: row.duration_sec || 0,
    participants: row.participants || 0,
    segments: row.segments_count || 0,
    recording: Boolean(row.recording),
    captions: Boolean(row.captions),
    invite: row.invite || '',
    inviteCode: row.invite_code || '',
    meetingNo: row.meeting_no || '',
    roomId: row.room_id || '',
    locked: Boolean(row.locked),
    expiresAt: row.expires_at || 0,
    progress: row.progress === null ? undefined : row.progress,
    doneTracks: row.done_tracks === null ? undefined : row.done_tracks,
    totalTracks: row.total_tracks === null ? undefined : row.total_tracks
  }
}

export function getMeeting(id) {
  return hydrateMeeting(db.prepare('SELECT * FROM meetings WHERE id = ?').get(String(id || '')))
}

/* 会议号 / 邀请码 / 会议 id 三种入口都能找到会议 */
export function findMeetingByCode(code, raw) {
  const row = db
    .prepare('SELECT * FROM meetings WHERE meeting_no = ? OR invite_code = ? OR id = ? LIMIT 1')
    .get(code, code, raw)
  return hydrateMeeting(row)
}

/* 当前账号可见的会议：自己主持，或者是成员 */
export function listMeetingsForUser(userId) {
  const rows = db
    .prepare(`
      SELECT m.* FROM meetings m
      WHERE m.owner_id IS NULL
         OR m.owner_id = ?
         OR EXISTS (SELECT 1 FROM meeting_members mm WHERE mm.meeting_id = m.id AND mm.user_id = ?)
      ORDER BY m.seq ASC
    `)
    .all(userId, userId)
  return rows.map(hydrateMeeting)
}

export function listMeetingNos() {
  return db.prepare('SELECT meeting_no FROM meetings WHERE meeting_no IS NOT NULL').all().map((row) => row.meeting_no)
}

/* 删除会议：字幕、片段、导出、成员一并清掉，导出文件按外键级联 */
export function deleteMeeting(id) {
  const target = String(id || '')
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM subtitles WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM segments WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM export_files WHERE export_id IN (SELECT id FROM exports WHERE meeting_id = ?)').run(target)
    db.prepare('DELETE FROM exports WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM recording_assets WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_members WHERE meeting_id = ?').run(target)
    const result = db.prepare('DELETE FROM meetings WHERE id = ?').run(target)
    db.exec('COMMIT')
    return result.changes > 0
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function insertMeeting(meeting) {
  const nextSeq = db.prepare('SELECT COALESCE(MIN(seq), 0) - 1 AS seq FROM meetings').get().seq
  db.exec('BEGIN')
  try {
    db.prepare(`
      INSERT INTO meetings (
        id, seq, title, status, owner_id, day, month, started_at, duration_sec, participants,
        segments_count, recording, captions, invite, invite_code, meeting_no, room_id, locked,
        progress, done_tracks, total_tracks, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      meeting.id,
      nextSeq,
      meeting.title,
      meeting.status,
      meeting.ownerId || null,
      meeting.day || null,
      meeting.month || null,
      meeting.startedAt || null,
      meeting.durationSec || 0,
      meeting.participants || 0,
      meeting.segments || 0,
      meeting.recording ? 1 : 0,
      meeting.captions ? 1 : 0,
      meeting.invite || null,
      meeting.inviteCode || null,
      meeting.meetingNo || null,
      meeting.roomId || null,
      meeting.locked ? 1 : 0,
      meeting.progress ?? null,
      meeting.doneTracks ?? null,
      meeting.totalTracks ?? null,
      new Date().toISOString(),
      meeting.expiresAt || Date.now() + 24 * 60 * 60 * 1000
    )
    const memberIds = Array.isArray(meeting.memberIds) ? meeting.memberIds : []
    const members = Array.isArray(meeting.members) ? meeting.members : []
    members.forEach((name, index) => {
      db.prepare('INSERT OR IGNORE INTO meeting_members (meeting_id, seq, user_id, name) VALUES (?, ?, ?, ?)').run(
        meeting.id,
        index,
        memberIds[index] || `legacy-${index}`,
        String(name)
      )
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return hydrateMeeting(db.prepare('SELECT * FROM meetings WHERE id = ?').get(meeting.id))
}

const MEETING_COLUMNS = {
  title: 'title',
  status: 'status',
  day: 'day',
  month: 'month',
  startedAt: 'started_at',
  durationSec: 'duration_sec',
  participants: 'participants',
  segments: 'segments_count',
  recording: 'recording',
  captions: 'captions',
  invite: 'invite',
  inviteCode: 'invite_code',
  meetingNo: 'meeting_no',
  roomId: 'room_id',
  locked: 'locked',
  progress: 'progress',
  doneTracks: 'done_tracks',
  totalTracks: 'total_tracks'
}

function columnValue(key, value) {
  if (key === 'recording' || key === 'captions' || key === 'locked') return value ? 1 : 0
  return value === undefined ? null : value
}

/* 只更新传入的字段，多人同时操作不同字段不会互相覆盖 */
export function updateMeeting(id, patch) {
  const entries = Object.entries(patch).filter(([key]) => MEETING_COLUMNS[key])
  if (!entries.length) return getMeeting(id)
  const assignments = entries.map(([key]) => `${MEETING_COLUMNS[key]} = ?`).join(', ')
  db.prepare(`UPDATE meetings SET ${assignments} WHERE id = ?`).run(
    ...entries.map(([key, value]) => columnValue(key, value)),
    String(id)
  )
  return getMeeting(id)
}

/* 加入会议即登记成员，返回登记后的会议 */
export function addMeetingMember(meetingId, userId, name) {
  const row = db.prepare('SELECT COALESCE(MAX(seq), -1) + 1 AS seq FROM meeting_members WHERE meeting_id = ?').get(meetingId)
  db.prepare('INSERT OR IGNORE INTO meeting_members (meeting_id, seq, user_id, name) VALUES (?, ?, ?, ?)').run(
    meetingId,
    row.seq,
    userId,
    name
  )
  return getMeeting(meetingId)
}

export function findLiveMeetingForUser(userId) {
  const row = db
    .prepare(`
      SELECT m.* FROM meetings m
      WHERE m.status = 'live'
        AND (m.owner_id IS NULL OR m.owner_id = ?
          OR EXISTS (SELECT 1 FROM meeting_members mm WHERE mm.meeting_id = m.id AND mm.user_id = ?))
      ORDER BY m.seq ASC LIMIT 1
    `)
    .get(userId, userId)
  return hydrateMeeting(row)
}

/* ---------- 参会者 / 字幕 / 片段 ---------- */

export function listParticipants() {
  return db
    .prepare('SELECT id, name, role, color, muted FROM participants ORDER BY seq')
    .all()
    .map((row) => ({ id: row.id, name: row.name, role: row.role || '参会者', c: row.color || '#8E8E93', muted: Boolean(row.muted) }))
}

export function countSubtitles(meetingId) {
  return db.prepare('SELECT COUNT(*) AS n FROM subtitles WHERE meeting_id = ?').get(meetingId).n
}

export function listSubtitles(meetingId, after) {
  const rows = db
    .prepare('SELECT pid, t, text, draft FROM subtitles WHERE meeting_id = ? ORDER BY seq LIMIT -1 OFFSET ?')
    .all(meetingId, after)
  return {
    items: rows.map((row) => ({ pid: row.pid, t: row.t, text: row.text, draft: Boolean(row.draft) })),
    cursor: countSubtitles(meetingId)
  }
}

export function insertSubtitle(meetingId, item) {
  db.prepare('INSERT INTO subtitles (meeting_id, pid, t, text, draft) VALUES (?, ?, ?, ?, ?)').run(
    meetingId,
    String(item.pid || ''),
    item.t ?? null,
    String(item.text || ''),
    item.draft ? 1 : 0
  )
}

export function insertAsset(meetingId, item) {
  const row = {
    id: item.id,
    pid: String(item.pid || ''),
    part: Number(item.part) || 1,
    offsetMs: Math.max(0, Math.round(Number(item.offsetMs) || 0)),
    durationMs: Math.max(0, Math.round(Number(item.durationMs) || 0)),
    sizeBytes: Math.max(0, Math.round(Number(item.sizeBytes) || 0)),
    mime: String(item.mime || 'audio/webm'),
    filePath: String(item.filePath || ''),
    chunks: Math.max(0, Math.round(Number(item.chunks) || 0)),
    lastSeq: Number.isFinite(Number(item.lastSeq)) ? Math.round(Number(item.lastSeq)) : -1,
    createdAt: Date.now()
  }
  db.prepare(
    `INSERT INTO recording_assets (id, meeting_id, pid, part, offset_ms, duration_ms, size_bytes, mime, file_path, chunks, last_seq, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    meetingId,
    row.pid,
    row.part,
    row.offsetMs,
    row.durationMs,
    row.sizeBytes,
    row.mime,
    row.filePath,
    row.chunks,
    row.lastSeq,
    row.createdAt
  )
  return row
}

/* 同一路音轨的第 N 个分片：只累加，不换文件 */
export function appendAssetChunk(id, { sizeBytes, durationMs, seq }) {
  db.prepare(
    `UPDATE recording_assets
     SET size_bytes = size_bytes + ?, chunks = chunks + 1,
         last_seq = ?, duration_ms = MAX(duration_ms, ?)
     WHERE id = ?`
  ).run(
    Math.max(0, Math.round(Number(sizeBytes) || 0)),
    Math.max(0, Math.round(Number(seq) || 0)),
    Math.max(0, Math.round(Number(durationMs) || 0)),
    String(id)
  )
  return findAsset(id)
}

/* 按 会议 + 说话人 + 分段号 找回同一路音轨，客户端重传分片时不会多建文件 */
export function findAssetByPart(meetingId, pid, part) {
  return (
    db
      .prepare(
        `SELECT id, meeting_id AS meetingId, pid, part, offset_ms AS offsetMs, duration_ms AS durationMs,
                size_bytes AS sizeBytes, mime, file_path AS filePath, chunks, last_seq AS lastSeq
         FROM recording_assets WHERE meeting_id = ? AND pid = ? AND part = ? LIMIT 1`
      )
      .get(String(meetingId), String(pid), Number(part) || 1) || null
  )
}

export function listAssets(meetingId) {
  return db
    .prepare(
      `SELECT id, pid, part, offset_ms AS offsetMs, duration_ms AS durationMs, size_bytes AS sizeBytes,
              mime, chunks, created_at AS createdAt
       FROM recording_assets WHERE meeting_id = ? ORDER BY offset_ms, part, created_at`
    )
    .all(meetingId)
}

export function findAsset(id) {
  return (
    db
      .prepare(
        `SELECT id, meeting_id AS meetingId, pid, part, offset_ms AS offsetMs, duration_ms AS durationMs,
                size_bytes AS sizeBytes, mime, file_path AS filePath
         FROM recording_assets WHERE id = ?`
      )
      .get(String(id || '')) || null
  )
}

export function listAssetPaths(meetingId) {
  return db
    .prepare('SELECT file_path AS filePath FROM recording_assets WHERE meeting_id = ?')
    .all(meetingId)
    .map((row) => row.filePath)
}

export function listSegments(meetingId) {
  return db
    .prepare('SELECT id, body FROM segments WHERE meeting_id = ? ORDER BY seq')
    .all(meetingId)
    .map((row) => ({ id: row.id, ...JSON.parse(row.body) }))
}

export function insertSegments(meetingId, list) {
  const maxRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM segments WHERE meeting_id = ?').get(meetingId)
  let seq = Number(maxRow.n) || 0
  db.exec('BEGIN')
  try {
    list.forEach((item) => {
      seq += 1
      db.prepare('INSERT INTO segments (id, meeting_id, seq, body) VALUES (?, ?, ?, ?)').run(
        item.id,
        meetingId,
        seq,
        JSON.stringify(item.body)
      )
    })
    db.prepare(
      'UPDATE meetings SET segments_count = (SELECT COUNT(*) FROM segments WHERE meeting_id = ?) WHERE id = ?'
    ).run(meetingId, meetingId)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return list.length
}

/* 同一段录音重跑识别时，先清掉它上一次的结果，避免片段重复 */
export function deleteSegmentsByAsset(meetingId, assetId) {
  const rows = db.prepare('SELECT id, body FROM segments WHERE meeting_id = ?').all(meetingId)
  const ids = rows
    .filter((row) => {
      try {
        return JSON.parse(row.body).assetId === assetId
      } catch (e) {
        return false
      }
    })
    .map((row) => row.id)
  ids.forEach((id) => db.prepare('DELETE FROM segments WHERE id = ?').run(id))
  return ids.length
}

export function updateSegment(id, patch) {
  const row = db.prepare('SELECT id, meeting_id, body FROM segments WHERE id = ?').get(String(id || ''))
  if (!row) return null
  const current = JSON.parse(row.body)
  const next = { ...patch }
  /* 没带版本号时自增，和原来的行为一致 */
  if (next.revision === undefined) next.revision = (Number(current.revision) || 0) + 1
  const body = { ...current, ...next }
  db.prepare('UPDATE segments SET body = ? WHERE id = ?').run(JSON.stringify(body), row.id)
  return { ...body, id: row.id, meetingId: row.meeting_id }
}

export function getCurrentMeeting() {
  const raw = getMeta('current_meeting')
  if (!raw) return { id: '', durationSec: 0 }
  try {
    const parsed = JSON.parse(raw)
    return { id: parsed.id || '', durationSec: Number(parsed.durationSec) || 0 }
  } catch (e) {
    return { id: '', durationSec: 0 }
  }
}

export function setCurrentMeeting(id, durationSec) {
  setMeta('current_meeting', JSON.stringify({ id, durationSec: Number(durationSec) || 0 }))
}

/* ---------- 导出 ---------- */

export function listExports(meetingId) {
  return db
    .prepare('SELECT id, name, type, size, at, status FROM exports WHERE meeting_id = ? ORDER BY created_at DESC')
    .all(meetingId)
}

export function findExport(id) {
  return db.prepare('SELECT id, meeting_id, name, type, size, at, status FROM exports WHERE id = ?').get(String(id || ''))
}

export function insertExport(meetingId, entry, content) {
  db.exec('BEGIN')
  try {
    db.prepare(
      'INSERT INTO exports (id, meeting_id, name, type, size, at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(entry.id, meetingId, entry.name, entry.type, entry.size || '', entry.at || '', entry.status || 'done', Date.now())
    db.prepare('INSERT INTO export_files (export_id, content) VALUES (?, ?)').run(entry.id, content)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function getExportContent(exportId) {
  const row = db.prepare('SELECT content FROM export_files WHERE export_id = ?').get(String(exportId || ''))
  return row ? row.content : null
}

/* ---------- 旧版 data.json 一次性导入 ---------- */

function migrateLegacyJson() {
  if (!fs.existsSync(LEGACY_FILE)) return
  if (getMeta('legacy_imported') === '1') {
    fs.renameSync(LEGACY_FILE, `${LEGACY_FILE}.migrated`)
    return
  }
  let legacy = null
  try {
    legacy = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'))
  } catch (err) {
    console.error('[voxnote-server] 旧数据解析失败，跳过导入：', err.message)
    return
  }

  db.exec('BEGIN')
  try {
    if (legacy.authSecret) setMeta('auth_secret', legacy.authSecret)
    ;(legacy.users || []).forEach((user) => {
      db.prepare(
        'INSERT OR IGNORE INTO users (id, username, display_name, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(user.id, user.username, user.displayName || user.username, user.salt || '', user.passwordHash || '', user.createdAt || new Date().toISOString())
    })
    ;(legacy.participants || []).forEach((person, index) => {
      db.prepare('INSERT OR IGNORE INTO participants (id, seq, name, role, color, muted) VALUES (?, ?, ?, ?, ?, ?)').run(
        person.id,
        index,
        person.name,
        person.role || '参会者',
        person.c || '#8E8E93',
        person.muted ? 1 : 0
      )
    })
    ;(legacy.meetings || []).forEach((meeting, index) => {
      db.prepare(`
        INSERT OR IGNORE INTO meetings (
          id, seq, title, status, owner_id, day, month, started_at, duration_sec, participants,
          segments_count, recording, captions, invite, invite_code, meeting_no, room_id, locked,
          progress, done_tracks, total_tracks, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        meeting.id,
        index,
        meeting.title || '会议',
        meeting.status || 'scheduled',
        meeting.ownerId || null,
        meeting.day || null,
        meeting.month || null,
        meeting.startedAt || null,
        meeting.durationSec || 0,
        meeting.participants || 0,
        meeting.segments || 0,
        meeting.recording ? 1 : 0,
        meeting.captions ? 1 : 0,
        meeting.invite || null,
        meeting.inviteCode || null,
        meeting.meetingNo || null,
        meeting.roomId || null,
        meeting.locked ? 1 : 0,
        meeting.progress ?? null,
        meeting.doneTracks ?? null,
        meeting.totalTracks ?? null,
        new Date().toISOString()
      )
      const memberIds = Array.isArray(meeting.memberIds) ? meeting.memberIds : []
      ;(meeting.members || []).forEach((name, memberIndex) => {
        db.prepare('INSERT OR IGNORE INTO meeting_members (meeting_id, seq, user_id, name) VALUES (?, ?, ?, ?)').run(
          meeting.id,
          memberIndex,
          memberIds[memberIndex] || `legacy-${memberIndex}`,
          String(name)
        )
      })
    })
    ;(legacy.subtitles || []).forEach((item) => {
      insertSubtitle(legacy.currentMeeting?.id || '', item)
    })
    ;(legacy.segments || []).forEach((item, index) => {
      const { id, ...rest } = item
      db.prepare('INSERT OR IGNORE INTO segments (id, meeting_id, seq, body) VALUES (?, ?, ?, ?)').run(
        id || `seg_${index}`,
        legacy.currentMeeting?.id || '',
        index,
        JSON.stringify(rest)
      )
    })
    ;(legacy.exports || []).forEach((item) => {
      db.prepare(
        'INSERT OR IGNORE INTO exports (id, meeting_id, name, type, size, at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(item.id, legacy.currentMeeting?.id || '', item.name || '', item.type || '', item.size || '', item.at || '', item.status || 'done', Date.now())
      const content = (legacy.exportFiles || {})[item.id]
      if (typeof content === 'string') {
        db.prepare('INSERT OR IGNORE INTO export_files (export_id, content) VALUES (?, ?)').run(item.id, content)
      }
    })
    if (legacy.currentMeeting) {
      setMeta('current_meeting', JSON.stringify(legacy.currentMeeting))
    }
    setMeta('legacy_imported', '1')
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    console.error('[voxnote-server] 旧数据导入失败：', err.message)
    return
  }
  fs.renameSync(LEGACY_FILE, `${LEGACY_FILE}.migrated`)
  console.log('[voxnote-server] 已把 data.json 导入 SQLite')
}

export function closeDb() {
  db.close()
}

migrateLegacyJson()
