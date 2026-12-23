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
/* 先设置等待锁的时间：主服务与后台服务同时启动做旧库迁移时，避免直接报 database is locked */
db.exec('PRAGMA busy_timeout = 5000')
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
    avatar TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    token_version INTEGER NOT NULL DEFAULT 0,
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
    scheduled_ms INTEGER NOT NULL DEFAULT 0,
    agenda_index INTEGER NOT NULL DEFAULT -1,
    agenda_started_at_ms INTEGER NOT NULL DEFAULT 0,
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
    consent_at INTEGER,
    muted INTEGER NOT NULL DEFAULT 0,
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
    expires_at INTEGER,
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
    started_at_ms INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    mime TEXT,
    file_path TEXT NOT NULL,
    chunks INTEGER NOT NULL DEFAULT 0,
    last_seq INTEGER NOT NULL DEFAULT -1,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_assets_meeting ON recording_assets(meeting_id, offset_ms);

  /* 会中事件：入会、离会、重连、切设备、静音、录音缺口都记在这里，缺口归因要用 */
  CREATE TABLE IF NOT EXISTS track_event (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id TEXT NOT NULL,
    pid TEXT NOT NULL DEFAULT '',
    t REAL NOT NULL DEFAULT 0,
    type TEXT NOT NULL,
    body TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_meeting ON track_event(meeting_id, t);

  /* 会后识别任务：服务端只编排，真正的识别在主持人客户端跑。
   * 一个任务对应一场会议，任务下面按录音资产拆成多条音轨任务 */
  CREATE TABLE IF NOT EXISTS asr_jobs (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    status TEXT NOT NULL,
    tracks_total INTEGER NOT NULL DEFAULT 0,
    tracks_done INTEGER NOT NULL DEFAULT 0,
    tracks_failed INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_meeting ON asr_jobs(meeting_id, created_at);

  CREATE TABLE IF NOT EXISTS asr_tracks (
    job_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,
    stage TEXT,
    eta_sec REAL,
    speed REAL,
    error TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (job_id, asset_id)
  );
  CREATE INDEX IF NOT EXISTS idx_tracks_status ON asr_tracks(status);

  /* 校对修订历史：每次实际变更留一份前后快照，前端可回看并恢复旧版本 */
  CREATE TABLE IF NOT EXISTS segment_revisions (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    segment_id TEXT NOT NULL,
    meeting_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    before TEXT NOT NULL,
    after TEXT NOT NULL,
    editor_id TEXT,
    editor_name TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_revisions_segment ON segment_revisions(segment_id, seq);

  /* 会议议程：创建时填写，会中按项切换并计时，结束时记录各项实际用时 */
  CREATE TABLE IF NOT EXISTS meeting_agenda (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 10,
    actual_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_agenda_meeting ON meeting_agenda(meeting_id, seq);

  /* 本地 AI 纪要：每场会议一条，source_hash 用于判断定稿修改后纪要是否过期 */
  CREATE TABLE IF NOT EXISTS meeting_minutes (
    meeting_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    summary TEXT,
    decisions_json TEXT,
    todos_json TEXT,
    keywords_json TEXT,
    model TEXT,
    source_hash TEXT,
    error TEXT,
    created_at INTEGER,
    updated_at INTEGER
  );

  /* 会议章节 / 话题切分 */
  CREATE TABLE IF NOT EXISTS meeting_chapters (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    summary TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_chapters_meeting ON meeting_chapters(meeting_id, seq);

  /* 译文缓存：源文本哈希不一致时自动重译 */
  CREATE TABLE IF NOT EXISTS segment_translations (
    segment_id TEXT NOT NULL,
    lang TEXT NOT NULL,
    text TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (segment_id, lang)
  );

  /* 跨会议全文搜索：定稿优先的当前有效文本，trigram 分词支持中文子串匹配 */
  CREATE VIRTUAL TABLE IF NOT EXISTS segment_fts USING fts5(
    segment_id UNINDEXED,
    meeting_id UNINDEXED,
    content,
    tokenize='trigram'
  );
`)

/* 旧库升级：邀请有效期 24 小时，需要 expires_at 列 */
const meetingColumns = db.prepare('PRAGMA table_info(meetings)').all().map((col) => col.name)
if (!meetingColumns.includes('expires_at')) {
  db.exec('ALTER TABLE meetings ADD COLUMN expires_at INTEGER')
}
/* 旧库升级：结束与掉线规则需要真实的开始时间戳与主持人心跳 */
if (!meetingColumns.includes('started_ms')) {
  db.exec('ALTER TABLE meetings ADD COLUMN started_ms INTEGER')
}
if (!meetingColumns.includes('host_seen_ms')) {
  db.exec('ALTER TABLE meetings ADD COLUMN host_seen_ms INTEGER')
}
if (!meetingColumns.includes('scheduled_ms')) {
  db.exec('ALTER TABLE meetings ADD COLUMN scheduled_ms INTEGER NOT NULL DEFAULT 0')
}
if (!meetingColumns.includes('agenda_index')) {
  db.exec('ALTER TABLE meetings ADD COLUMN agenda_index INTEGER NOT NULL DEFAULT -1')
}
if (!meetingColumns.includes('agenda_started_at_ms')) {
  db.exec('ALTER TABLE meetings ADD COLUMN agenda_started_at_ms INTEGER NOT NULL DEFAULT 0')
}

/* 旧库升级：录音告知时间落在成员关系上 */
const memberColumns = db.prepare('PRAGMA table_info(meeting_members)').all().map((col) => col.name)
if (!memberColumns.includes('consent_at')) {
  db.exec('ALTER TABLE meeting_members ADD COLUMN consent_at INTEGER')
}
/* 旧库升级：成员静音状态落库，重连 / 重新入会时沿用 */
if (!memberColumns.includes('muted')) {
  db.exec('ALTER TABLE meeting_members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0')
}

/* 旧库升级：录音改成边录边传后需要分片计数与最大分片号 */
const assetColumns = db.prepare('PRAGMA table_info(recording_assets)').all().map((col) => col.name)
if (!assetColumns.includes('chunks')) {
  db.exec('ALTER TABLE recording_assets ADD COLUMN chunks INTEGER NOT NULL DEFAULT 0')
}
if (!assetColumns.includes('last_seq')) {
  db.exec('ALTER TABLE recording_assets ADD COLUMN last_seq INTEGER NOT NULL DEFAULT -1')
}
/* 旧库升级：音轨记下落盘时的墙钟起点，用于和 OBS 录制画面对齐 */
if (!assetColumns.includes('started_at_ms')) {
  db.exec('ALTER TABLE recording_assets ADD COLUMN started_at_ms INTEGER NOT NULL DEFAULT 0')
}

/* 旧库升级：导出文件保留 7 天，需要过期时间 */
const exportColumns = db.prepare('PRAGMA table_info(exports)').all().map((col) => col.name)
if (!exportColumns.includes('expires_at')) {
  db.exec('ALTER TABLE exports ADD COLUMN expires_at INTEGER')
}

/* 旧库升级：保留策略按账号存，巡检到期后自动清理录音与文本 */
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((col) => col.name)
if (!userColumns.includes('retention_days')) {
  db.exec('ALTER TABLE users ADD COLUMN retention_days INTEGER NOT NULL DEFAULT 90')
}
/* 旧库升级：令牌版本号，管理员重置密码后旧登录令牌立即失效 */
if (!userColumns.includes('token_version')) {
  db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0')
}
/* 旧库升级：个人资料（头像 data URL 与简介），旧账号补空默认值 */
if (!userColumns.includes('avatar')) {
  db.exec("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''")
}
if (!userColumns.includes('bio')) {
  db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''")
}

/* 旧库升级：会后识别增加分轨进度与当前阶段，会议详情可展示识别进度 */
const asrTrackColumns = db.prepare('PRAGMA table_info(asr_tracks)').all().map((col) => col.name)
if (!asrTrackColumns.includes('progress')) {
  db.exec('ALTER TABLE asr_tracks ADD COLUMN progress INTEGER NOT NULL DEFAULT 0')
}
if (!asrTrackColumns.includes('stage')) {
  db.exec('ALTER TABLE asr_tracks ADD COLUMN stage TEXT')
}
/* 旧库升级：预计剩余时间与识别吞吐（音频秒/墙钟秒），由 worker 上报、服务端汇总 */
if (!asrTrackColumns.includes('eta_sec')) {
  db.exec('ALTER TABLE asr_tracks ADD COLUMN eta_sec REAL')
}
if (!asrTrackColumns.includes('speed')) {
  db.exec('ALTER TABLE asr_tracks ADD COLUMN speed REAL')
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
    avatar: row.avatar || '',
    bio: row.bio || '',
    salt: row.salt,
    passwordHash: row.password_hash,
    tokenVersion: Number(row.token_version) || 0,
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

/* 更新个人资料：仅更新传入的字段，返回最新用户 */
export function updateUserProfile(userId, fields = {}) {
  const sets = []
  const values = []
  if (fields.username !== undefined) {
    sets.push('username = ?')
    values.push(fields.username)
  }
  if (fields.displayName !== undefined) {
    sets.push('display_name = ?')
    values.push(fields.displayName)
  }
  if (fields.bio !== undefined) {
    sets.push('bio = ?')
    values.push(fields.bio)
  }
  if (fields.avatar !== undefined) {
    sets.push('avatar = ?')
    values.push(fields.avatar)
  }
  if (sets.length) {
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, String(userId || ''))
  }
  return findUserById(userId)
}

/* 修改密码：同时写入新盐值、新哈希与令牌版本号，使旧令牌全部失效 */
export function updateUserPassword(userId, { salt, passwordHash, tokenVersion }) {
  db.prepare('UPDATE users SET salt = ?, password_hash = ?, token_version = ? WHERE id = ?').run(
    salt,
    passwordHash,
    Number(tokenVersion) || 0,
    String(userId || '')
  )
  return findUserById(userId)
}

/* 保留策略：0 表示永久保留，其余按天算；默认 90 天 */
export function getUserRetention(userId) {
  const row = db.prepare('SELECT retention_days FROM users WHERE id = ?').get(String(userId || ''))
  return row ? Number(row.retention_days) || 0 : 90
}

export function setUserRetention(userId, days) {
  db.prepare('UPDATE users SET retention_days = ? WHERE id = ?').run(Math.max(0, Math.round(days)), String(userId))
  return getUserRetention(userId)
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
  /* 成员头像实时取自 users 表：用户更新头像后，会议列表 / 详情 / 会中都跟着变化 */
  const members = db
    .prepare(`
      SELECT mm.user_id, mm.name, u.avatar AS avatar
      FROM meeting_members mm
      LEFT JOIN users u ON u.id = mm.user_id
      WHERE mm.meeting_id = ?
      ORDER BY mm.seq
    `)
    .all(row.id)
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    ownerId: row.owner_id || '',
    memberIds: members.map((item) => item.user_id),
    members: members.map((item) => item.name),
    memberProfiles: members.map((item) => ({
      id: item.user_id || '',
      name: item.name || '',
      avatar: item.avatar || ''
    })),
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
    scheduledMs: Number(row.scheduled_ms) || 0,
    agendaIndex: Number.isFinite(Number(row.agenda_index)) ? Number(row.agenda_index) : -1,
    agendaStartedAtMs: Number(row.agenda_started_at_ms) || 0,
    expiresAt: row.expires_at || 0,
    progress: row.progress === null ? undefined : row.progress,
    doneTracks: row.done_tracks === null ? undefined : row.done_tracks,
    totalTracks: row.total_tracks === null ? undefined : row.total_tracks,
    startedMs: row.started_ms || 0,
    hostSeenMs: row.host_seen_ms || 0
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
    db.prepare('DELETE FROM track_event WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM asr_tracks WHERE job_id IN (SELECT id FROM asr_jobs WHERE meeting_id = ?)').run(target)
    db.prepare('DELETE FROM asr_jobs WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_agenda WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_minutes WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_chapters WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM segment_translations WHERE segment_id IN (SELECT id FROM segments WHERE meeting_id = ?)').run(target)
    db.prepare('DELETE FROM segment_fts WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_members WHERE meeting_id = ?').run(target)
    const result = db.prepare('DELETE FROM meetings WHERE id = ?').run(target)
    db.exec('COMMIT')
    return result.changes > 0
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

/* 保留策略到期：只清录音与文本，会议标题、时间、成员名单保留下来 */
export function purgeMeetingData(meetingId) {
  const target = String(meetingId || '')
  const paths = listAssetPaths(target)
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM subtitles WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM segments WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM segment_revisions WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM export_files WHERE export_id IN (SELECT id FROM exports WHERE meeting_id = ?)').run(target)
    db.prepare('DELETE FROM exports WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM recording_assets WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM track_event WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM asr_tracks WHERE job_id IN (SELECT id FROM asr_jobs WHERE meeting_id = ?)').run(target)
    db.prepare('DELETE FROM asr_jobs WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_agenda WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_minutes WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM meeting_chapters WHERE meeting_id = ?').run(target)
    db.prepare('DELETE FROM segment_translations WHERE segment_id IN (SELECT id FROM segments WHERE meeting_id = ?)').run(target)
    db.prepare('DELETE FROM segment_fts WHERE meeting_id = ?').run(target)
    db.prepare('UPDATE meetings SET segments_count = 0, progress = 0, done_tracks = 0, total_tracks = 0 WHERE id = ?').run(target)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return paths
}

/* 保留巡检对象：已结束但还没清理的会议，带上主持人的保留天数（0=永久） */
export function listRetentionCandidates() {
  return db
    .prepare(`
      SELECT m.id, m.owner_id AS ownerId, m.started_ms AS startedMs, m.created_at AS createdAt,
             u.retention_days AS retentionDays
      FROM meetings m
      LEFT JOIN users u ON u.id = m.owner_id
      WHERE m.status NOT IN ('live', 'scheduled', 'expired')
    `)
    .all()
    .map((row) => ({
      id: row.id,
      ownerId: row.ownerId || '',
      baseMs: Number(row.startedMs) || Date.parse(row.createdAt) || 0,
      retentionDays: row.retentionDays === null || row.retentionDays === undefined ? 90 : Number(row.retentionDays) || 0
    }))
}

export function insertMeeting(meeting) {
  const nextSeq = db.prepare('SELECT COALESCE(MIN(seq), 0) - 1 AS seq FROM meetings').get().seq
  db.exec('BEGIN')
  try {
    db.prepare(`
      INSERT INTO meetings (
        id, seq, title, status, owner_id, day, month, started_at, duration_sec, participants,
        segments_count, recording, captions, invite, invite_code, meeting_no, room_id, locked,
        scheduled_ms, progress, done_tracks, total_tracks, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      Number(meeting.scheduledMs) || 0,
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
  scheduledMs: 'scheduled_ms',
  agendaIndex: 'agenda_index',
  agendaStartedAtMs: 'agenda_started_at_ms',
  progress: 'progress',
  doneTracks: 'done_tracks',
  totalTracks: 'total_tracks',
  startedMs: 'started_ms',
  hostSeenMs: 'host_seen_ms'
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

/* 录音告知：成员在会前确认后才落库，时间戳用于事后追溯 */
export function setMemberConsent(meetingId, userId, consentAt = Date.now()) {
  const result = db
    .prepare('UPDATE meeting_members SET consent_at = ? WHERE meeting_id = ? AND user_id = ?')
    .run(consentAt, String(meetingId), String(userId))
  return result.changes > 0
}

export function getMemberConsent(meetingId, userId) {
  const row = db
    .prepare('SELECT consent_at FROM meeting_members WHERE meeting_id = ? AND user_id = ?')
    .get(String(meetingId), String(userId))
  return row ? row.consent_at || 0 : 0
}

/* 成员静音状态：主持人静音 / 全员静音后落库，成员自行解除静音时更新 */
export function setMemberMuted(meetingId, userId, muted) {
  const result = db
    .prepare('UPDATE meeting_members SET muted = ? WHERE meeting_id = ? AND user_id = ?')
    .run(muted ? 1 : 0, String(meetingId), String(userId))
  return result.changes > 0
}

export function setAllMembersMuted(meetingId, muted, exceptUserId = '') {
  const result = db
    .prepare('UPDATE meeting_members SET muted = ? WHERE meeting_id = ? AND user_id != ?')
    .run(muted ? 1 : 0, String(meetingId), String(exceptUserId || ''))
  return result.changes
}

export function getMemberMuted(meetingId, userId) {
  const row = db
    .prepare('SELECT muted FROM meeting_members WHERE meeting_id = ? AND user_id = ?')
    .get(String(meetingId), String(userId))
  return row ? Boolean(row.muted) : false
}

/* 结束与掉线规则的巡检对象：所有进行中的会议 */
export function listLiveMeetings() {
  return db
    .prepare("SELECT * FROM meetings WHERE status = 'live' ORDER BY seq")
    .all()
    .map(hydrateMeeting)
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
    .prepare('SELECT seq, pid, t, text, draft FROM subtitles WHERE meeting_id = ? ORDER BY seq LIMIT -1 OFFSET ?')
    .all(meetingId, after)
  return {
    items: rows.map((row) => ({
      seq: Number(row.seq),
      pid: row.pid,
      t: row.t,
      text: row.text,
      draft: Boolean(row.draft)
    })),
    cursor: countSubtitles(meetingId)
  }
}

export function insertSubtitle(meetingId, item) {
  const result = db
    .prepare('INSERT INTO subtitles (meeting_id, pid, t, text, draft) VALUES (?, ?, ?, ?, ?)')
    .run(
      meetingId,
      String(item.pid || ''),
      item.t ?? null,
      String(item.text || ''),
      item.draft ? 1 : 0
    )
  return { seq: Number(result.lastInsertRowid) }
}

export function insertAsset(meetingId, item) {
  const row = {
    id: item.id,
    pid: String(item.pid || ''),
    part: Number(item.part) || 1,
    offsetMs: Math.max(0, Math.round(Number(item.offsetMs) || 0)),
    startedAtMs: Math.max(0, Math.round(Number(item.startedAtMs) || 0)),
    durationMs: Math.max(0, Math.round(Number(item.durationMs) || 0)),
    sizeBytes: Math.max(0, Math.round(Number(item.sizeBytes) || 0)),
    mime: String(item.mime || 'audio/webm'),
    filePath: String(item.filePath || ''),
    chunks: Math.max(0, Math.round(Number(item.chunks) || 0)),
    lastSeq: Number.isFinite(Number(item.lastSeq)) ? Math.round(Number(item.lastSeq)) : -1,
    createdAt: Date.now()
  }
  db.prepare(
    `INSERT INTO recording_assets (id, meeting_id, pid, part, offset_ms, started_at_ms, duration_ms, size_bytes, mime, file_path, chunks, last_seq, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    meetingId,
    row.pid,
    row.part,
    row.offsetMs,
    row.startedAtMs,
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

/* 静音分片不上传音频，只推进分片号与时长，保证时间轴连续（首片仍然落盘，保住 webm 头） */
export function advanceAssetChunk(id, { durationMs, seq }) {
  db.prepare(
    `UPDATE recording_assets
     SET last_seq = ?, duration_ms = MAX(duration_ms, ?)
     WHERE id = ?`
  ).run(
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
        `SELECT id, meeting_id AS meetingId, pid, part, offset_ms AS offsetMs, started_at_ms AS startedAtMs,
                duration_ms AS durationMs,
                size_bytes AS sizeBytes, mime, file_path AS filePath, chunks, last_seq AS lastSeq
         FROM recording_assets WHERE meeting_id = ? AND pid = ? AND part = ? LIMIT 1`
      )
      .get(String(meetingId), String(pid), Number(part) || 1) || null
  )
}

export function listAssets(meetingId) {
  return db
    .prepare(
      `SELECT id, pid, part, offset_ms AS offsetMs, started_at_ms AS startedAtMs,
              duration_ms AS durationMs, size_bytes AS sizeBytes,
              mime, chunks, created_at AS createdAt
       FROM recording_assets WHERE meeting_id = ? ORDER BY offset_ms, part, created_at`
    )
    .all(meetingId)
}

export function findAsset(id) {
  return (
    db
      .prepare(
        `SELECT id, meeting_id AS meetingId, pid, part, offset_ms AS offsetMs, started_at_ms AS startedAtMs,
                duration_ms AS durationMs, size_bytes AS sizeBytes, mime, file_path AS filePath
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

export function countAssets(meetingId) {
  return db.prepare('SELECT COUNT(*) AS n FROM recording_assets WHERE meeting_id = ?').get(meetingId).n
}

/* ---------- 会中事件 ---------- */

export function insertTrackEvent(meetingId, event) {
  db.prepare(
    'INSERT INTO track_event (meeting_id, pid, t, type, body, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    String(meetingId),
    String(event.pid || ''),
    Math.max(0, Number(event.t) || 0),
    String(event.type || 'event'),
    event.body ? JSON.stringify(event.body) : null,
    Date.now()
  )
}

export function listTrackEvents(meetingId) {
  return db
    .prepare('SELECT seq, pid, t, type, body FROM track_event WHERE meeting_id = ? ORDER BY t, seq')
    .all(meetingId)
    .map((row) => {
      let body = {}
      if (row.body) {
        try {
          body = JSON.parse(row.body)
        } catch (e) {
          body = {}
        }
      }
      return { id: `e${row.seq}`, pid: row.pid, t: row.t, type: row.type, body }
    })
}

/* ---------- 会后识别任务 ---------- */

function rowToJob(row) {
  if (!row) return null
  return {
    id: row.id,
    meetingId: row.meeting_id,
    status: row.status,
    tracksTotal: row.tracks_total,
    tracksDone: row.tracks_done,
    tracksFailed: row.tracks_failed,
    error: row.error || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tracks: db
      .prepare(
        'SELECT asset_id AS assetId, status, attempts, progress, stage, eta_sec AS etaSec, speed, error, updated_at AS updatedAt FROM asr_tracks WHERE job_id = ? ORDER BY rowid'
      )
      .all(row.id)
  }
}

export function getAsrJob(id) {
  return rowToJob(db.prepare('SELECT * FROM asr_jobs WHERE id = ?').get(String(id || '')))
}

/* 最近一次任务：详情页据此判断哪些音轨已经识别完 */
export function getLatestAsrJob(meetingId) {
  return rowToJob(
    db.prepare('SELECT * FROM asr_jobs WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1').get(String(meetingId))
  )
}

/* 建任务：把当前会议的录音资产全部派成待认领的音轨任务；
 * 上一轮还没跑完的任务作废，避免两次重跑的结果互相覆盖 */
export function createAsrJob(meetingId) {
  const assets = db
    .prepare('SELECT id FROM recording_assets WHERE meeting_id = ? ORDER BY offset_ms, part')
    .all(meetingId)
  const now = Date.now()
  const jobId = `job_${now}_${db.prepare('SELECT COUNT(*) AS n FROM asr_jobs').get().n + 1}`
  db.exec('BEGIN')
  try {
    db.prepare(
      `UPDATE asr_tracks SET status = 'canceled', updated_at = ?
       WHERE status IN ('pending', 'running')
         AND job_id IN (SELECT id FROM asr_jobs WHERE meeting_id = ? AND status IN ('queued', 'running'))`
    ).run(now, meetingId)
    db.prepare("UPDATE asr_jobs SET status = 'canceled', updated_at = ? WHERE meeting_id = ? AND status IN ('queued', 'running')").run(
      now,
      meetingId
    )
    db.prepare(
      `INSERT INTO asr_jobs (id, meeting_id, status, tracks_total, tracks_done, tracks_failed, created_at, updated_at)
       VALUES (?, ?, 'queued', ?, 0, 0, ?, ?)`
    ).run(jobId, meetingId, assets.length, now, now)
    const insertTrack = db.prepare(
      "INSERT INTO asr_tracks (job_id, asset_id, status, attempts, progress, stage, updated_at) VALUES (?, ?, 'pending', 0, 0, 'queued', ?)"
    )
    assets.forEach((asset) => insertTrack.run(jobId, asset.id, now))
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return getAsrJob(jobId)
}

/* 领任务：只从当前账号主持的会议里取一条待处理音轨，认领即置 running */
export function claimAsrTrack(userId) {
  const now = Date.now()
  /* worker 崩溃或断网时音轨会停在 running，超过 10 分钟重新放回待处理 */
  db.prepare(
    "UPDATE asr_tracks SET status = 'pending', progress = 0, stage = 'queued', eta_sec = NULL, speed = NULL, updated_at = ? WHERE status = 'running' AND updated_at < ?"
  ).run(now, now - 10 * 60 * 1000)
  const row = db
    .prepare(`
      SELECT t.job_id AS jobId, t.asset_id AS assetId, j.meeting_id AS meetingId
      FROM asr_tracks t
      JOIN asr_jobs j ON j.id = t.job_id
      JOIN meetings m ON m.id = j.meeting_id
      WHERE t.status = 'pending' AND j.status IN ('queued', 'running')
        AND (m.owner_id IS NULL OR m.owner_id = ?)
      ORDER BY j.created_at, t.rowid
      LIMIT 1
    `)
    .get(String(userId || ''))
  if (!row) return null

  db.exec('BEGIN')
  try {
    db.prepare(
      "UPDATE asr_tracks SET status = 'running', attempts = attempts + 1, progress = 0, stage = 'starting', eta_sec = NULL, speed = NULL, updated_at = ? WHERE job_id = ? AND asset_id = ?"
    ).run(now, row.jobId, row.assetId)
    db.prepare("UPDATE asr_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(now, row.jobId)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return row
}

/* 分轨进度回执：worker 在下载 / 解码 / 识别 / 写回各阶段上报 0-99，完成由 finishAsrTrack 置 100；
 * etaSec 为当前音轨预计剩余秒数，speed 为识别吞吐（音频秒 / 实际耗时秒），没有传时清空 */
export function updateAsrProgress(jobId, assetId, { progress, stage, etaSec, speed } = {}) {
  const job = getAsrJob(jobId)
  if (!job) return null
  const track = job.tracks.find((item) => item.assetId === assetId)
  if (!track || track.status !== 'running') return null

  const allowedStages = ['starting', 'downloading', 'decoding', 'loading', 'recognizing', 'saving']
  const nextStage = allowedStages.includes(stage) ? stage : 'recognizing'
  const raw = Number(progress)
  const nextProgress = Number.isFinite(raw) ? Math.max(0, Math.min(99, Math.round(raw))) : Number(track.progress) || 0
  const rawEta = etaSec === null || etaSec === undefined || etaSec === '' ? NaN : Number(etaSec)
  const nextEta = Number.isFinite(rawEta) ? Math.max(0, Math.min(604800, rawEta)) : null
  const rawSpeed = speed === null || speed === undefined || speed === '' ? NaN : Number(speed)
  const nextSpeed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? Math.max(0.001, Math.min(1000, rawSpeed)) : null
  db.prepare(
    'UPDATE asr_tracks SET progress = ?, stage = ?, eta_sec = ?, speed = ?, updated_at = ? WHERE job_id = ? AND asset_id = ?'
  ).run(nextProgress, nextStage, nextEta, nextSpeed, Date.now(), String(jobId), String(assetId))
  return getAsrJob(jobId)
}

/* 音轨回执：done 或 failed；全部音轨都有结果时把任务收尾 */
export function finishAsrTrack(jobId, assetId, { error } = {}) {
  const job = getAsrJob(jobId)
  if (!job) return null
  const track = job.tracks.find((item) => item.assetId === assetId)
  if (!track) return null

  const failed = Boolean(error)
  const now = Date.now()
  db.exec('BEGIN')
  try {
    db.prepare(
      'UPDATE asr_tracks SET status = ?, progress = 100, stage = ?, eta_sec = NULL, speed = NULL, error = ?, updated_at = ? WHERE job_id = ? AND asset_id = ?'
    ).run(
      failed ? 'failed' : 'done',
      failed ? 'failed' : 'done',
      failed ? String(error || '识别失败').slice(0, 200) : null,
      now,
      String(jobId),
      String(assetId)
    )
    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN status IN ('pending', 'running') THEN 1 ELSE 0 END) AS open
         FROM asr_tracks WHERE job_id = ?`
      )
      .get(String(jobId))
    const done = Number(counts.done) || 0
    const failures = Number(counts.failed) || 0
    const open = Number(counts.open) || 0
    let status = 'running'
    if (open === 0) status = failures === 0 ? 'done' : done > 0 ? 'partial' : 'failed'
    db.prepare(
      'UPDATE asr_jobs SET status = ?, tracks_done = ?, tracks_failed = ?, updated_at = ? WHERE id = ?'
    ).run(status, done, failures, now, String(jobId))
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return getAsrJob(jobId)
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
      indexSegment(item.id, meetingId, item.body)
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
  ids.forEach((id) => {
    db.prepare('DELETE FROM segments WHERE id = ?').run(id)
    db.prepare('DELETE FROM segment_fts WHERE segment_id = ?').run(id)
    db.prepare('DELETE FROM segment_translations WHERE segment_id = ?').run(id)
  })
  db.prepare('UPDATE meetings SET segments_count = (SELECT COUNT(*) FROM segments WHERE meeting_id = ?) WHERE id = ?').run(
    meetingId,
    meetingId
  )
  return ids.length
}

/* 片段更新：定稿、时间微调、解锁、纠正说话人
 * 每次实际变更都追加一条修订记录（前后快照），供校对页回看与恢复
 * 返回 { segment } 或 { error, segment }，由调用方翻译成 HTTP 状态码 */
export function updateSegment(id, patch, editor = null) {
  const row = db.prepare('SELECT id, meeting_id, body FROM segments WHERE id = ?').get(String(id || ''))
  if (!row) return { error: 'not_found' }
  const current = JSON.parse(row.body)
  const currentRevision = Number(current.revision) || 0
  const next = { ...patch }

  /* 乐观并发：客户端基于旧版本提交时直接判冲突，避免两处编辑互相覆盖 */
  if (Number.isFinite(next.revision) && next.revision !== currentRevision) {
    return { error: 'conflict', segment: { ...current, id: row.id } }
  }

  /* 定稿即锁定：锁定后正文、时间和说话人都不能再改，
   * 但允许在同一次请求里带 locked=false 完成「解锁并改写」 */
  const keys = ['final', 'start', 'end', 'locked', 'pid']
  const changed = keys.filter((key) => next[key] !== undefined && next[key] !== current[key])
  if (!changed.length) {
    return { segment: { ...current, id: row.id, meetingId: row.meeting_id } }
  }
  const unlock = next.locked === false
  const editing = changed.some((key) => key !== 'locked')
  if (current.locked && editing && !unlock) {
    return { error: 'locked', segment: { ...current, id: row.id } }
  }

  delete next.revision
  const body = { ...current, ...next, revision: currentRevision + 1 }
  db.prepare('UPDATE segments SET body = ? WHERE id = ?').run(JSON.stringify(body), row.id)
  indexSegment(row.id, row.meeting_id, body)

  const before = {}
  const after = {}
  changed.forEach((key) => {
    before[key] = current[key] === undefined ? null : current[key]
    after[key] = body[key] === undefined ? null : body[key]
  })
  db.prepare(
    `INSERT INTO segment_revisions
     (segment_id, meeting_id, revision, before, after, editor_id, editor_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.meeting_id,
    body.revision,
    JSON.stringify(before),
    JSON.stringify(after),
    editor && editor.id ? String(editor.id) : '',
    editor && editor.name ? String(editor.name).slice(0, 64) : '',
    Date.now()
  )

  return { segment: { ...body, id: row.id, meetingId: row.meeting_id } }
}

/* 按 ID 查片段：批量更新与修订查询要先用它确认归属会议 */
export function findSegment(id) {
  const row = db.prepare('SELECT id, meeting_id, body FROM segments WHERE id = ?').get(String(id || ''))
  if (!row) return null
  return { ...JSON.parse(row.body), id: row.id, meetingId: row.meeting_id }
}

/* 最近 N 次修订，新的在前 */
export function listSegmentRevisions(segmentId, limit = 20) {
  const max = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(100, Number(limit))) : 20
  return db
    .prepare(
      'SELECT seq, revision, before, after, editor_id, editor_name, created_at FROM segment_revisions WHERE segment_id = ? ORDER BY seq DESC LIMIT ?'
    )
    .all(String(segmentId || ''), max)
    .map((row) => {
      let before = {}
      let after = {}
      try {
        before = JSON.parse(row.before)
      } catch (e) {
        before = {}
      }
      try {
        after = JSON.parse(row.after)
      } catch (e) {
        after = {}
      }
      return {
        seq: row.seq,
        revision: row.revision,
        before,
        after,
        editorId: row.editor_id || '',
        editorName: row.editor_name || '',
        createdAt: row.created_at
      }
    })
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
  const now = Date.now()
  return db
    .prepare(
      'SELECT id, name, type, size, at, status, expires_at FROM exports WHERE meeting_id = ? ORDER BY created_at DESC'
    )
    .all(meetingId)
    .map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      size: row.size,
      at: row.at,
      status: row.status,
      expiresAt: row.expires_at || null,
      /* 历史导出只保留 7 天，过期后由服务端拒绝下载 */
      expired: Boolean(row.expires_at && now > row.expires_at)
    }))
}

export function findExport(id) {
  return db
    .prepare('SELECT id, meeting_id, name, type, size, at, status, expires_at FROM exports WHERE id = ?')
    .get(String(id || ''))
}

export function insertExport(meetingId, entry, content) {
  db.exec('BEGIN')
  try {
    db.prepare(
      'INSERT INTO exports (id, meeting_id, name, type, size, at, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      entry.id,
      meetingId,
      entry.name,
      entry.type,
      entry.size || '',
      entry.at || '',
      entry.status || 'done',
      Number.isFinite(entry.expiresAt) ? entry.expiresAt : null,
      Date.now()
    )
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

/* ---------- 全文搜索（FTS5，trigram 分词） ---------- */

/* 当前有效文本：定稿 > 会后校正 > 实时识别 */
export function effectiveSegmentText(body) {
  if (!body) return ''
  return String(body.final || body.post || body.realtime || '').trim()
}

/* 写入 / 更新一条片段的搜索索引；片段被删时调用方要显式清理 */
function indexSegment(id, meetingId, body) {
  db.prepare('DELETE FROM segment_fts WHERE segment_id = ?').run(String(id))
  const content = effectiveSegmentText(body)
  if (!content) return
  db.prepare('INSERT INTO segment_fts (segment_id, meeting_id, content) VALUES (?, ?, ?)').run(
    String(id),
    String(meetingId),
    content
  )
}

/* 启动时幂等重建索引，兼容老库与历史片段 */
export function rebuildSegmentFts() {
  db.exec('DELETE FROM segment_fts')
  const rows = db.prepare('SELECT id, meeting_id, body FROM segments').all()
  rows.forEach((row) => {
    let body = null
    try {
      body = JSON.parse(row.body)
    } catch (e) {
      body = null
    }
    const content = effectiveSegmentText(body)
    if (content) {
      db.prepare('INSERT INTO segment_fts (segment_id, meeting_id, content) VALUES (?, ?, ?)').run(
        row.id,
        row.meeting_id,
        content
      )
    }
  })
  return rows.length
}

/* 跨会议搜索：只搜当前账号可见且未过期的会议
 * trigram 分词对 ≥3 字的查询走 MATCH；1–2 字用 instr 兜底，保证中文短词也能命中 */
export function searchSegmentsForUser(userId, query, { limit = 20, offset = 0 } = {}) {
  const q = String(query || '').trim().slice(0, 100)
  if (!q) return { total: 0, items: [] }
  const cap = Math.min(50, Math.max(1, Math.floor(Number(limit) || 20)))
  const off = Math.max(0, Math.floor(Number(offset) || 0))
  const visible = `(m.owner_id IS NULL OR m.owner_id = ? OR EXISTS (SELECT 1 FROM meeting_members mm WHERE mm.meeting_id = m.id AND mm.user_id = ?))`
  /* 与索引同一口径的有效文本：定稿 > 会后校正 > 实时识别；短词按它匹配，避免命中 JSON 字段名 */
  const effective = `COALESCE(NULLIF(json_extract(s.body, '$.final'), ''), NULLIF(json_extract(s.body, '$.post'), ''), json_extract(s.body, '$.realtime'), '')`
  const runQuery = (useFts) => {
    const from = useFts
      ? 'segment_fts JOIN meetings m ON m.id = segment_fts.meeting_id JOIN segments s ON s.id = segment_fts.segment_id'
      : 'segments s JOIN meetings m ON m.id = s.meeting_id'
    const where = useFts
      ? `segment_fts MATCH ? AND m.status != 'expired' AND ${visible}`
      : `instr(lower(${effective}), lower(?)) > 0 AND m.status != 'expired' AND ${visible}`
    const params = [useFts ? `"${q.replace(/"/g, '""')}"` : q, userId, userId]
    const total = db.prepare(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where}`).get(...params).n
    const rows = db
      .prepare(
        `SELECT s.id AS segmentId, s.meeting_id AS meetingId, s.body AS body,
                m.title AS meetingTitle, m.status AS meetingStatus
         FROM ${from}
         WHERE ${where}
         ORDER BY m.seq ASC, s.seq ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, cap, off)
    return { total, rows }
  }
  let result
  if ([...q].length >= 3) {
    try {
      result = runQuery(true)
    } catch (e) {
      /* 纯符号等特殊查询可能不符合 FTS 语法，退回逐条匹配 */
      result = runQuery(false)
    }
  } else {
    result = runQuery(false)
  }
  const { total, rows } = result
  const items = rows
    .map((row) => {
      let body = {}
      try {
        body = JSON.parse(row.body)
      } catch (e) {
        body = {}
      }
      const text = effectiveSegmentText(body)
      if (!text) return null
      return {
        segmentId: row.segmentId,
        meetingId: row.meetingId,
        meetingTitle: row.meetingTitle || '会议',
        meetingStatus: row.meetingStatus || '',
        pid: body.pid || '',
        startMs: Math.round((Number(body.start) || 0) * 1000),
        text
      }
    })
    .filter(Boolean)
  return { total, items }
}

/* ---------- 议程 ---------- */

export function listAgenda(meetingId) {
  return db
    .prepare('SELECT id, seq, title, duration_min, actual_ms FROM meeting_agenda WHERE meeting_id = ? ORDER BY seq')
    .all(String(meetingId))
    .map((row) => ({
      id: row.id,
      seq: row.seq,
      title: row.title,
      durationMin: row.duration_min,
      actualMs: row.actual_ms || 0
    }))
}

export function replaceAgenda(meetingId, items) {
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM meeting_agenda WHERE meeting_id = ?').run(String(meetingId))
    const insert = db.prepare(
      'INSERT INTO meeting_agenda (id, meeting_id, seq, title, duration_min, actual_ms) VALUES (?, ?, ?, ?, ?, 0)'
    )
    items.forEach((item, index) => {
      insert.run(
        `ag_${Date.now()}_${index}_${Math.floor(Math.random() * 900 + 100)}`,
        String(meetingId),
        index,
        item.title,
        item.durationMin
      )
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return listAgenda(meetingId)
}

/* 切换议题时把上一项的实际用时累加进去 */
export function addAgendaActual(meetingId, seq, deltaMs) {
  if (!Number.isFinite(Number(seq)) || Number(seq) < 0 || !Number.isFinite(Number(deltaMs)) || deltaMs <= 0) return
  db.prepare('UPDATE meeting_agenda SET actual_ms = actual_ms + ? WHERE meeting_id = ? AND seq = ?').run(
    Math.round(Number(deltaMs)),
    String(meetingId),
    Number(seq)
  )
}

/* ---------- 本地 AI 纪要 / 章节 ---------- */

export function getMinutes(meetingId) {
  const row = db.prepare('SELECT * FROM meeting_minutes WHERE meeting_id = ?').get(String(meetingId))
  if (!row) return null
  const parse = (value, fallback) => {
    if (!value) return fallback
    try {
      return JSON.parse(value)
    } catch (e) {
      return fallback
    }
  }
  return {
    meetingId: row.meeting_id,
    status: row.status,
    summary: row.summary || '',
    decisions: parse(row.decisions_json, []),
    todos: parse(row.todos_json, []),
    keywords: parse(row.keywords_json, []),
    model: row.model || '',
    sourceHash: row.source_hash || '',
    error: row.error || '',
    createdAt: row.created_at || 0,
    updatedAt: row.updated_at || 0
  }
}

export function saveMinutes(meetingId, patch) {
  const current = getMinutes(meetingId) || {
    meetingId,
    status: 'pending',
    summary: '',
    decisions: [],
    todos: [],
    keywords: [],
    model: '',
    sourceHash: '',
    error: '',
    createdAt: 0,
    updatedAt: 0
  }
  const next = { ...current, ...patch }
  const now = Date.now()
  db.prepare(
    `INSERT INTO meeting_minutes
     (meeting_id, status, summary, decisions_json, todos_json, keywords_json, model, source_hash, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(meeting_id) DO UPDATE SET
       status = excluded.status, summary = excluded.summary,
       decisions_json = excluded.decisions_json, todos_json = excluded.todos_json,
       keywords_json = excluded.keywords_json, model = excluded.model,
       source_hash = excluded.source_hash, error = excluded.error, updated_at = excluded.updated_at`
  ).run(
    String(meetingId),
    next.status || 'pending',
    next.summary || '',
    JSON.stringify(next.decisions || []),
    JSON.stringify(next.todos || []),
    JSON.stringify(next.keywords || []),
    next.model || '',
    next.sourceHash || '',
    next.error || '',
    current.createdAt || now,
    now
  )
  return getMinutes(meetingId)
}

export function listChapters(meetingId) {
  return db
    .prepare('SELECT id, seq, title, start_ms, end_ms, summary FROM meeting_chapters WHERE meeting_id = ? ORDER BY seq')
    .all(String(meetingId))
    .map((row) => ({
      id: row.id,
      seq: row.seq,
      title: row.title,
      startMs: row.start_ms,
      endMs: row.end_ms,
      summary: row.summary || ''
    }))
}

export function replaceChapters(meetingId, chapters) {
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM meeting_chapters WHERE meeting_id = ?').run(String(meetingId))
    const insert = db.prepare(
      'INSERT INTO meeting_chapters (id, meeting_id, seq, title, start_ms, end_ms, summary) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    chapters.forEach((item, index) => {
      insert.run(
        `ch_${Date.now()}_${index}_${Math.floor(Math.random() * 900 + 100)}`,
        String(meetingId),
        index,
        item.title,
        Math.max(0, Math.round(item.startMs)),
        Math.max(0, Math.round(item.endMs)),
        item.summary || ''
      )
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return listChapters(meetingId)
}

/* ---------- 译文缓存 ---------- */

export function getTranslations(segmentIds, lang) {
  const map = new Map()
  if (!segmentIds || !segmentIds.length) return map
  const stmt = db.prepare('SELECT text, source_hash FROM segment_translations WHERE segment_id = ? AND lang = ?')
  segmentIds.forEach((id) => {
    const row = stmt.get(String(id), String(lang))
    if (row) map.set(String(id), { text: row.text, sourceHash: row.source_hash })
  })
  return map
}

export function saveTranslation(segmentId, lang, text, sourceHash) {
  db.prepare(
    `INSERT INTO segment_translations (segment_id, lang, text, source_hash, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(segment_id, lang) DO UPDATE SET
       text = excluded.text, source_hash = excluded.source_hash, created_at = excluded.created_at`
  ).run(String(segmentId), String(lang), String(text), String(sourceHash), Date.now())
}

/* 启动时重建搜索索引，保证老库升级后立即可搜 */
rebuildSegmentFts()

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
