/* 会后识别 worker（仅桌面端）
 * 服务端只建任务，本机负责：领音轨 → 下载录音（带进度）→ 重采样 16 kHz 单声道 → 离线识别（Qwen3-ASR 本地模型）→ 回执片段。
 * 识别阶段与百分比会持续上报服务端，会议详情 / 时间轴可展示实时进度。
 * 识别结果按资产回写，会议全部音轨跑完后服务端把会议切成 ready / partial_ready。
 */
import { API_BASE, authToken, serverRequest, isDesktop } from './http'
import { API } from './api'
import { showToast } from 'fluidpill'

/* 空闲时多久问一次任务 */
const IDLE_MS = 5000
/* 单个 WAV 的时长：太长的音频一次识别既慢又容易失败 */
const CHUNK_SEC = 300
const SAMPLE_RATE = 16000
/* 同一路音轨失败后立即重试一次，仍失败才回执错误 */
const MAX_ATTEMPTS = 2

let running = false
let progressOff = null
const chunkProgressHandlers = new Map()

function supported() {
  return isDesktop && Boolean(window.voxnote && window.voxnote.asr && window.voxnote.asr.recognize)
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function bindProgress() {
  if (progressOff || !window.voxnote || !window.voxnote.asr || !window.voxnote.asr.onProgress) return
  progressOff = window.voxnote.asr.onProgress((payload) => {
    if (!payload || !payload.requestId) return
    const handler = chunkProgressHandlers.get(payload.requestId)
    if (handler) handler(payload)
  })
}

/* 解析当前会后识别模型：自动模式由主进程优先选已安装的 1.7B，其次 0.6B；没有可用模型时返回 null */
async function pickPostModel() {
  try {
    const status = await window.voxnote.asr.modelStatus()
    const id = status && status.effectivePostId
    const list = (status && status.models) || []
    const model = list.find((item) => item.id === id && item.installed)
    return model || null
  } catch (e) {
    return null
  }
}

/* 校对词表里的「正确词」作为热词提示模型，与实时字幕保持同一份词表 */
function glossaryVocabulary() {
  try {
    const rules = JSON.parse(localStorage.getItem('voxnote-glossary') || '[]')
    return (Array.isArray(rules) ? rules : [])
      .map((rule) => (rule && rule.to) || '')
      .filter(Boolean)
      .slice(0, 80)
  } catch (e) {
    return []
  }
}

/* 有登录令牌且模型可用才开工；登录后再次调用会自动接上 */
export function startAsrWorker() {
  if (!supported() || running || !authToken()) return
  running = true
  bindProgress()
  loop()
}

export function stopAsrWorker() {
  running = false
}

async function loop() {
  while (running) {
    if (!authToken()) {
      running = false
      return
    }
    const model = await pickPostModel()
    if (!model) {
      /* 没有可用模型时不领任务，等用户在设置里下载模型后自动继续 */
      await wait(IDLE_MS)
      continue
    }
    let claimed = null
    try {
      claimed = await serverRequest('/v1/asr/next', { timeout: 15000 })
    } catch (e) {
      /* 服务端不可达时等下一轮，worker 不因此退出 */
      await wait(IDLE_MS)
      continue
    }
    if (!claimed || !claimed.track) {
      await wait(IDLE_MS)
      continue
    }
    await runTrack(claimed.track, model)
  }
}

/* 进度上报：同一阶段 800ms 节流，阶段切换或强制时立即发；
 * 请求串行发送并合并中间状态，避免并发请求乱序到达把进度或阶段回退 */
function createProgressReporter(track) {
  let lastSentAt = 0
  let lastPercent = -1
  let lastStage = ''
  let sending = false
  let pending = null
  let stopped = false
  let idleWaiters = []

  function resolveIdle() {
    const waiters = idleWaiters
    idleWaiters = []
    waiters.forEach((fn) => fn())
  }

  function send(item) {
    if (stopped) {
      resolveIdle()
      return
    }
    sending = true
    API.reportAsrProgress(track.jobId, track.assetId, item)
      .catch(() => {})
      .finally(() => {
        sending = false
        if (pending && !stopped) {
          const next = pending
          pending = null
          send(next)
          return
        }
        resolveIdle()
      })
  }

  return {
    report(stage, percent, force = false, extra = null) {
      if (stopped) return
      const p = Math.max(0, Math.min(99, Math.round(Number(percent) || 0)))
      const now = Date.now()
      const stageChanged = stage !== lastStage
      if (!force && !stageChanged) {
        if (now - lastSentAt < 800) return
        if (p < lastPercent) return
      }
      if (force && !stageChanged && p === lastPercent && now - lastSentAt < 200) return
      lastSentAt = now
      lastPercent = p
      lastStage = stage
      const item = { stage, progress: p }
      if (extra && typeof extra === 'object') {
        if (extra.etaSec !== null && extra.etaSec !== undefined && Number.isFinite(Number(extra.etaSec))) {
          item.etaSec = Math.max(0, Number(extra.etaSec))
        }
        if (extra.speed !== null && extra.speed !== undefined && Number.isFinite(Number(extra.speed))) {
          item.speed = Math.max(0, Number(extra.speed))
        }
      }
      if (sending) {
        pending = item
        return
      }
      send(item)
    },
    stop() {
      stopped = true
      pending = null
      if (!sending) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    }
  }
}

async function runTrack(track, model) {
  let lastError = '识别失败'
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const reporter = createProgressReporter(track)
    try {
      const segments = await recognizeTrack(track, model, reporter)
      reporter.report('saving', 99, true)
      const data = await serverRequest('/v1/asr/result', {
        method: 'POST',
        body: { jobId: track.jobId, assetId: track.assetId, segments }
      })
      notifyJob(data && data.job, model)
      return
    } catch (e) {
      lastError = (e && e.message) || '识别失败'
      /* 先等在途进度请求结束，避免旧阶段/旧进度与下一次重试交叉导致进度回退 */
      await reporter.stop()
      if (attempt < MAX_ATTEMPTS) await wait(1500)
    }
  }

  try {
    const data = await serverRequest('/v1/asr/result', {
      method: 'POST',
      body: { jobId: track.jobId, assetId: track.assetId, error: lastError }
    })
    notifyJob(data && data.job, model)
  } catch (e) {
    /* 回执也失败时音轨会留在 running，服务端 10 分钟后自动放回待处理 */
  }
}

