/* 统一 HTTP 客户端：接口基址、超时、错误归一化
 * 基址优先读 .env 的 VITE_API_BASE，默认本地 8787。
 */
const RAW_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8787'

export const API_BASE = String(RAW_BASE).replace(/\/$/, '')

export class ApiError extends Error {
  constructor(message, code = 0, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

const DEFAULT_TIMEOUT = 10000

async function request(path, { method = 'GET', body, timeout = DEFAULT_TIMEOUT } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    })

    let payload = null
    try {
      payload = await res.json()
    } catch (e) {
      payload = null
    }

    if (!res.ok || !payload || payload.code !== 0) {
      const message = payload && payload.message ? payload.message : `请求失败（HTTP ${res.status}）`
      throw new ApiError(message, payload ? payload.code : res.status, res.status)
    }

    return payload.data
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err && err.name === 'AbortError') {
      throw new ApiError('请求超时，接口服务可能未启动', 0, 0)
    }
    throw new ApiError('无法连接接口服务，请先启动 server（npm start）', 0, 0)
  } finally {
    clearTimeout(timer)
  }
}

export const http = {
  get: (path, options) => request(path, options),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body })
}

/* 用健康检查端点测一次往返延迟 */
export async function ping(timeout = 4000) {
  const started = performance.now()
  await request('/v1/health', { timeout })
  return Math.round(performance.now() - started)
}

/* 下载接口返回的文本文件（导出产物） */
export async function downloadText(path, fileName) {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) throw new ApiError('导出文件不存在或已过期', res.status, res.status)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
