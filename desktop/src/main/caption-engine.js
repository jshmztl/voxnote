/* 主进程 · 会中实时字幕识别引擎（主持人端）
 * 输入：渲染层按参会者分轨采集的 16 kHz 单声道 PCM（Int16，每包约 320ms）。
 * 处理：每路独立能量 VAD 切句（自适应底噪 + 300ms 前摇），说话过程中滚动解码草稿
 *      （GPU 约 0.6s 一次 / CPU 约 1.05s 一次，至少新增 0.25s 音频才解），
 *      句末静音约 0.5s 或单句超过 12s 自动定稿；解码请求串行交给 asr-host。
 * 输出：onEvent 回调收到
 *      { type:'draft', pid, draftId, t, text, seq, durationSec }
 *      { type:'final', pid, draftId, t, text, durationSec, decodeMs }
 *      { type:'discard', pid, draftId }  （定稿为空或失败时让各端撤掉草稿）
 */
const SR = 16000
const FRAME = 320 // 20 ms
const PRE_ROLL_FRAMES = 15 // 开口前保留 300ms，避免吃掉首字
const ONSET_FRAMES = 3 // 连续 60ms 超阈值才算开口
const END_SILENCE_FRAMES = 26 // 520ms 静音算句末
const MAX_UTTERANCE_FRAMES = 600 // 单句最长 12s，超长强制定稿
const MIN_UTTERANCE_FRAMES = 12 // 240ms 以下当作杂音丢弃
const MIN_PARTIAL_AUDIO_MS = 500 // 至少说满 0.5s 才出第一版草稿
const MIN_NEW_AUDIO_SAMPLES = Math.round(SR * 0.25) // 每次草稿至少要有 0.25s 新音频

function normalizeVocabulary(list) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    const text = String(item || '').trim().slice(0, 64)
    if (text && !seen.has(text)) {
      seen.add(text)
      out.push(text)
    }
    if (out.length >= 80) break
  }
  return out
}

function toInt16(pcm) {
  if (pcm instanceof Int16Array) return pcm
  if (Buffer.isBuffer(pcm)) return new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2))
  if (pcm instanceof ArrayBuffer) return new Int16Array(pcm)
  if (ArrayBuffer.isView(pcm)) return new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2))
  return new Int16Array(0)
}

function frameRms(frame) {
  let sum = 0
  for (let i = 0; i < frame.length; i += 1) {
    const value = frame[i] / 32768
    sum += value * value
  }
  return Math.sqrt(sum / Math.max(1, frame.length))
}

function concatFrames(chunks, count) {
  const total = count * FRAME
  const out = new Int16Array(total)
  for (let i = 0; i < count; i += 1) out.set(chunks[i], i * FRAME)
  return out
}

function cleanText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function round1(value) {
  return Math.round(Number(value || 0) * 10) / 10
}

export class CaptionEngine {
  constructor({ host, onEvent, vocabulary = [], onLog = null }) {
    this.host = host
    this.onEvent = onEvent || (() => {})
    this.onLog = onLog || (() => {})
    this.vocabulary = normalizeVocabulary(vocabulary)
    const backend = String((host && host.ready && host.ready.backend) || '')
    this.gpu = backend !== '' && backend !== 'cpu' && backend !== 'accel' && backend !== 'auto'
    this.intervalMs = this.gpu ? 600 : 1050
    this.states = new Map()
    this.pendingPartials = new Map() // pid -> 最新一版草稿任务（覆盖同一路未执行的旧草稿）
    this.finalQueue = []
    this.busy = false
    this.stopped = false
    this.seq = 0
  }

  stateFor(pid) {
    let state = this.states.get(pid)
    if (!state) {
      state = {
        preRoll: [],
        chunks: [],
        samples: 0,
        speaking: false,
        onset: 0,
        silence: 0,
        noise: 0.004,
        draftId: '',
        draftSeq: 0,
        lastEmittedText: '',
        startT: 0,
        lastPartialAt: 0,
        lastDecodedSamples: 0,
        partialInFlight: false
      }
      this.states.set(pid, state)
    }
    return state
  }

