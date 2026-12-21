/* 声笺 · 管理后台服务（独立进程）
 * - 默认只监听 127.0.0.1:8788，不暴露公网；通过 SSH 本地端口转发访问（链路全程由 SSH 加密）
 * - 管理「注册用户」「会议状态」与服务端 AI 模型配置，不提供字幕 / 录音 / 纪要等内容查看与下载
 * - 管理员密码 scrypt 加盐哈希；会话令牌仅存 SHA-256 摘要；Cookie 为 HttpOnly + SameSite=Strict
 * - 所有写操作要求 X-CSRF-Token；校验 Host / Origin 防 DNS Rebinding 与跨站请求
 * - 单账号失败锁定 + 单 IP 全局失败限速 + 审计日志
 * - 重置用户密码会递增其令牌版本，让该用户已登录的设备全部下线
 * - 若以后放在 HTTPS 反向代理后：设置 ADMIN_PUBLIC_ORIGIN 或 ADMIN_ALLOWED_HOSTS /
 *   ADMIN_ALLOWED_ORIGINS、ADMIN_COOKIE_SECURE=1、ADMIN_TRUST_PROXY=1；默认保持回环 + 隧道
 * 初始化管理员：ADMIN_INIT_USER=admin ADMIN_INIT_PASSWORD='...' node admin.js --init
 */
import http from 'node:http'
import { createHash, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { rm, unlink } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import {
  DB_FILE,
  deleteMeeting,
  getCurrentMeeting,
  getMeeting,
  listAssetPaths,
  purgeMeetingData,
  setCurrentMeeting,
  updateMeeting
} from './db.js'
import {
  AI_CONFIG_KEY,
  chatCompletionsUrl,
  externalApiReady,
  maskApiKey,
  normalizeAiSettings,
  normalizeBaseUrl,
  validateAiBaseUrl
} from './ai-config.js'

const DIR = dirname(fileURLToPath(import.meta.url))
const ADMIN_DIR = join(DIR, 'admin')
const UPLOAD_DIR = resolve(process.env.VOXNOTE_UPLOAD_DIR || join(process.cwd(), 'uploads'))

/* 仅回环地址：即使误配 ADMIN_HOST 也不对外监听 */
const REQ_HOST = String(process.env.ADMIN_HOST || '127.0.0.1')
const HOST = ['127.0.0.1', '::1', 'localhost'].includes(REQ_HOST) ? REQ_HOST : '127.0.0.1'
const PORT = Number(process.env.ADMIN_PORT) || 8788

const COOKIE_NAME = 'vx_admin'
const SESSION_TTL_MS = 8 * 3600 * 1000
const SESSION_IDLE_MS = 2 * 3600 * 1000
const MAX_BODY_BYTES = 32 * 1024

const LOGIN_WINDOW_MS = 10 * 60 * 1000
const LOGIN_MAX_FAILS = 5
const LOGIN_LOCK_MS = 15 * 60 * 1000
/* 单 IP 全局失败上限：防止用不同用户名绕过单账号锁定（SSH 隧道下所有请求同源 IP） */
const GLOBAL_LOGIN_MAX_FAILS = 20
const GLOBAL_LOGIN_LOCK_MS = 15 * 60 * 1000

function envFlag(name) {
  return /^(1|true|yes|on)$/i.test(String(process.env[name] || '').trim())
}
function envList(name) {
  return String(process.env[name] || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
}

const COOKIE_SECURE = envFlag('ADMIN_COOKIE_SECURE')
const TRUST_PROXY = envFlag('ADMIN_TRUST_PROXY')
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...envList('ADMIN_ALLOWED_HOSTS')])
if (PORT === 80) { ALLOWED_HOSTS.add('127.0.0.1'); ALLOWED_HOSTS.add('localhost') }
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
  ...envList('ADMIN_ALLOWED_ORIGINS'),
  ...envList('ADMIN_PUBLIC_ORIGIN')
])

/* ---------- 数据库（与业务服务同库，独立连接；WAL 支持并发） ---------- */