/* 系统通知：桌面端走主进程 Electron Notification，浏览器端只在已授权时用 Web Notification */
function systemNotify(title, body) {
  try {
    if (window.voxnote && window.voxnote.notify) {
      window.voxnote.notify.show({ title, body })
      return
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body })
    }
  } catch (e) {
    /* 通知失败不影响识别结果提示 */
  }
}

function notifyJob(job, model) {
  if (!job) return
  const modelName = model && model.displayName ? `（${model.displayName}）` : ''
  if (job.status === 'done') {
    showToast({ message: `会后识别已完成${modelName}，可以校对与导出`, tone: 'success' })
    systemNotify('会后识别已完成', '可以校对与导出')
  } else if (job.status === 'partial' || job.status === 'failed') {
    const body = `有 ${job.tracksFailed || 0} 路音轨识别失败，可在会议详情里重新识别`
    showToast({ message: `会后识别${body}`, tone: 'warning' })
    systemNotify('会后识别部分失败', body)
  }
}

/* 下载录音并回调 0-100 的下载进度 */
async function downloadAsset(track, onPercent) {
  const res = await fetch(`${API_BASE}${track.url}`, {
    headers: { Authorization: `Bearer ${authToken()}` }
  })
  if (!res.ok) throw new Error(`下载录音失败（HTTP ${res.status}）`)
  const total = Number(res.headers.get('content-length')) || 0
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader()
    const parts = []
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || !value.byteLength) continue
      parts.push(value)
      loaded += value.byteLength
      if (total > 0) onPercent(Math.min(100, (loaded / total) * 100))
    }
    if (!loaded) throw new Error('录音内容为空')
    const out = new Uint8Array(loaded)
    let offset = 0
    parts.forEach((part) => {
      out.set(part, offset)
      offset += part.byteLength
    })
    onPercent(100)
    return out.buffer
  }
  const raw = await res.arrayBuffer()
  onPercent(100)
  return raw
}