  /* 渲染层分轨音频入口：pid 为 TRTC userId，tEnd 为该包末尾对应的会议进行秒数 */
  ingest(pid, tEnd, rawPcm) {
    if (this.stopped || !pid) return
    const pcm = toInt16(rawPcm)
    if (!pcm.length) return
    const state = this.stateFor(String(pid))
    const chunkDuration = pcm.length / SR
    const tStart = Math.max(0, (Number(tEnd) || 0) - chunkDuration)
    let offset = 0
    while (offset + FRAME <= pcm.length) {
      const frame = pcm.slice(offset, offset + FRAME)
      const frameEnd = tStart + (offset + FRAME) / SR
      this.processFrame(String(pid), state, frame, frameEnd)
      offset += FRAME
    }
  }

  processFrame(pid, state, frame, frameEnd) {
    const rms = frameRms(frame)
    if (!state.speaking) {
      state.preRoll.push(frame)
      if (state.preRoll.length > PRE_ROLL_FRAMES) state.preRoll.shift()
      /* 只在低能量帧更新底噪，避免把持续人声吃进噪声估计 */
      if (rms < Math.max(0.02, state.noise * 5)) {
        state.noise = Math.min(0.04, Math.max(0.0008, state.noise * 0.97 + rms * 0.03))
      }
      const threshold = Math.min(0.06, Math.max(0.009, state.noise * 3.2))
      if (rms > threshold) state.onset += 1
      else state.onset = 0
      if (state.onset >= ONSET_FRAMES) {
        state.speaking = true
        state.chunks = state.preRoll.slice()
        state.samples = state.chunks.length * FRAME
        state.preRoll = []
        state.onset = 0
        state.silence = 0
        this.seq += 1
        state.draftId = `d${Date.now().toString(36)}${this.seq.toString(36)}`
        state.draftSeq = 0
        state.lastEmittedText = ''
        state.startT = Math.max(0, frameEnd - (state.chunks.length * FRAME) / SR)
        state.lastPartialAt = Date.now()
        state.lastDecodedSamples = 0
        state.partialInFlight = false
      }
      return
    }

    state.chunks.push(frame)
    state.samples += FRAME
    const continueThreshold = Math.min(0.06, Math.max(0.008, state.noise * 3.0)) * 0.62
    if (rms > continueThreshold) state.silence = 0
    else state.silence += 1

    const frames = state.chunks.length
    if (state.silence >= END_SILENCE_FRAMES) {
      this.finalize(pid, state, END_SILENCE_FRAMES)
      return
    }
    if (frames >= MAX_UTTERANCE_FRAMES) {
      this.finalize(pid, state, 0)
      return
    }
    const audioMs = (state.samples / SR) * 1000
    if (
      audioMs >= MIN_PARTIAL_AUDIO_MS &&
      !state.partialInFlight &&
      Date.now() - state.lastPartialAt >= this.intervalMs &&
      state.samples - state.lastDecodedSamples >= MIN_NEW_AUDIO_SAMPLES
    ) {
      this.schedulePartial(pid, state)
    }
  }

  /* 取当前句 PCM（去掉尾部静音帧，至少保留 3 帧） */
  snapshot(state) {
    const frames = state.chunks.length
    const trim = Math.min(Math.max(0, state.silence), Math.max(0, frames - 3))
    const count = frames - trim
    return { pcm: concatFrames(state.chunks, count), durationSec: (count * FRAME) / SR }
  }

  schedulePartial(pid, state) {
    state.lastPartialAt = Date.now()
    state.lastDecodedSamples = state.samples
    state.partialInFlight = true
    state.draftSeq += 1
    const { pcm, durationSec } = this.snapshot(state)
    const job = {
      kind: 'partial',
      pid,
      draftId: state.draftId,
      t: state.startT,
      seq: state.draftSeq,
      pcm,
      durationSec
    }
    /* 同一路未执行的旧草稿直接被新版覆盖，避免队列积压 */
    this.pendingPartials.set(pid, job)
    this.pump()
  }

