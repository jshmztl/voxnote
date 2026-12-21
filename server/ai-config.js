/* 会议纪要 AI 配置：可由管理后写入数据库 meta.ai_config（OpenAI 兼容外部大模型 API）。
 * 环境变量作为默认值，数据库里的配置优先；API Key 永不返回给客户端或管理台页面明文。 */
export const AI_CONFIG_KEY = 'ai_config'
export const AI_DEFAULT_TIMEOUT_MS = 60000

function envFlag(value) {
  return /^(1|true|yes|on)$/i.test(String(value || '').trim())
}

export function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '')
}

export function validateAiBaseUrl(raw) {
  const value = normalizeBaseUrl(raw)
  if (!value) return ''
  if (value.length > 300) return 'API 地址过长（最多 300 个字符）'
  let parsed
  try {
    parsed = new URL(value)
  } catch (e) {
    return 'API 地址格式不正确，请填写完整 URL，例如 https://api.deepseek.com/v1'
  }
  if (parsed.username || parsed.password) return 'API 地址中不能包含账号密码'
  if (parsed.protocol === 'https:') return ''
  if (parsed.protocol === 'http:') {
    const host = String(parsed.hostname || '').toLowerCase()
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') return ''
    return '外部大模型 API 地址必须使用 HTTPS（本机调试地址除外）'
  }
  return 'API 地址仅支持 http / https'
}

export function normalizeAiSettings(raw, options = {}) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const env = options.env || process.env || {}
  let enabled = input.enabled === true
  if (input.enabled === undefined && env.LLM_ENABLED !== undefined) enabled = envFlag(env.LLM_ENABLED)
  const baseUrl = normalizeBaseUrl(input.baseUrl !== undefined ? input.baseUrl : env.LLM_BASE_URL || '')
  const apiKey = String(input.apiKey !== undefined ? input.apiKey : env.LLM_API_KEY || '').trim()
  const model = String(input.model !== undefined ? input.model : env.LLM_MODEL || '').trim()
  let timeoutMs = Number(input.timeoutMs)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    timeoutMs = Number(env.LLM_TIMEOUT_MS) || AI_DEFAULT_TIMEOUT_MS
  }
  timeoutMs = Math.min(300000, Math.max(10000, Math.round(timeoutMs)))
  return { enabled, baseUrl, apiKey, model, timeoutMs }
}

export function externalApiReady(settings) {
  return Boolean(
    settings &&
      settings.enabled &&
      settings.baseUrl &&
      settings.apiKey &&
      settings.model &&
      !validateAiBaseUrl(settings.baseUrl)
  )
}

export function chatCompletionsUrl(baseUrl) {
  const base = normalizeBaseUrl(baseUrl)
  if (!base) return ''
  if (/\/chat\/completions$/i.test(base)) return base
  return `${base}/chat/completions`
}

export function maskApiKey(apiKey) {
  const value = String(apiKey || '')
  if (!value) return ''
  if (value.length <= 8) return '••••••••'
  return `${value.slice(0, 3)}••••${value.slice(-4)}`
}
