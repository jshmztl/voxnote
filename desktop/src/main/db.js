/* 主进程 · SQLite 持久化
 * 选用 Electron 内置的 node:sqlite（Node 24 起稳定）：无需原生模块、无需按 Electron ABI 重编译。
 * 首次启动是空库：会议、参会者、字幕都来自真实操作，不再写入任何示例数据。
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app } from 'electron'
import { newMeetingNo } from '../../../server/meetingNo.js'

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
  meeting_no TEXT,
  locked INTEGER,
  scheduled_ms INTEGER,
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

CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL,
  user_id TEXT,
  file_path TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER,
  duration_sec INTEGER,
  started_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recordings_meeting ON recordings (meeting_id);
`

let db = null
let dbPath = ''

/* 旧版本首次启动会灌入示例数据，这里做一次性清理，避免 mock 会议留在本地库里 */
function purgeLegacySeed(database) {
  const seeded = database.prepare('SELECT value FROM meta WHERE key = ?').get('seeded_at')
  if (!seeded) return
  database.exec('BEGIN')
  try {
    ;['meeting_members', 'segments', 'subtitles', 'exports', 'export_files', 'meetings', 'participants'].forEach(
      (table) => database.prepare(`DELETE FROM ${table}`).run()
    )
    database.prepare('DELETE FROM meta WHERE key = ?').run('seeded_at')
    database.exec('COMMIT')
  } catch (err) {
    database.exec('ROLLBACK')
    throw err
  }
}

/* 老库升级：补上会议号与锁定字段，并给已有会议补发会议号 */
function ensureMeetingColumns(database) {
  const columns = database
    .prepare('PRAGMA table_info(meetings)')
    .all()
    .map((row) => row.name)
  if (!columns.includes('meeting_no')) database.exec('ALTER TABLE meetings ADD COLUMN meeting_no TEXT')
  if (!columns.includes('locked')) database.exec('ALTER TABLE meetings ADD COLUMN locked INTEGER')
  if (!columns.includes('scheduled_ms')) database.exec('ALTER TABLE meetings ADD COLUMN scheduled_ms INTEGER')

  const taken = database
    .prepare('SELECT meeting_no FROM meetings WHERE meeting_no IS NOT NULL AND meeting_no <> ?')
    .all('')
    .map((row) => row.meeting_no)
  database
    .prepare('SELECT id FROM meetings WHERE meeting_no IS NULL OR meeting_no = ?')
    .all('')
    .forEach((row) => {
      const no = newMeetingNo(taken)
      taken.push(no)
      database.prepare('UPDATE meetings SET meeting_no = ?, room_id = COALESCE(NULLIF(room_id, ?), ?) WHERE id = ?').run(no, '', no, row.id)
    })
}

/* 当前进行中的会议游标：首次启动写入空值，时间轴/导出页据此兜底 */
function ensureDefaults(database) {
  const row = database.prepare('SELECT value FROM meta WHERE key = ?').get('current_meeting')
  if (!row) {
    database
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
      .run('current_meeting', JSON.stringify({ id: '', durationSec: 0 }))
  }
}

export function initDatabase() {
  if (db) return db
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  dbPath = join(dir, DB_FILE)
  db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec(SCHEMA)
  purgeLegacySeed(db)
  ensureMeetingColumns(db)
  ensureDefaults(db)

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