const db = new DatabaseSync(DB_FILE)
db.exec('PRAGMA busy_timeout = 5000')
db.exec('PRAGMA foreign_keys = ON')
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_name ON admin_users(lower(username));

  CREATE TABLE IF NOT EXISTS admin_sessions (
    id TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL,
    csrf TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    ip TEXT
  );

  CREATE TABLE IF NOT EXISTS admin_audit (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    ip TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_admin_audit_at ON admin_audit(at);

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`)

/* ---------- 小工具 ---------- */

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex')
}

function hashPassword(password, salt) {
  return scryptSync(String(password), String(salt), 64).toString('hex')
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8')
  const right = Buffer.from(String(b || ''), 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function newSalt() {
  return randomBytes(16).toString('hex')
}

function genPassword(length = 12) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < length; i += 1) out += alphabet[randomInt(alphabet.length)]
  return out
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const raw = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    if (/^[0-9a-fA-F:.]{2,45}$/.test(raw)) return raw
  }
  return String((req.socket && req.socket.remoteAddress) || '')
}

/* 管理员密码强度：12-128 位且同时包含字母与数字 */
function adminPasswordProblem(password) {
  const value = String(password || '')
  if (value.length < 12 || value.length > 128) return '密码长度需为 12-128 位'
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return '密码需同时包含字母和数字'
  return ''
}

function parseCookies(header) {
  const out = {}
  String(header || '').split(';').forEach((pair) => {
    const index = pair.indexOf('=')
    if (index <= 0) return
    const key = pair.slice(0, index).trim()
    let value = pair.slice(index + 1).trim()
    try { value = decodeURIComponent(value) } catch (e) { /* 保留原值 */ }
    out[key] = value
  })
  return out
}

function readBody(req) {
  return new Promise((resolvePromise) => {
    const chunks = []
    let size = 0
    let failed = false
    req.on('data', (chunk) => {
      if (failed) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        failed = true
        resolvePromise({ error: '请求体过大' })
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (failed) return
      if (!chunks.length) return resolvePromise({ body: {} })
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return resolvePromise({ error: '请求体必须是 JSON 对象' })
        }
        resolvePromise({ body: parsed })
      } catch (e) {
        resolvePromise({ error: '请求体不是合法的 JSON' })
      }
    })
    req.on('error', () => resolvePromise({ error: '读取请求失败' }))
  })
}

/* ---------- 安全响应头 ---------- */

function setSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none')
  if (COOKIE_SECURE) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
}

function sendJson(res, status, data, extraHeaders = {}) {
  const text = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    ...extraHeaders
  })
  res.end(text)
}

/* ---------- 审计 ---------- */

function audit(actor, action, target, detail, ip) {
  try {
    db.prepare('INSERT INTO admin_audit (at, actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?)').run(
      Date.now(),
      String(actor || ''),
      String(action || ''),
      target === undefined || target === null ? null : String(target),
      detail === undefined || detail === null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail)),
      String(ip || '')
    )
    /* 只保留最近 3000 条 */
    const total = db.prepare('SELECT count(*) AS c FROM admin_audit').get().c
    if (total > 3200) {
      db.prepare('DELETE FROM admin_audit WHERE seq <= (SELECT seq FROM admin_audit ORDER BY seq DESC LIMIT 1 OFFSET 3000)').run()
    }
  } catch (err) {
    console.error('[voxnote-admin] audit failed:', err.message)
  }
}

/* ---------- 管理员与会话 ---------- */

function findAdminByName(username) {
  return db.prepare('SELECT * FROM admin_users WHERE lower(username) = lower(?)').get(String(username || '').trim()) || null
}

function createAdmin(username, password) {
  const now = new Date().toISOString()
  const salt = newSalt()
  const row = {
    id: randomUUID(),
    username: String(username).trim(),
    salt,
    passwordHash: hashPassword(password, salt),
    createdAt: now,
    updatedAt: now
  }
  db.prepare('INSERT INTO admin_users (id, username, salt, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.id, row.username, row.salt, row.passwordHash, row.createdAt, row.updatedAt)
  return row
}

function verifyAdmin(username, password) {
  const admin = findAdminByName(username)
  if (!admin) {
    /* 占位哈希，避免通过响应时间判断账号是否存在 */
    hashPassword(String(password || ''), '00000000000000000000000000000000')
    return null
  }
  const provided = Buffer.from(hashPassword(String(password || ''), admin.salt), 'hex')
  const stored = Buffer.from(admin.password_hash, 'hex')
  if (provided.length !== stored.length || !timingSafeEqual(provided, stored)) return null
  return admin
}

function createSession(admin, ip) {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  const session = {
    id: sha256(token),
    csrf: randomBytes(24).toString('base64url'),
    adminId: admin.id,
    username: admin.username,
    expiresAt: now + SESSION_TTL_MS,
    ip
  }
  db.prepare('INSERT INTO admin_sessions (id, admin_id, csrf, created_at, expires_at, last_seen_at, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(session.id, session.adminId, session.csrf, now, session.expiresAt, now, ip)
  return { token, session }
}

function sessionFromRequest(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME]
  if (!token) return null
  const id = sha256(token)
  const row = db.prepare('SELECT * FROM admin_sessions WHERE id = ?').get(id)
  if (!row) return null
  const now = Date.now()
  if (row.expires_at <= now || row.last_seen_at + SESSION_IDLE_MS <= now) {
    db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(id)
    return null
  }
  const admin = db.prepare('SELECT id, username FROM admin_users WHERE id = ?').get(row.admin_id)
  if (!admin) {
    db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(id)
    return null
  }
  db.prepare('UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?').run(now, id)
  return { id, csrf: row.csrf, adminId: admin.id, username: admin.username }
}

function cookieHeader(token, maxAgeSec) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${COOKIE_SECURE ? '; Secure' : ''}; Max-Age=${maxAgeSec}`
}

