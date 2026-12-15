/* 声笺 · 账号与令牌
 * 用户存在 store 的 users 里，密码走 scrypt 加盐哈希；令牌是 HMAC-SHA256 的 JWT（HS256），
 * 签名密钥首次启动随机生成并落到 data.json，避免重启后所有人被登出。
 */
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'

const TOKEN_TTL_SEC = 7 * 24 * 3600

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(input) {
  return Buffer.from(String(input).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

function hashPassword(password, salt) {
  return scryptSync(password, salt, 64).toString('hex')
}

function secretOf(data) {
  if (!data.authSecret) {
    data.authSecret = randomBytes(32).toString('hex')
  }
  return data.authSecret
}

function sign(data, payload) {
  const body = base64url(JSON.stringify(payload))
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const content = `${header}.${body}`
  const signature = createHmac('sha256', secretOf(data)).update(content).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${content}.${signature}`
}

export function publicUser(user) {
  return { id: user.id, username: user.username, displayName: user.displayName, createdAt: user.createdAt }
}

function normalizeUsername(value) {
  return String(value || '').trim()
}

function validateCredentials(username, password) {
  if (username.length < 2 || username.length > 24) return '用户名需 2-24 个字符'
  if (/\s/.test(username)) return '用户名不能包含空格'
  if (String(password || '').length < 6) return '密码至少 6 位'
  return ''
}

export function register(data, { username, password, displayName }) {
  if (!Array.isArray(data.users)) data.users = []
  const name = normalizeUsername(username)
  const problem = validateCredentials(name, password)
  if (problem) {
    const error = new Error(problem)
    error.status = 400
    throw error
  }
  if (data.users.some((item) => item.username.toLowerCase() === name.toLowerCase())) {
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
  data.users.push(user)
  return { user: publicUser(user), token: sign(data, { sub: user.id, exp: Date.now() + TOKEN_TTL_SEC * 1000 }) }
}

export function login(data, { username, password }) {
  const name = normalizeUsername(username)
  const user = (data.users || []).find((item) => item.username.toLowerCase() === name.toLowerCase())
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
  return { user: publicUser(user), token: sign(data, { sub: user.id, exp: Date.now() + TOKEN_TTL_SEC * 1000 }) }
}

/* 校验 Authorization: Bearer <token>，失败返回 null */
export function userFromToken(data, authorization) {
  const match = /^Bearer\s+(.+)$/i.exec(String(authorization || '').trim())
  if (!match) return null
  const parts = match[1].split('.')
  if (parts.length !== 3) return null

  const content = `${parts[0]}.${parts[1]}`
  const expected = createHmac('sha256', secretOf(data)).update(content).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  if (expected !== parts[2]) return null

  let payload = null
  try {
    payload = JSON.parse(fromBase64url(parts[1]))
  } catch (err) {
    return null
  }
  if (!payload || !payload.sub || Number(payload.exp) < Date.now()) return null

  const user = (data.users || []).find((item) => item.id === payload.sub)
  return user ? publicUser(user) : null
}
