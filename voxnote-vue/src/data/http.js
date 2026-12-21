/* 统一数据访问层：按运行环境自动切换
 * - 桌面端（Electron）：走 preload 暴露的 IPC，window.voxnote.api.request，无需本地 HTTP 服务
 * - 浏览器：走 HTTP，基址优先读 .env 的 VITE_API_BASE，默认本地 8787
 * 两条链路共用同一套路径、请求体与响应信封（{ code, data } / { code, message }）。
 */
/* 空字符串表示同源（网页版由接口服务直接托管时用），未配置才回落到本地 8787 */
const RAW_BASE = import.meta.env.VITE_API_BASE ?? 'http://127.0.0.1:8787'

export const API_BASE = String(RAW_BASE).replace(/\/$/, '')

export const isDesktop =
  typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.api && window.voxnote.api.request)

export class ApiError extends Error {
  constructor(message, code = 0, status = 0) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

const DEFAULT_TIMEOUT = 10000

export const TOKEN_KEY = 'voxnote-token'

export function authToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch (e) {
    return ''
  }
}

function authHeaders() {
  try {
    const token = localStorage.getItem(TOKEN_KEY)
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch (e) {
    return {}
  }
}

async function requestViaHttp(path, { method, body, timeout }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)

  try {
    const headers = { ...authHeaders() }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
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

async function requestViaIpc(path, { method, body }) {
  let payload = null
  try {
    payload = await window.voxnote.api.request({ method, path, body })
  } catch (err) {
    throw new ApiError(`桌面数据服务不可用：${(err && err.message) || 'IPC 调用失败'}`, 0, 0)
  }

  if (!payload || payload.code !== 0) {
    const message = payload && payload.message ? payload.message : '请求失败'
    throw new ApiError(message, payload ? payload.code : 0, 0)
  }
  return payload.data
}

async function request(path, { method = 'GET', body, timeout = DEFAULT_TIMEOUT } = {}) {
  if (isDesktop) return requestViaIpc(path, { method, body })
  return requestViaHttp(path, { method, body, timeout })
}

export const http = {
  get: (path, options) => request(path, options),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
  delete: (path, options) => request(path, { ...options, method: 'DELETE' })
}

/* 账号与入会凭证固定在服务端：桌面端也直连 HTTP，不走主进程 IPC */
export async function serverRequest(path, { method = 'GET', body, timeout = DEFAULT_TIMEOUT } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const headers = { ...authHeaders() }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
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
      throw new ApiError('请求超时，服务端可能未启动', 0, 0)
    }
    throw new ApiError('无法连接账号服务，请确认 server 已启动', 0, 0)
  } finally {
    clearTimeout(timer)
  }
}

/* 上传原始二进制（录音资产）：请求体不是 JSON，但响应仍是 { code, data } 信封 */
export async function uploadBlob(path, blob, { timeout = 0 } = {}) {
  const controller = timeout ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
      signal: controller ? controller.signal : undefined
    })
    let payload = null
    try {
      payload = await res.json()
    } catch (e) {
      payload = null
    }
    if (!res.ok || !payload || payload.code !== 0) {
      const message = payload && payload.message ? payload.message : `上传失败（HTTP ${res.status}）`
      throw new ApiError(message, payload ? payload.code : res.status, res.status)
    }
    return payload.data
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err && err.name === 'AbortError') throw new ApiError('上传超时', 0, 0)
    throw new ApiError('上传失败：无法连接服务端', 0, 0)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/* 用健康检查端点测一次往返延迟（桌面端即 IPC 往返） */
export async function ping(timeout = 4000) {
  const started = performance.now()
  await request('/v1/health', { timeout })
  return Math.round(performance.now() - started)
}

function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

/* 保存文件：默认交给浏览器下载；桌面端选了导出目录时由调用方传入 saveFn(blob, fileName) 直接落盘 */
function blobSaver(saveFn) {
  return typeof saveFn === 'function' ? saveFn : saveBlob
}

/* 下载导出文件：两种运行环境都直接取文本后落盘，过期时把服务端的提示带回来 */
export async function downloadExportFile({ id, name, content }, saveFn) {
  const save = blobSaver(saveFn)
  /* 刚生成的文件已经不缺内容，直接落盘，省一次往返 */
  if (typeof content === 'string' && content) {
    return save(new Blob([content], { type: 'text/plain;charset=utf-8' }), name)
  }
  const res = await fetch(`${API_BASE}/v1/exports/${encodeURIComponent(id)}/download`, {
    headers: authHeaders()
  })
  if (!res.ok) {
    let message = '导出文件不存在或已过期'
    try {
      const payload = await res.json()
      if (payload && payload.message) message = payload.message
    } catch (e) {
      /* 非 JSON 响应按默认提示处理 */
    }
    throw new ApiError(message, res.status, res.status)
  }
  return save(await res.blob(), name)
}

/* 下载原始分轨音频：服务端校验角色（主持人全部 / 参会者仅本人）并记一条导出历史
 * format：webm = 原始格式，mp4 = AAC 通用格式，mkv = Opus 无损封装（后两者由服务端 ffmpeg 转换） */
export async function downloadAssetFile(meetingId, assetId, fileName, saveFn, format = 'webm') {
  const query = format && format !== 'webm' ? `?format=${encodeURIComponent(format)}` : ''
  const res = await fetch(
    `${API_BASE}/v1/meetings/${encodeURIComponent(meetingId)}/assets/${encodeURIComponent(assetId)}/download${query}`,
    { headers: authHeaders() }
  )
  if (!res.ok) {
    let message = '下载失败，录音可能已被清理'
    try {
      const payload = await res.json()
      if (payload && payload.message) message = payload.message
    } catch (e) {
      /* 非 JSON 响应按默认提示处理 */
    }
    throw new ApiError(message, res.status, res.status)
  }
  return blobSaver(saveFn)(await res.blob(), fileName)
}

/* 下载合并后的多音轨文件（全部参会者音轨在一个 MP4 / MKV 里，仅主持人可用，服务端会记导出历史）
 * format：mp4 = AAC 多音轨（PR 直接导入），mkv = AAC 多音轨容器
 * 多人多轨合并需要服务端 ffmpeg 现场转码，可能耗时较久，所以不加请求超时 */
export async function downloadAudioMixFile(meetingId, fileName, saveFn, format = 'mp4') {
  const query = `?format=${encodeURIComponent(format)}`
  const res = await fetch(
    `${API_BASE}/v1/meetings/${encodeURIComponent(meetingId)}/audio-mix/download${query}`,
    { headers: authHeaders() }
  )
  if (!res.ok) {
    let message = '合并音轨失败，请稍后重试'
    try {
      const payload = await res.json()
      if (payload && payload.message) message = payload.message
    } catch (e) {
      /* 非 JSON 响应按默认提示处理 */
    }
    throw new ApiError(message, res.status, res.status)
  }
  return blobSaver(saveFn)(await res.blob(), fileName)
}
