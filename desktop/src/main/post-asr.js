/* 主进程 · 会后识别（Qwen3-ASR 本地模型，与实时字幕同一个 asr-host 引擎）
 * 输入：渲染层重采样好的 16 kHz 单声道 16bit WAV（通常 300 秒以内一段）。
 * 处理：离线能量 VAD 按停顿切句（每句最长 12 秒）→ 逐句把 PCM 交给 asr-host 解码 → 按采样位置回推起止时间。
 * 说明：Qwen3-ASR（transcribe.cpp）只输出文本、不输出时间戳，所以时间轴由 VAD 切句位置决定；
 * 一句里如果模型输出了多个句末标点，再按字数比例拆成更细的片段，方便时间轴校对。
 */

const SR = 16000
const FRAME = 320 // 20 ms
const PRE_ROLL_FRAMES = 15 // 开口前保留 300ms，避免吃掉首字
const ONSET_FRAMES = 3 // 连续 60ms 超阈值才算开口
const END_SILENCE_FRAMES = 25 // 500ms 静音算句末
const MAX_UTTERANCE_FRAMES = 600 // 单句最长 12s，超长强制切句
const MIN_UTTERANCE_FRAMES = 15 // 300ms 以下当作杂音丢弃
const MIN_SILENCE_NOISE = 0.0008
const MAX_NOISE = 0.04
const MAX_FALLBACK_SEC = 30

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100
}

/* 解析 16 kHz 单声道 16bit PCM WAV（与渲染层 encodeWav 输出一致） */
export function parseWav(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer || [])
  if (buffer.length < 44) throw new Error('音频数据为空或过短')
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('音频不是合法的 WAV 文件')
  }
  let offset = 12
  let fmt = null
  let dataStart = -1
  let dataLen = 0
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ' && body + 16 <= buffer.length) {
      fmt = {
        format: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bits: buffer.readUInt16LE(body + 14)
      }
    } else if (id === 'data') {
      dataStart = body
      dataLen = Math.min(size, buffer.length - body)
      break
    }
    offset = body + size + (size % 2)
  }
  if (!fmt || dataStart < 0 || dataLen < 2) throw new Error('音频缺少必要的 WAV 数据块')
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.sampleRate !== SR || fmt.bits !== 16) {
    throw new Error(`只支持 16 kHz 单声道 16bit PCM，当前为 ${fmt.sampleRate}Hz / ${fmt.channels} 声道 / ${fmt.bits}bit`)
  }
  const count = Math.floor(dataLen / 2)
  const samples = new Int16Array(count)
  for (let i = 0; i < count; i += 1) samples[i] = buffer.readInt16LE(dataStart + i * 2)
  return samples
}

function frameRms(samples, offset) {
  let sum = 0
  for (let i = 0; i < FRAME; i += 1) {
    const value = samples[offset + i] / 32768
    sum += value * value
  }
  return Math.sqrt(sum / FRAME)
}

function concatFrames(frames, count) {
  const out = new Int16Array(count * FRAME)
  for (let i = 0; i < count; i += 1) out.set(frames[i], i * FRAME)
  return out
}

/* 离线能量 VAD：按停顿把整段音频切成若干句，返回 [{ samples, startSample, endSample }] */
export function segmentSpeech(samples) {
  const totalFrames = Math.floor(samples.length / FRAME)
  if (totalFrames < MIN_UTTERANCE_FRAMES) return []
  const out = []
  let preRoll = []
  let chunks = []
  let speaking = false
  let onset = 0
  let silence = 0
  let noise = 0.004
  let utteranceStartFrame = 0

  const finalize = (trimFrames) => {
    const frames = chunks.length
    const trim = Math.min(Math.max(0, trimFrames), Math.max(0, frames - 3))
    const count = frames - trim
    if (count >= MIN_UTTERANCE_FRAMES) {
      const pcm = concatFrames(chunks, count)
      out.push({
        samples: pcm,
        startSample: utteranceStartFrame * FRAME,
        endSample: (utteranceStartFrame + count) * FRAME
      })
    }
    chunks = []
    speaking = false
    onset = 0
    silence = 0
  }

  for (let i = 0; i < totalFrames; i += 1) {
    const offset = i * FRAME
    const frame = samples.slice(offset, offset + FRAME)
    const rms = frameRms(samples, offset)
    if (!speaking) {
      preRoll.push(frame)
      if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift()
      /* 只在低能量帧更新底噪，避免把持续人声吃进噪声估计 */
      if (rms < Math.max(0.02, noise * 5)) {
        noise = Math.min(MAX_NOISE, Math.max(MIN_SILENCE_NOISE, noise * 0.97 + rms * 0.03))
      }
      const threshold = Math.min(0.06, Math.max(0.009, noise * 3.2))
      if (rms > threshold) onset += 1
      else onset = 0
      if (onset >= ONSET_FRAMES) {
        speaking = true
        chunks = preRoll.slice()
        preRoll = []
        utteranceStartFrame = i - (chunks.length - 1)
        onset = 0
        silence = 0
      }
      continue
    }

    chunks.push(frame)
    const continueThreshold = Math.min(0.06, Math.max(0.008, noise * 3.0)) * 0.62
    if (rms > continueThreshold) silence = 0
    else silence += 1

    if (silence >= END_SILENCE_FRAMES) {
      finalize(END_SILENCE_FRAMES)
      continue
    }
    if (chunks.length >= MAX_UTTERANCE_FRAMES) {
      finalize(0)
    }
  }
  if (speaking) finalize(Math.min(silence, MAX_UTTERANCE_FRAMES))

  /* 兜底：整段很短且不是纯静音时，至少送一次模型，避免阈值偏保守导致整段漏识别 */
  if (!out.length) {
    const seconds = samples.length / SR
    if (seconds >= 0.3 && seconds <= MAX_FALLBACK_SEC) {
      let sum = 0
      for (let i = 0; i < samples.length; i += 1) {
        const value = samples[i] / 32768
        sum += value * value
      }
      const rms = Math.sqrt(sum / samples.length)
      if (rms > 0.002) {
        out.push({ samples: samples.slice(), startSample: 0, endSample: samples.length })
      }
    }
  }
  return out
}

