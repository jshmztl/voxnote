/* 声笺 · 账号与令牌
 * 用户存 SQLite 的 users 表，密码走 scrypt 加盐哈希；令牌是 HMAC-SHA256 的 JWT（HS256），
 * 签名密钥首次启动随机生成并存进 meta 表，避免重启后所有人被登出。
 */
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { findUserById, findUserByUsername, getAuthSecret, insertUser, updateUserPassword, updateUserProfile } from './db.js'

const TOKEN_TTL_SEC = 7 * 24 * 3600
/* 头像以 data URL 存库，限制字符串长度，避免把数据库和登录响应撑大 */
const MAX_AVATAR_CHARS = 180 * 1024
const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(input) {
  return Buffer.from(String(input).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

function hashPassword(password, salt) {
  return scryptSync(password, salt, 64).toString('hex')
}

function sign(payload) {
  const body = base64url(JSON.stringify(payload))
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const content = `${header}.${body}`
  const signature = createHmac('sha256', getAuthSecret()).update(content).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${content}.${signature}`
}

export function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatar: user.avatar || '',
    bio: user.bio || '',
    createdAt: user.createdAt
  }
}

function normalizeUsername(value) {
  return String(value || '').trim()
}

function validateUsername(username) {
  if (username.length < 2 || username.length > 24) return '用户名需 2-24 个字符'
  if (/\s/.test(username)) return '用户名不能包含空格'
  return ''
}

function validatePassword(password) {
  const length = String(password || '').length
  if (length < 6) return '密码至少 6 位'
  if (length > 128) return '密码不能超过 128 位'
  return ''
}

function validateCredentials(username, password) {
  return validateUsername(username) || validatePassword(password)
}

export function register({ username, password, displayName }) {
  const name = normalizeUsername(username)
  const problem = validateCredentials(name, password)
  if (problem) {
    const error = new Error(problem)
    error.status = 400
    throw error
  }
  if (findUserByUsername(name)) {
    const error = new Error('该用户名已被注册')
    error.status = 409
    throw error
  }

  const salt = randomBytes(16).toString('hex')
  const user = {
    id: randomUUID(),
    username: name,
    displayName: String(displayName || '').trim() || name,
    salt,
    passwordHash: hashPassword(String(password), salt),
    createdAt: new Date().toISOString()
  }
  insertUser(user)
  return { user: publicUser(user), token: sign({ sub: user.id, ver: 0, exp: Date.now() + TOKEN_TTL_SEC * 1000 }) }
}

export function login({ username, password }) {
  const name = normalizeUsername(username)
  const user = findUserByUsername(name)
  if (!user) {
    const error = new Error('用户名或密码不正确')
    error.status = 401
    throw error
  }
  const provided = Buffer.from(hashPassword(String(password || ''), user.salt), 'hex')
  const stored = Buffer.from(user.passwordHash, 'hex')
  if (provided.length !== stored.length || !timingSafeEqual(provided, stored)) {
    const error = new Error('用户名或密码不正确')
    error.status = 401
    throw error
  }
  return { user: publicUser(user), token: sign({ sub: user.id, ver: Number(user.tokenVersion) || 0, exp: Date.now() + TOKEN_TTL_SEC * 1000 }) }
}

/* 校验 Authorization: Bearer <token>，失败返回 null */
export function userFromToken(authorization) {
  const match = /^Bearer\s+(.+)$/i.exec(String(authorization || '').trim())
  if (!match) return null
  const parts = match[1].split('.')
  if (parts.length !== 3) return null

  const content = `${parts[0]}.${parts[1]}`
  const expected = createHmac('sha256', getAuthSecret()).update(content).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  if (expected !== parts[2]) return null

  let payload = null
  try {
    payload = JSON.parse(fromBase64url(parts[1]))
  } catch (err) {
    return null
  }
  if (!payload || !payload.sub || Number(payload.exp) < Date.now()) return null

  const user = findUserById(payload.sub)
  if (!user) return null
  /* 管理员重置密码会递增 token_version，旧令牌随之失效 */
  if ((Number(payload.ver) || 0) !== (Number(user.tokenVersion) || 0)) return null
  return publicUser(user)
}

function authError(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

/* 更新个人资料：昵称 / 用户名 / 简介 / 头像；只处理请求里出现的字段 */
export function updateProfile(userId, payload = {}) {
  const current = findUserById(userId)
  if (!current) throw authError('账号不存在', 404)

  const changes = {}
  if (payload.username !== undefined) {
    const name = normalizeUsername(payload.username)
    const problem = validateUsername(name)
    if (problem) throw authError(problem)
    const existing = findUserByUsername(name)
    if (existing && existing.id !== current.id) throw authError('该用户名已被占用', 409)
    changes.username = name
  }
  if (payload.displayName !== undefined) {
    const name = String(payload.displayName ?? '').trim()
    if (!name) throw authError('显示名称不能为空')
    if (name.length > 24) throw authError('显示名称不能超过 24 个字符')
    if (/[\r\n]/.test(name)) throw authError('显示名称不能包含换行')
    changes.displayName = name
  }
  if (payload.bio !== undefined) {
    const bio = String(payload.bio ?? '').trim()
    if (bio.length > 120) throw authError('个人简介不能超过 120 个字符')
    changes.bio = bio
  }
  if (payload.avatar !== undefined) {
    const avatar = String(payload.avatar ?? '').trim()
    if (avatar) {
      if (!AVATAR_PATTERN.test(avatar)) throw authError('头像格式不支持，请上传 PNG / JPG / WebP 图片')
      if (avatar.length > MAX_AVATAR_CHARS) throw authError('头像文件过大，请换一张更小的图片')
    }
    changes.avatar = avatar
  }

  const changed = Object.keys(changes)
  const updated = changed.length ? updateUserProfile(current.id, changes) : current
  return { user: publicUser(updated), changed }
}

/* 修改密码：校验旧密码，重算盐值与哈希，递增令牌版本号并签发新令牌 */
export function changePassword(userId, { currentPassword, newPassword } = {}) {
  const user = findUserById(userId)
  if (!user) throw authError('账号不存在', 404)

  const current = String(currentPassword || '')
  const provided = Buffer.from(hashPassword(current, user.salt), 'hex')
  const stored = Buffer.from(user.passwordHash, 'hex')
  if (provided.length !== stored.length || !timingSafeEqual(provided, stored)) {
    throw authError('当前密码不正确')
  }

  const next = String(newPassword || '')
  const problem = validatePassword(next)
  if (problem) throw authError(problem)
  if (next === current) throw authError('新密码不能与当前密码相同')

  const salt = randomBytes(16).toString('hex')
  const passwordHash = hashPassword(next, salt)
  const tokenVersion = (Number(user.tokenVersion) || 0) + 1
  const updated = updateUserPassword(user.id, { salt, passwordHash, tokenVersion })
  return {
    user: publicUser(updated),
    token: sign({ sub: updated.id, ver: tokenVersion, exp: Date.now() + TOKEN_TTL_SEC * 1000 })
  }
}
