/* 账号状态：令牌与用户信息存 localStorage，账号接口固定走服务端 */
import { reactive } from 'vue'
import { serverRequest, TOKEN_KEY } from './http'

const USER_KEY = 'voxnote-user'

function readUser() {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch (e) {
    return null
  }
}

export const auth = reactive({
  token: (function () {
    try {
      return localStorage.getItem(TOKEN_KEY) || ''
    } catch (e) {
      return ''
    }
  })(),
  user: readUser()
})

function persist(token, user) {
  auth.token = token || ''
  auth.user = user || null
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch (e) {
    /* 隐私模式下忽略 */
  }
}

export function isLoggedIn() {
  return Boolean(auth.token)
}

export function displayName() {
  return (auth.user && (auth.user.displayName || auth.user.username)) || '我'
}

export async function login({ username, password }) {
  const data = await serverRequest('/v1/auth/login', { method: 'POST', body: { username, password } })
  persist(data.token, data.user)
  return data.user
}

export async function register({ username, password, displayName: name }) {
  const data = await serverRequest('/v1/auth/register', {
    method: 'POST',
    body: { username, password, displayName: name }
  })
  persist(data.token, data.user)
  return data.user
}

export async function refreshUser() {
  const data = await serverRequest('/v1/auth/me')
  persist(auth.token, data.user)
  return data.user
}

export function logout() {
  persist('', null)
}

/* 入会凭证由服务端签发（UserSig），SecretKey 不出服务端 */
export async function fetchRtcCredential() {
  return serverRequest('/v1/rtc/credential', { method: 'POST' })
}