function pruneSessions() {
  const now = Date.now()
  db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ? OR last_seen_at + ? <= ?').run(now, SESSION_IDLE_MS, now)
}

/* ---------- 登录失败锁定（内存计数，服务重启即清零） ---------- */

const loginAttempts = new Map()

function attemptKey(req, username) {
  return `${clientIp(req)}|${String(username || '').trim().toLowerCase()}`
}

function lockRemaining(key) {
  const entry = loginAttempts.get(key)
  if (!entry) return 0
  const now = Date.now()
  if (entry.lockedUntil && entry.lockedUntil > now) return entry.lockedUntil - now
  if (entry.lockedUntil && entry.lockedUntil <= now) loginAttempts.delete(key)
  return 0
}

function recordLoginFail(key) {
  const now = Date.now()
  let entry = loginAttempts.get(key)
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    entry = { fails: 0, firstAt: now, lockedUntil: 0 }
  }
  entry.fails += 1
  if (entry.fails >= LOGIN_MAX_FAILS) {
    entry.lockedUntil = now + LOGIN_LOCK_MS
    entry.fails = 0
    entry.firstAt = now
  }
  loginAttempts.set(key, entry)
  /* 防止 Map 无限增长 */
  if (loginAttempts.size > 500) {
    for (const [k, v] of loginAttempts) {
      if (now - v.firstAt > LOGIN_WINDOW_MS && (!v.lockedUntil || v.lockedUntil <= now)) loginAttempts.delete(k)
    }
  }
}

/* 单 IP 全局失败计数（防止换用户名绕过锁定） */
const globalLoginAttempts = new Map()

function globalLockRemaining(ip) {
  const entry = globalLoginAttempts.get(ip)
  if (!entry) return 0
  const now = Date.now()
  if (entry.lockedUntil && entry.lockedUntil > now) return entry.lockedUntil - now
  if (entry.lockedUntil && entry.lockedUntil <= now) globalLoginAttempts.delete(ip)
  return 0
}