  finalize(pid, state, trimTailFrames) {
    const draftId = state.draftId
    const t = state.startT
    state.speaking = false
    state.preRoll = []
    state.onset = 0
    state.draftId = ''
    state.partialInFlight = false
    this.pendingPartials.delete(pid)
    const frames = state.chunks.length
    const trim = Math.min(trimTailFrames, Math.max(0, frames - 3))
    const count = frames - trim
    const pcm = count > 0 ? concatFrames(state.chunks, count) : new Int16Array(0)
    state.chunks = []
    state.samples = 0
    state.silence = 0
    if (!draftId || count < MIN_UTTERANCE_FRAMES) {
      if (draftId) this.onEvent({ type: 'discard', pid, draftId })
      return
    }
    const job = {
      kind: 'final',
      pid,
      draftId,
      t,
      seq: (this.seq += 1),
      pcm,
      durationSec: (count * FRAME) / SR
    }
    this.finalQueue.push(job)
    this.pump()
  }

  nextJob() {
    if (this.finalQueue.length) return this.finalQueue.shift()
    if (this.pendingPartials.size) {
      const [pid, job] = this.pendingPartials.entries().next().value
      this.pendingPartials.delete(pid)
      return job
    }
    return null
  }

  pump() {
    if (this.busy || this.stopped) return
    const job = this.nextJob()
    if (!job) return
    this.busy = true
    const payload = {
      cmd: 'decode',
      pcm: Buffer.from(job.pcm.buffer, job.pcm.byteOffset, job.pcm.byteLength).toString('base64')
    }
    if (this.vocabulary.length) payload.vocabulary = this.vocabulary
    this.host
      .run(payload)
      .then((result) => this.handleResult(job, result))
      .catch((e) => this.handleResult(job, { ok: false, error: (e && e.message) || '识别引擎不可用' }))
      .finally(() => {
        this.busy = false
        if (!this.stopped) this.pump()
      })
  }

  handleResult(job, result) {
    if (this.stopped) return
    const state = this.states.get(job.pid)
    if (job.kind === 'partial') {
      if (state) state.partialInFlight = false
      if (!result || !result.ok) return
      if (!state || !state.speaking || state.draftId !== job.draftId) return
      const text = cleanText(result.text)
      if (!text || text === state.lastEmittedText) return
      state.lastEmittedText = text
      this.onEvent({
        type: 'draft',
        pid: job.pid,
        draftId: job.draftId,
        t: round1(job.t),
        text,
        seq: job.seq,
        durationSec: Math.round(job.durationSec * 100) / 100
      })
      return
    }
    /* final */
    if (!result || !result.ok) {
      this.onLog(`[caption] final decode failed pid=${job.pid}: ${(result && result.error) || 'unknown'}`)
      this.onEvent({ type: 'discard', pid: job.pid, draftId: job.draftId })
      return
    }
    const text = cleanText(result.text)
    if (!text) {
      this.onEvent({ type: 'discard', pid: job.pid, draftId: job.draftId })
      return
    }
    this.onEvent({
      type: 'final',
      pid: job.pid,
      draftId: job.draftId,
      t: round1(job.t),
      text,
      durationSec: Math.round(job.durationSec * 100) / 100,
      decodeMs: result.ms || 0
    })
  }

  /* 停字幕/离会时把正在说的句子立刻定稿，并等队列跑完（最多 timeoutMs） */
  async flushAndWait(timeoutMs = 4000) {
    for (const [pid, state] of this.states) {
      if (state.speaking) this.finalize(pid, state, 0)
      else if (state.draftId) {
        const draftId = state.draftId
        state.draftId = ''
        this.onEvent({ type: 'discard', pid, draftId })
      }
    }
    const deadline = Date.now() + timeoutMs
    while ((this.busy || this.finalQueue.length || this.pendingPartials.size) && Date.now() < deadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 30))
    }
  }

  stop() {
    this.stopped = true
    this.finalQueue = []
    this.pendingPartials.clear()
    this.states.clear()
  }
}