async function recognizeTrack(track, model, reporter) {
  const startedAt = Date.now()
  reporter.report('downloading', 0, true)
  const raw = await downloadAsset(track, (percent) => reporter.report('downloading', percent * 0.12))

  reporter.report('decoding', 12.5, true)
  const samples = await decodeTo16k(raw)
  reporter.report('decoding', 15, true)

  const segments = []
  const step = CHUNK_SEC * SAMPLE_RATE
  const totalSamples = Math.max(1, samples.length)
  const totalDurationSec = samples.length / SAMPLE_RATE
  const vocabulary = glossaryVocabulary()

  /* 按「已处理音频秒数 / 从本次领取到现在的墙钟秒数」估算吞吐与剩余时间：
   * 分子包含下载、解码、模型加载与识别，结果略保守但稳定 */
  const estimate = (processedSec) => {
    const elapsedSec = (Date.now() - startedAt) / 1000
    if (processedSec <= 1 || elapsedSec <= 0.5) return { etaSec: null, speed: null }
    const speed = processedSec / elapsedSec
    if (!(speed > 0.01)) return { etaSec: null, speed: null }
    return { etaSec: Math.max(0, (totalDurationSec - processedSec) / speed), speed }
  }

  for (let start = 0; start < samples.length; start += step) {
    const end = Math.min(samples.length, start + step)
    const spanFrac = (end - start) / totalSamples
    const baseOverall = 15 + (start / totalSamples) * 83
    const wav = encodeWav(samples, start, end)
    const requestId = `post_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    let lastPhase = ''
    const onChunkProgress = (payload) => {
      if (payload.phase === 'loading') {
        reporter.report('loading', Math.min(99, baseOverall), lastPhase !== 'loading')
        lastPhase = 'loading'
        return
      }
      if (payload.phase === 'recognizing') {
        const pct = Math.max(0, Math.min(100, Number(payload.percent) || 0))
        const processedSec = Math.min(
          totalDurationSec,
          start / SAMPLE_RATE + ((end - start) / SAMPLE_RATE) * (pct / 100)
        )
        reporter.report(
          'recognizing',
          Math.min(99, baseOverall + spanFrac * 83 * (pct / 100)),
          false,
          estimate(processedSec)
        )
        lastPhase = 'recognizing'
      }
    }
    chunkProgressHandlers.set(requestId, onChunkProgress)
    let result
    try {
      result = await window.voxnote.asr.recognize(wav, {
        sampleRate: SAMPLE_RATE,
        modelId: model.id,
        requestId,
        vocabulary
      })
    } finally {
      chunkProgressHandlers.delete(requestId)
    }
    const baseSec = start / SAMPLE_RATE
    ;(result && result.segments ? result.segments : []).forEach((item) => {
      const text = String(item.text || '').trim()
      if (!text) return
      segments.push({
        text,
        confidence: typeof item.confidence === 'number' ? item.confidence : null,
        start: baseSec + (Number(item.start) || 0),
        end: baseSec + (Number(item.end) || 0)
      })
    })
    reporter.report(
      'recognizing',
      Math.min(99, 15 + (end / totalSamples) * 83),
      true,
      estimate(end / SAMPLE_RATE)
    )
  }

  /* 资产时间轴是相对会议开始的，片段要加上这一路音轨的偏移 */
  const offsetSec = (Number(track.offsetMs) || 0) / 1000
  return segments
    .filter((item) => item.end > item.start)
    .map((item) => ({
      pid: track.pid,
      start: Math.round((offsetSec + item.start) * 100) / 100,
      end: Math.round((offsetSec + item.end) * 100) / 100,
      post: item.text,
      final: '',
      confidence: item.confidence,
      assetId: track.assetId,
      source: 'asr'
    }))
}

/* 浏览器录出的 webm/opus 用 Web Audio 解码，decodeAudioData 会按上下文采样率重采样 */
async function decodeTo16k(buffer) {
  const context = new OfflineAudioContext(1, SAMPLE_RATE, SAMPLE_RATE)
  let audio
  try {
    audio = await context.decodeAudioData(buffer.slice(0))
  } catch (e) {
    throw new Error('这段录音无法解码')
  }

  const length = audio.length
  const mono = new Float32Array(length)
  for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
    const data = audio.getChannelData(channel)
    for (let i = 0; i < length; i += 1) mono[i] += data[i] / audio.numberOfChannels
  }
  return mono
}

/* Float32 → 16 bit PCM 单声道 WAV */
function encodeWav(samples, start, end) {
  const count = Math.max(0, end - start)
  const buffer = new ArrayBuffer(44 + count * 2)
  const view = new DataView(buffer)
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }

  writeText(0, 'RIFF')
  view.setUint32(4, 36 + count * 2, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, count * 2, true)

  let offset = 44
  for (let i = start; i < end; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i] || 0))
    view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true)
    offset += 2
  }
  return buffer
}