function recordGlobalLoginFail(ip) {
  const now = Date.now()
  let entry = globalLoginAttempts.get(ip)
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    entry = { fails: 0, firstAt: now, lockedUntil: 0 }
  }
  entry.fails += 1
  if (entry.fails >= GLOBAL_LOGIN_MAX_FAILS) {
    entry.lockedUntil = now + GLOBAL_LOGIN_LOCK_MS
    entry.fails = 0
    entry.firstAt = now
  }
  globalLoginAttempts.set(ip, entry)
  if (globalLoginAttempts.size > 200) {
    for (const [k, v] of globalLoginAttempts) {
      if (now - v.firstAt > LOGIN_WINDOW_MS && (!v.lockedUntil || v.lockedUntil <= now)) globalLoginAttempts.delete(k)
    }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/* ---------- 会议 / 用户管理逻辑 ---------- */

function safeUploadDir(id) {
  const value = String(id || '')
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return ''
  const dir = resolve(UPLOAD_DIR, value)
  return dir.startsWith(UPLOAD_DIR + sep) ? dir : ''
}

async function deleteMeetingData(meetingId) {
  const id = String(meetingId || '')
  const paths = listAssetPaths(id)
  deleteMeeting(id)
  await Promise.all(paths.map((file) => unlink(file).catch(() => {})))
  const dir = safeUploadDir(id)
  if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  if (getCurrentMeeting().id === id) setCurrentMeeting('', 0)
}

async function purgeMeetingContent(meetingId) {
  const paths = purgeMeetingData(meetingId)
  updateMeeting(meetingId, { status: 'expired' })
  await Promise.all(paths.map((file) => unlink(file).catch(() => {})))
  const dir = safeUploadDir(meetingId)
  if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  if (getCurrentMeeting().id === meetingId) setCurrentMeeting('', 0)
}

function listUsers(query) {
  const keyword = String(query || '').trim().toLowerCase()
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name AS displayName, u.created_at AS createdAt, u.retention_days AS retentionDays,
           (SELECT count(*) FROM meetings m WHERE m.owner_id = u.id) AS ownedMeetings,
           (SELECT count(*) FROM meeting_members mm WHERE mm.user_id = u.id) AS memberMeetings
    FROM users u
    ORDER BY u.created_at DESC
  `).all()
  return rows.filter((row) => !keyword ||
    String(row.username).toLowerCase().includes(keyword) ||
    String(row.displayName || '').toLowerCase().includes(keyword))
}

function listMeetings() {
  return db.prepare(`
    SELECT m.id, m.title, m.status, m.owner_id AS ownerId, m.created_at AS createdAt,
           m.started_at AS startedAt, m.started_ms AS startedMs, m.duration_sec AS durationSec,
           m.participants, m.recording, m.captions, m.locked, m.progress,
           m.done_tracks AS doneTracks, m.total_tracks AS totalTracks, m.expires_at AS expiresAt,
           u.username AS ownerUsername, u.display_name AS ownerDisplayName,
           (SELECT count(*) FROM meeting_members mm WHERE mm.meeting_id = m.id) AS members
    FROM meetings m
    LEFT JOIN users u ON u.id = m.owner_id
    ORDER BY COALESCE(m.started_ms, 0) DESC, m.created_at DESC
  `).all().map((row) => ({
    ...row,
    ownerUsername: row.ownerUsername || '',
    ownerDisplayName: row.ownerDisplayName || '',
    recording: Boolean(row.recording),
    captions: Boolean(row.captions),
    locked: Boolean(row.locked),
    participants: Number(row.participants) || 0,
    durationSec: Number(row.durationSec) || 0,
    members: Number(row.members) || 0,
    doneTracks: Number(row.doneTracks) || 0,
    totalTracks: Number(row.totalTracks) || 0,
    progress: row.progress === null || row.progress === undefined ? null : Number(row.progress)
  }))
}

/* ---------- 外部大模型 API 配置（只保存在服务端，密钥不回传管理台明文） ---------- */

function readStoredAiSettings() {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(AI_CONFIG_KEY)
  let raw = {}
  try {
    if (row && row.value) raw = JSON.parse(row.value) || {}
  } catch (e) {
    raw = {}
  }
  return normalizeAiSettings(raw)
}

function writeStoredAiSettings(settings) {
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(AI_CONFIG_KEY, JSON.stringify(settings))
}

function adminAiConfigView(settings) {
  return {
    enabled: Boolean(settings.enabled),
    baseUrl: settings.baseUrl,
    model: settings.model,
    timeoutMs: settings.timeoutMs,
    hasKey: Boolean(settings.apiKey),
    keyHint: maskApiKey(settings.apiKey),
    externalReady: externalApiReady(settings),
    ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5:7b'
  }
}

function aiTestContent(data) {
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

async function testExternalAi(settings) {
  const url = chatCompletionsUrl(settings.baseUrl)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(20000, settings.timeoutMs))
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
        temperature: 0,
        max_tokens: 16,
        messages: [{ role: 'user', content: '请只回复 OK' }]
      })
    })
    const text = await res.text().catch(() => '')
    if (!res.ok) {
      let hint = `接口返回 ${res.status}`
      if (res.status === 401 || res.status === 403) hint = '鉴权失败，API Key 不正确或无权限'
      else if (res.status === 404) hint = '模型或接口地址不存在，请检查 Base URL 与模型名'
      else if (res.status === 429) hint = '请求过于频繁或额度不足'
      const detail = String(text || '').replace(/\s+/g, ' ').slice(0, 140)
      return { ok: false, error: `${hint}${detail ? `：${detail}` : ''}` }
    }
    let data = null
    try {
      data = JSON.parse(text)
    } catch (e) {
      data = null
    }
    const content = aiTestContent(data)
    if (!content) return { ok: false, error: '接口返回成功但内容为空，请确认模型名是否正确' }
    return { ok: true, reply: content.slice(0, 40) }
  } catch (err) {
    if (err && err.name === 'AbortError') return { ok: false, error: '连接超时，请检查接口地址与服务器出网情况' }
    const message = String((err && err.message) || err).replace(/\s+/g, ' ').slice(0, 160)
    return { ok: false, error: `连接失败：${message}` }
  } finally {
    clearTimeout(timer)
  }
}

/* ---------- API ---------- */

async function handleApi(req, res, url) {
  const method = req.method || 'GET'
  const parts = url.pathname.split('/').filter(Boolean)
  const ip = clientIp(req)

  /* 公开接口：登录 / 会话探测 */
  if (parts.length === 2 && parts[1] === 'session' && method === 'GET') {
    const session = sessionFromRequest(req)
    if (!session) return sendJson(res, 200, { authenticated: false })
    return sendJson(res, 200, { authenticated: true, username: session.username, csrf: session.csrf })
  }

  if (parts.length === 2 && parts[1] === 'login' && method === 'POST') {
    const parsed = await readBody(req)
    if (parsed.error) return sendJson(res, 400, { error: parsed.error })
    const username = String(parsed.body.username || '').trim()
    const password = String(parsed.body.password || '')
    if (!username || !password) return sendJson(res, 400, { error: '请输入账号和密码' })

    const key = attemptKey(req, username)
    const globalLocked = globalLockRemaining(ip)
    if (globalLocked > 0) {
      const minutes = Math.ceil(globalLocked / 60000)
      audit('', 'login_locked', username, `来源 IP 全局锁定中，剩余约 ${minutes} 分钟`, ip)
      return sendJson(res, 429, { error: `尝试次数过多，请 ${minutes} 分钟后再试` })
    }
    const locked = lockRemaining(key)
    if (locked > 0) {
      const minutes = Math.ceil(locked / 60000)
      audit('', 'login_locked', username, `锁定中，剩余约 ${minutes} 分钟`, ip)
      return sendJson(res, 429, { error: `尝试次数过多，请 ${minutes} 分钟后再试` })
    }

    const admin = verifyAdmin(username, password)
    if (!admin) {
      recordLoginFail(key)
      recordGlobalLoginFail(ip)
      await sleep(350)
      audit('', 'login_fail', username, '账号或密码错误', ip)
      return sendJson(res, 401, { error: '账号或密码不正确' })
    }

    loginAttempts.delete(key)
    globalLoginAttempts.delete(ip)
    pruneSessions()
    const { token, session } = createSession(admin, ip)
    audit(admin.username, 'login_ok', admin.username, '登录后台', ip)
    return sendJson(res, 200, { ok: true, username: admin.username, csrf: session.csrf }, {
      'Set-Cookie': cookieHeader(token, Math.floor(SESSION_TTL_MS / 1000))
    })
  }

  /* 以下全部需要登录 */
  const session = sessionFromRequest(req)
  if (!session) return sendJson(res, 401, { error: '未登录或登录已过期' })

  if (method !== 'GET' && method !== 'HEAD') {
    const headerToken = String(req.headers['x-csrf-token'] || '')
    if (!sameSecret(headerToken, session.csrf)) return sendJson(res, 403, { error: 'CSRF 校验失败，请刷新页面重试' })
  }
  const actor = session.username

  /* 退出登录 */
  if (parts.length === 2 && parts[1] === 'logout' && method === 'POST') {
    db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(session.id)
    audit(actor, 'logout', actor, '退出登录', ip)
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) })
  }

  /* 修改管理员密码 */
  if (parts.length === 2 && parts[1] === 'password' && method === 'POST') {
    const parsed = await readBody(req)
    if (parsed.error) return sendJson(res, 400, { error: parsed.error })
    const current = String(parsed.body.current || '')
    const next = String(parsed.body.next || '')
    const problem = adminPasswordProblem(next)
    if (problem) return sendJson(res, 400, { error: `新密码需${problem}` })
    if (next === current) return sendJson(res, 400, { error: '新密码不能与当前密码相同' })
    const admin = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(session.adminId)
    const provided = Buffer.from(hashPassword(current, admin.salt), 'hex')
    const stored = Buffer.from(admin.password_hash, 'hex')
    if (provided.length !== stored.length || !timingSafeEqual(provided, stored)) {
      await sleep(350)
      audit(actor, 'password_change_fail', actor, '当前密码不正确', ip)
      return sendJson(res, 400, { error: '当前密码不正确' })
    }
    const salt = newSalt()
    db.prepare('UPDATE admin_users SET salt = ?, password_hash = ?, updated_at = ? WHERE id = ?')
      .run(salt, hashPassword(next, salt), new Date().toISOString(), admin.id)
    /* 其它设备上的会话全部失效，只保留当前会话 */
    db.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND id != ?').run(admin.id, session.id)
    globalLoginAttempts.delete(ip)
    audit(actor, 'password_change', actor, '修改管理员密码（其它设备会话已失效）', ip)
    return sendJson(res, 200, { ok: true })
  }

  /* 概览统计 */
  if (parts.length === 2 && parts[1] === 'overview' && method === 'GET') {
    const users = db.prepare('SELECT count(*) AS c FROM users').get().c
    const rows = db.prepare('SELECT status, count(*) AS c FROM meetings GROUP BY status').all()
    const byStatus = {}
    rows.forEach((row) => { byStatus[row.status] = row.c })
    const total = rows.reduce((sum, row) => sum + row.c, 0)
    return sendJson(res, 200, { users, meetings: { total, byStatus } })
  }

  /* 读取 AI 配置（密钥只返回掩码） */
  if (parts.length === 2 && parts[1] === 'ai-config' && method === 'GET') {
    const settings = readStoredAiSettings()
    return sendJson(res, 200, { config: adminAiConfigView(settings) })
  }

  /* 保存 AI 配置：写入服务端 meta 表，客户端不会拿到 API Key */
  if (parts.length === 2 && parts[1] === 'ai-config' && method === 'POST') {
    const parsed = await readBody(req)
    if (parsed.error) return sendJson(res, 400, { error: parsed.error })
    const body = parsed.body || {}
    const current = readStoredAiSettings()
    const enabled = body.enabled === true
    const baseUrl = normalizeBaseUrl(body.baseUrl)
    const model = String(body.model || '').trim()
    const timeoutMs = Number(body.timeoutMs)
    const clearKey = body.clearKey === true
    const newKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''

    if (!Number.isFinite(timeoutMs) || timeoutMs < 10000 || timeoutMs > 300000) {
      return sendJson(res, 400, { error: '超时时间需为 10–300 秒' })
    }
    const urlProblem = validateAiBaseUrl(baseUrl)
    if (urlProblem) return sendJson(res, 400, { error: urlProblem })
    if (model.length > 100 || /[\r\n\t\x00-\x1f]/.test(model)) {
      return sendJson(res, 400, { error: '模型名称格式不正确' })
    }
    if (clearKey && newKey) {
      return sendJson(res, 400, { error: '不能同时填写新 API Key 并勾选清除密钥' })
    }
    if (newKey.length > 300 || /[\r\n\t\x00-\x1f]/.test(newKey)) {
      return sendJson(res, 400, { error: 'API Key 格式不正确' })
    }
    const apiKey = clearKey ? '' : newKey || current.apiKey
    if (enabled) {
      if (!baseUrl) return sendJson(res, 400, { error: '启用外部大模型 API 前请填写 API 地址' })
      if (!model) return sendJson(res, 400, { error: '启用外部大模型 API 前请填写模型名称' })
      if (!apiKey) return sendJson(res, 400, { error: '启用外部大模型 API 前请填写 API Key' })
    }
    const next = { enabled, baseUrl, model, apiKey, timeoutMs: Math.round(timeoutMs) }
    writeStoredAiSettings(next)
    const keyChange = clearKey ? '密钥已清除' : newKey ? '密钥已更新' : apiKey ? '密钥保持不变' : '未设置密钥'
    audit(
      actor,
      'ai_config_update',
      'AI 模型',
      `${enabled ? '启用' : '关闭'}外部大模型 API · ${model || '未设置模型'} · ${baseUrl || '未设置地址'} · ${keyChange} · 超时 ${Math.round(timeoutMs / 1000)} 秒`,
      ip
    )
    return sendJson(res, 200, { ok: true, config: adminAiConfigView(next) })
  }

  /* 测试外部大模型连接（使用已保存的配置，不会回传密钥） */
  if (parts.length === 3 && parts[1] === 'ai-config' && parts[2] === 'test' && method === 'POST') {
    const settings = readStoredAiSettings()
    if (!externalApiReady(settings)) {
      return sendJson(res, 400, { error: '请先启用并保存完整的外部大模型 API 配置' })
    }
    const startedAt = Date.now()
    const result = await testExternalAi(settings)
    const latencyMs = Date.now() - startedAt
    if (!result.ok) {
      audit(actor, 'ai_config_test', 'AI 模型', `测试失败 · ${settings.model} · ${result.error.slice(0, 120)}`, ip)
      return sendJson(res, 400, { error: result.error })
    }
    audit(actor, 'ai_config_test', 'AI 模型', `测试成功 · ${settings.model} · ${latencyMs}ms`, ip)
    return sendJson(res, 200, { ok: true, model: settings.model, latencyMs, reply: result.reply })
  }

  /* 用户列表 */
  if (parts.length === 2 && parts[1] === 'users' && method === 'GET') {
    const items = listUsers(url.searchParams.get('q') || '')
    return sendJson(res, 200, { items, total: items.length })
  }

  /* 重置用户密码 */
  if (parts.length === 4 && parts[1] === 'users' && parts[3] === 'reset-password' && method === 'POST') {
    const userId = parts[2]
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId)
    if (!target) return sendJson(res, 404, { error: '用户不存在' })
    const parsed = await readBody(req)
    if (parsed.error) return sendJson(res, 400, { error: parsed.error })
    const custom = parsed.body.password === undefined ? '' : String(parsed.body.password)
    const next = custom || genPassword(12)
    if (next.length < 8 || next.length > 64) return sendJson(res, 400, { error: '密码长度需为 8-64 位' })
    const salt = newSalt()
    /* 重置密码同时递增令牌版本：该用户已登录的设备会全部下线，需用新密码重新登录 */
    db.prepare('UPDATE users SET salt = ?, password_hash = ?, token_version = COALESCE(token_version, 0) + 1 WHERE id = ?')
      .run(salt, hashPassword(next, salt), target.id)
    audit(actor, 'user_reset_password', target.username, '重置用户密码，并让该用户已有登录全部失效', ip)
    return sendJson(res, 200, { ok: true, username: target.username, password: next })
  }

  /* 删除用户及其名下会议 */
  if (parts.length === 3 && parts[1] === 'users' && method === 'DELETE') {
    const userId = parts[2]
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId)
    if (!target) return sendJson(res, 404, { error: '用户不存在' })
    const owned = db.prepare('SELECT id FROM meetings WHERE owner_id = ?').all(target.id)
    for (const item of owned) await deleteMeetingData(item.id)
    db.prepare('DELETE FROM meeting_members WHERE user_id = ?').run(target.id)
    db.prepare('DELETE FROM users WHERE id = ?').run(target.id)
    audit(actor, 'user_delete', target.username, `删除用户（同时清理名下 ${owned.length} 场会议）`, ip)
    return sendJson(res, 200, { ok: true, id: target.id, removedMeetings: owned.length })
  }

  /* 会议列表 */
  if (parts.length === 2 && parts[1] === 'meetings' && method === 'GET') {
    const items = listMeetings()
    return sendJson(res, 200, { items, total: items.length })
  }

  /* 强制结束进行中的会议 */
  if (parts.length === 4 && parts[1] === 'meetings' && parts[3] === 'end' && method === 'POST') {
    const meeting = getMeeting(parts[2])
    if (!meeting) return sendJson(res, 404, { error: '会议不存在' })
    if (meeting.status !== 'live') return sendJson(res, 409, { error: '只有进行中的会议可以结束' })
    const now = Date.now()
    const started = Number(meeting.startedMs) || now
    const durationSec = Math.max(0, Math.round((now - started) / 1000))
    updateMeeting(meeting.id, {
      status: 'ended_unexpected',
      durationSec,
      participants: Math.max(1, Array.isArray(meeting.members) ? meeting.members.length : 1),
      locked: false,
      agendaIndex: -1,
      agendaStartedAtMs: 0
    })
    if (getCurrentMeeting().id === meeting.id) setCurrentMeeting('', durationSec)
    audit(actor, 'meeting_end', meeting.id, `强制结束会议「${meeting.title}」`, ip)
    return sendJson(res, 200, { ok: true, id: meeting.id, status: 'ended_unexpected', durationSec })
  }

  /* 清理已结束会议的内容（录音 / 字幕等），状态置为已清理 */
  if (parts.length === 4 && parts[1] === 'meetings' && parts[3] === 'purge' && method === 'POST') {
    const meeting = getMeeting(parts[2])
    if (!meeting) return sendJson(res, 404, { error: '会议不存在' })
    if (!['ready', 'partial_ready', 'ended_unexpected'].includes(meeting.status)) {
      return sendJson(res, 409, { error: '只有已结束的会议可以清理' })
    }
    await purgeMeetingContent(meeting.id)
    audit(actor, 'meeting_purge', meeting.id, `清理会议「${meeting.title}」的录音与文字`, ip)
    return sendJson(res, 200, { ok: true, id: meeting.id, status: 'expired' })
  }

  /* 删除会议（进行中的需先结束） */
  if (parts.length === 3 && parts[1] === 'meetings' && method === 'DELETE') {
    const meeting = getMeeting(parts[2])
    if (!meeting) return sendJson(res, 404, { error: '会议不存在' })
    if (meeting.status === 'live') return sendJson(res, 409, { error: '请先结束进行中的会议再删除' })
    await deleteMeetingData(meeting.id)
    audit(actor, 'meeting_delete', meeting.id, `删除会议「${meeting.title}」（状态 ${meeting.status}）`, ip)
    return sendJson(res, 200, { ok: true, id: meeting.id })
  }

  /* 审计日志 */
  if (parts.length === 2 && parts[1] === 'audit' && method === 'GET') {
    const items = db.prepare('SELECT seq, at, actor, action, target, detail, ip FROM admin_audit ORDER BY seq DESC LIMIT 100').all()
    return sendJson(res, 200, { items })
  }

  return sendJson(res, 404, { error: '接口不存在' })
}

/* ---------- 静态资源（固定白名单，无目录遍历） ---------- */

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/icon.png': ['icon.png', 'image/png']
}
const staticCache = new Map()

function serveStatic(req, res, pathname) {
  const entry = STATIC_FILES[pathname]
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
    return
  }
  const [name, type] = entry
  let content = staticCache.get(name)
  if (!content) {
    try {
      content = readFileSync(join(ADMIN_DIR, name))
      staticCache.set(name, content)
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('admin assets missing')
      return
    }
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': content.length,
    'Cache-Control': 'no-cache'
  })
  if (req.method === 'HEAD') res.end()
  else res.end(content)
}

/* ---------- HTTP 入口 ---------- */

const server = http.createServer(async (req, res) => {
  try {
    setSecurityHeaders(res)
    const host = String(req.headers.host || '').trim().toLowerCase()
    if (!ALLOWED_HOSTS.has(host)) return sendJson(res, 421, { error: 'Host 不被允许' })

    const url = new URL(String(req.url || '/'), 'http://127.0.0.1')
    if (url.pathname.startsWith('/api/')) {
      const method = req.method || 'GET'
      if (method !== 'GET' && method !== 'HEAD') {
        const origin = req.headers.origin
        if (origin !== undefined && !ALLOWED_ORIGINS.has(String(origin))) {
          return sendJson(res, 403, { error: '来源不被允许' })
        }
      }
      return await handleApi(req, res, url)
    }

    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname)
    return sendJson(res, 405, { error: 'Method Not Allowed' })
  } catch (err) {
    console.error('[voxnote-admin] request failed:', err && err.message)
    if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' })
    else res.end()
  }
})

/* ---------- 启动 ---------- */

if (process.argv.includes('--init')) {
  const username = String(process.env.ADMIN_INIT_USER || '').trim()
  const password = String(process.env.ADMIN_INIT_PASSWORD || '')
  if (username.length < 3 || username.length > 32) { console.error('ADMIN_INIT_USER 需 3-32 个字符'); process.exit(1) }
  const passwordProblem = adminPasswordProblem(password)
  if (passwordProblem) { console.error(`ADMIN_INIT_PASSWORD ${passwordProblem}`); process.exit(1) }
  if (db.prepare('SELECT count(*) AS c FROM admin_users').get().c > 0) { console.error('管理员已存在，未修改'); process.exit(2) }
  createAdmin(username, password)
  console.log(`admin initialized: ${username}`)
  process.exit(0)
}

if (existsSync(join(ADMIN_DIR, 'index.html'))) {
  /* 预热静态资源，缺文件时启动阶段就暴露 */
  for (const name of ['index.html', 'admin.css', 'admin.js', 'icon.png']) {
    try { staticCache.set(name, readFileSync(join(ADMIN_DIR, name))) } catch (err) {
      console.warn(`[voxnote-admin] 缺少静态资源 admin/${name}`)
    }
  }
}

setInterval(() => {
  try { pruneSessions() } catch (e) { /* 忽略 */ }
}, 10 * 60 * 1000).unref()

server.listen(PORT, HOST, () => {
  console.log(`[voxnote-admin] listening on http://${HOST}:${PORT} (loopback only)`)
})

function shutdown() {
  server.close(() => {
    try { db.close() } catch (e) { /* 忽略 */ }
    process.exit(0)
  })
  setTimeout(() => process.exit(0), 1500).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
