/* 主进程 · SQLite 持久化
 * 选用 Electron 内置的 node:sqlite（Node 24 起稳定）：无需原生模块、无需按 Electron ABI 重编译。
 * 业务纯函数（种子数据、详情聚合、SRT/ASS 生成）直接复用仓库 server/ 下的既有实现，避免两份漂移。
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app } from 'electron'
import { seed } from '../../../server/seed.js'

const DB_FILE = 'voxnote.sqlite3'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT,
  color TEXT,
  muted INTEGER,
  tag TEXT
);

CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  role TEXT,
  day TEXT,
  month TEXT,
  started_at TEXT,
  duration_sec INTEGER,
  participants INTEGER,
  segments INTEGER,
  recording INTEGER,
  captions INTEGER,
  invite TEXT,
  invite_code TEXT,
  room_id TEXT,
  progress INTEGER,
  done_tracks INTEGER,
  total_tracks INTEGER
);

CREATE TABLE IF NOT EXISTS meeting_members (
  meeting_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (meeting_id, seq)
);

CREATE TABLE IF NOT EXISTS segments (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  pid TEXT NOT NULL,
  start INTEGER,
  "end" INTEGER,
  conf REAL,
  realtime TEXT,
  post TEXT,
  final TEXT,
  revision INTEGER
);

CREATE TABLE IF NOT EXISTS subtitles (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  pid TEXT NOT NULL,
  t INTEGER NOT NULL,
  text TEXT NOT NULL,
  draft INTEGER
);

CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  size TEXT,
  at TEXT,
  status TEXT
);

CREATE TABLE IF NOT EXISTS export_files (
  export_id TEXT PRIMARY KEY,
  content TEXT NOT NULL
);
`

let db = null
let dbPath = ''

function bool(value) {
  if (value === undefined || value === null) return null
  return value ? 1 : 0
}

function insertSeed(database) {
  const insertParticipant = database.prepare(
    'INSERT INTO participants (id, seq, name, role, color, muted, tag) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
  seed.participants.forEach((item, index) => {
    insertParticipant.run(item.id, index, item.name, item.role ?? null, item.c ?? null, bool(item.muted), item.tag ?? null)
  })

  const insertMeeting = database.prepare(`
    INSERT INTO meetings (
      id, seq, title, status, role, day, month, started_at, duration_sec, participants, segments,
      recording, captions, invite, invite_code, room_id, progress, done_tracks, total_tracks
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertMember = database.prepare('INSERT INTO meeting_members (meeting_id, seq, name) VALUES (?, ?, ?)')

  // seq 越大越靠前：保持与 data.json 相同的展示顺序，新建会议取 MAX+1 自然置顶
  seed.meetings.forEach((item, index) => {
    insertMeeting.run(
      item.id,
      seed.meetings.length - index,
      item.title,
      item.status,
      item.role ?? null,
      item.day ?? null,
      item.month ?? null,
      item.startedAt ?? null,
      item.durationSec ?? null,
      item.participants ?? null,
      item.segments ?? null,
      bool(item.recording),
      bool(item.captions),
      item.invite ?? null,
      item.inviteCode ?? null,
      item.roomId ?? null,
      item.progress ?? null,
      item.doneTracks ?? null,
      item.totalTracks ?? null
    )
    ;(item.members || []).forEach((name, memberIndex) => {
      insertMember.run(item.id, memberIndex, name)
    })
  })

  const insertSegment = database.prepare(`
    INSERT INTO segments (id, seq, pid, start, "end", conf, realtime, post, final, revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  seed.segments.forEach((item, index) => {
    insertSegment.run(
      item.id,
      index,
      item.pid,
      item.start ?? null,
      item.end ?? null,
      item.conf ?? null,
      item.realtime ?? null,
      item.post ?? null,
      item.final ?? '',
      item.revision ?? null
    )
  })

  const insertSubtitle = database.prepare('INSERT INTO subtitles (pid, t, text, draft) VALUES (?, ?, ?, ?)')
  seed.subtitles.forEach((item) => {
    insertSubtitle.run(item.pid, item.t, item.text, bool(item.draft))
  })

  const insertExport = database.prepare(
    'INSERT INTO exports (id, seq, name, type, size, at, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
  seed.exports.forEach((item, index) => {
    insertExport.run(item.id, seed.exports.length - index, item.name, item.type, item.size ?? null, item.at ?? null, item.status ?? null)
  })

  database
    .prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    .run('current_meeting', JSON.stringify(seed.currentMeeting))
  database.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('seeded_at', new Date().toISOString())
}

export function initDatabase() {
  if (db) return db
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  dbPath = join(dir, DB_FILE)
  db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec(SCHEMA)

  const seeded = db.prepare('SELECT value FROM meta WHERE key = ?').get('seeded_at')
  if (!seeded) {
    db.exec('BEGIN')
    try {
      insertSeed(db)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  console.log(`[voxnote] sqlite ready: ${dbPath}`)
  return db
}

export function getDatabase() {
  if (!db) throw new Error('数据库尚未初始化')
  return db
}

export function getDatabasePath() {
  return dbPath
}

export function closeDatabase() {
  if (!db) return
  db.close()
  db = null
}
