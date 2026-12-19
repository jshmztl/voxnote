/* 会后识别 worker（仅桌面端）
 * 服务端只建任务，本机负责：领音轨 → 下载录音 → 重采样 16 kHz 单声道 → 离线识别 → 回执片段。
 * 识别结果按资产回写，会议全部音轨跑完后服务端把会议切成 ready / partial_ready。
 */
import { API_BASE, authToken, serverRequest, isDesktop } from './http'
import { showToast } from 'fluidpill'

/* 空闲时多久问一次任务 */
const IDLE_MS = 5000
/* 单个 WAV 的时长：太长的音频一次识别既慢又容易失败 */
const CHUNK_SEC = 300
const SAMPLE_RATE = 16000
/* 同一路音轨失败后立即重试一次，仍失败才回执错误 */
const MAX_ATTEMPTS = 2

let running = false

function supported() {
  return isDesktop && Boolean(window.voxnote && window.voxnote.asr)
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/* 有登录令牌才开工；登录后再次调用会自动接上 */
export function startAsrWorker() {
  if (!supported() || running || !authToken()) return
  running = true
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
    let claimed = null
    try {
      claimed = await serverRequest('/v1/asr/next')
    } catch (e) {
      /* 服务端不可达时等下一轮，worker 不因此退出 */
      await wait(IDLE_MS)
      continue
    }
    if (!claimed || !claimed.track) {
      await wait(IDLE_MS)
      continue
    }
    await runTrack(claimed.track)
  }
}

async function runTrack(track) {
  let lastError = '识别失败'
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const segments = await recognizeTrack(track)
      const data = await serverRequest('/v1/asr/result', {
        method: 'POST',
        body: { jobId: track.jobId, assetId: track.assetId, segments }
      })
      notifyJob(data && data.job)
      return
    } catch (e) {
      lastError = (e && e.message) || '识别失败'
      if (attempt < MAX_ATTEMPTS) await wait(1500)
    }
  }

  try {
    const data = await serverRequest('/v1/asr/result', {
      method: 'POST',
      body: { jobId: track.jobId, assetId: track.assetId, error: lastError }
    })
    notifyJob(data && data.job)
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

function notifyJob(job) {
  if (!job) return
  if (job.status === 'done') {
    showToast({ message: '会后识别已完成，可以校对与导出', tone: 'success' })
    systemNotify('会后识别已完成', '可以校对与导出')
  } else if (job.status === 'partial' || job.status === 'failed') {
    const body = `有 ${job.tracksFailed || 0} 路音轨识别失败，可在会议详情里重新识别`
    showToast({ message: `会后识别${body}`, tone: 'warning' })
    systemNotify('会后识别部分失败', body)
  }
}

async function recognizeTrack(track) {
  const res = await fetch(`${API_BASE}${track.url}`, {
    headers: { Authorization: `Bearer ${authToken()}` }
  })
  if (!res.ok) throw new Error(`下载录音失败（HTTP ${res.status}）`)
  const raw = await res.arrayBuffer()
  const samples = await decodeTo16k(raw)

  const segments = []
  const step = CHUNK_SEC * SAMPLE_RATE
  for (let start = 0; start < samples.length; start += step) {
    const end = Math.min(samples.length, start + step)
    const wav = encodeWav(samples, start, end)
    const result = await window.voxnote.asr.recognize(wav, { sampleRate: SAMPLE_RATE })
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