function cleanText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
}

/* 一句里出现多个句末标点时按字数比例拆成更细的片段，时间轴更好校对 */
function splitUtterance(text, startSec, endSec) {
  const duration = endSec - startSec
  if (duration < 2.5) return [{ text, start: startSec, end: endSec }]
  const parts = cleanText(text).match(/[^。！？!?…；;\n]+[。！？!?…；;\n]*/g) || []
  const pieces = parts.map((item) => item.trim()).filter(Boolean)
  if (pieces.length < 2) return [{ text, start: startSec, end: endSec }]
  const weights = pieces.map((item) => Math.max(1, item.replace(/\s+/g, '').length))
  const totalWeight = weights.reduce((sum, value) => sum + value, 0)
  const out = []
  let cursor = startSec
  pieces.forEach((piece, index) => {
    const isLast = index === pieces.length - 1
    const next = isLast ? endSec : cursor + (duration * weights[index]) / totalWeight
    out.push({ text: piece, start: round2(cursor), end: round2(Math.min(endSec, next)) })
    cursor = next
  })
  return out
}

/* 识别一段 16k WAV：返回 { segments: [{ text, start, end, confidence:null }], utterances, durationSec }
 * onProgress({ phase:'recognizing', percent, current, total }) 在每个 VAD 句子识别完后回调 */
export async function recognizePostAudio({ host, wavBuffer, vocabulary = [], onProgress = null }) {
  const samples = parseWav(wavBuffer)
  const durationSec = samples.length / SR
  const utterances = segmentSpeech(samples)
  const vocab = []
  const seen = new Set()
  for (const item of Array.isArray(vocabulary) ? vocabulary : []) {
    const text = String(item || '').trim().slice(0, 64)
    if (text && !seen.has(text)) {
      seen.add(text)
      vocab.push(text)
    }
    if (vocab.length >= 80) break
  }

  const segments = []
  for (let index = 0; index < utterances.length; index += 1) {
    const utterance = utterances[index]
    const seconds = utterance.samples.length / SR
    const pcm = Buffer.from(
      utterance.samples.buffer,
      utterance.samples.byteOffset,
      utterance.samples.byteLength
    ).toString('base64')
    const payload = { cmd: 'decode', pcm }
    if (vocab.length) payload.vocabulary = vocab
    const result = await host.run(payload, { timeoutMs: Math.max(120000, Math.round(seconds * 30000)) })
    if (!result || !result.ok) {
      throw new Error(`本地识别失败：${(result && result.error) || '未知错误'}`)
    }
    const text = cleanText(result.text)
    if (text) {
      const startSec = utterance.startSample / SR
      const endSec = utterance.endSample / SR
      splitUtterance(text, startSec, endSec).forEach((item) => {
        if (item.text && item.end > item.start) {
          segments.push({
            text: item.text,
            start: round2(item.start),
            end: round2(item.end),
            confidence: null
          })
        }
      })
    }
    if (typeof onProgress === 'function') {
      onProgress({
        phase: 'recognizing',
        percent: Math.round((Math.min(samples.length, utterance.endSample) / Math.max(1, samples.length)) * 1000) / 10,
        current: index + 1,
        total: utterances.length
      })
    }
  }
  if (typeof onProgress === 'function' && !utterances.length) {
    onProgress({ phase: 'recognizing', percent: 100, current: 0, total: 0 })
  }
  return { segments, utterances: utterances.length, durationSec }
}
