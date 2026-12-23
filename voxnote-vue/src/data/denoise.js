/* 本地 WASM 降噪链路（零成本，不依赖 TRTC 付费 AI 降噪）
 * 输入流 → AudioContext(48 kHz) → AudioWorklet(DeepFilterNet3) → MediaStreamDestination
 * 处理后的音轨交给 TRTC 发布，同时给主持人分轨录音使用，音画与文字稿保持同一路声音。
 *
 * 增强档统一使用 DeepFilterNet3（48 kHz 全带宽，保留到 24 kHz，带后置自动增益）；
 * 不再内置 GTCRN / RNNoise 回退链：初始化失败或算力不足时由上层回退到标准降噪。
 */
import {
  createDeepFilterNetAudioWorklet,
  DEEPFILTERNET_SAMPLE_RATE
} from '@workadventure/noise-suppression/deepfilternet'

export const DENOISE_MODES = ['off', 'standard', 'enhanced']

export const DENOISE_LABELS = {
  off: '关闭',
  standard: '标准降噪',
  enhanced: '增强降噪'
}

const ENGINE_LABELS = {
  deepfilternet3: 'DeepFilterNet3'
}

/* 对外展示用的引擎名，避免直接把内部标识符大写展示出来 */
export function engineLabel(engine) {
  if (!engine) return ''
  return ENGINE_LABELS[engine] || String(engine).toUpperCase()
}

/* DeepFilterNet3 参数：
 * - 说话期间最多衰减 25 dB，避免 100 dB 那种断崖式静音和金属感；
 * - 停顿门限再压到 45 dB，抵消键盘鼠标等残留噪声；
 * - minSpeechFrames=2 让短促敲击不误开门限，lookahead=3 保住首音节起音；
 * - postGain 替代采集端 AGC，只稳人声电平、不把底噪一起抬进模型。 */
const DEEP_FILTER_OPTIONS = {
  speechAttenuationDb: 25,
  pauseAttenuationDb: 45,
  pauseGateLookaheadFrames: 3,
  minSpeechFrames: 2,
  postGain: true,
  maxLoad: 0.75
}

/* 老版本只存 enhanceDenoise 布尔值，这里统一迁移成三档 */
export function normalizeDenoiseMode(settings) {
  const cfg = settings || {}
  const raw = cfg.denoiseMode || (cfg.enhanceDenoise ? 'enhanced' : 'standard')
  return DENOISE_MODES.includes(raw) ? raw : 'standard'
}

function stopStream(stream) {
  if (!stream) return
  stream.getTracks().forEach((track) => {
    try {
      track.stop()
    } catch (e) {
      /* 已结束时忽略 */
    }
  })
}

/**
 * 给任意音频流套一层本地增强降噪（DeepFilterNet3）。
 * @param {MediaStream} sourceStream
 * @param {{ onOverload?: (load: number) => void }} [options]
 */
export async function createEnhancedChain(sourceStream, options = {}) {
  const Ctx = window.AudioContext || window.webkitAudioContext
  const ctx = new Ctx({ sampleRate: 48000 })
  let worklet = null
  let source = null
  try {
    if (ctx.state === 'suspended') await ctx.resume()
    if (Math.round(ctx.sampleRate) !== DEEPFILTERNET_SAMPLE_RATE) {
      throw new Error(`当前声卡只支持 ${ctx.sampleRate} Hz，增强降噪需要 48 kHz`)
    }
    source = ctx.createMediaStreamSource(sourceStream)
    worklet = await createDeepFilterNetAudioWorklet(ctx, {
      ...DEEP_FILTER_OPTIONS,
      onOverload: (load) => {
        console.warn(`[denoise] DeepFilterNet3 负载偏高：${Math.round(load * 100)}%`)
        if (typeof options.onOverload === 'function') {
          try {
            options.onOverload(load)
          } catch (e) {
            /* 回调异常不影响音频链路 */
          }
        }
      }
    })
    const dest = ctx.createMediaStreamDestination()
    dest.channelCount = 1
    dest.channelCountMode = 'explicit'
    source.connect(worklet.node)
    worklet.node.connect(dest)
    await worklet.ready
    if (!dest.stream.getAudioTracks()[0]) {
      throw new Error('AI 降噪未生成音频轨道')
    }

    let destroyed = false
    const safe = (fn) => {
      try {
        fn()
      } catch (e) {
        /* 节点已断开或释放 */
      }
    }
    return {
      stream: dest.stream,
      engine: 'deepfilternet3',
      sampleRate: ctx.sampleRate,
      async destroy() {
        if (destroyed) return
        destroyed = true
        safe(() => worklet.dispose())
        safe(() => source.disconnect())
        safe(() => worklet.node.disconnect())
        safe(() => dest.disconnect())
        stopStream(dest.stream)
        try {
          await ctx.close()
        } catch (e) {
          /* 已关闭 */
        }
      }
    }
  } catch (err) {
    try {
      if (worklet) worklet.dispose()
    } catch (e) {
      /* 已释放 */
    }
    try {
      if (source) source.disconnect()
    } catch (e) {
      /* 已断开 */
    }
    try {
      await ctx.close()
    } catch (e) {
      /* 已关闭 */
    }
    throw err
  }
}

/**
 * 采集麦克风并做本地增强降噪（DeepFilterNet3）。
 * @param {{ deviceId?: string, onOverload?: (load: number) => void }} [options]
 */
export async function createEnhancedMic({ deviceId, onOverload } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前环境不支持麦克风采集')
  }
  const exact = deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined
  /* 增强降噪自己做，关掉浏览器自带的噪声抑制避免双重处理；
   * 回声消除保留在采集端，自动增益改用 DeepFilterNet3 的 postGain，
   * 避免前置 AGC 把底噪一起抬上来再被模型压掉，导致人声电平偏低。 */
  const rawStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      deviceId: exact,
      echoCancellation: true,
      autoGainControl: false,
      noiseSuppression: false
    }
  })

  const rawTrack = rawStream.getAudioTracks()[0]
  const rawSettings = rawTrack && rawTrack.getSettings ? rawTrack.getSettings() : {}

  try {
    const chain = await createEnhancedChain(rawStream, { onOverload })
    return {
      stream: chain.stream,
      engine: chain.engine,
      sampleRate: chain.sampleRate,
      /* 原始麦克风的设备信息（采样率、通道数、回声消除）供设备检测页展示 */
      settings: rawSettings,
      async destroy() {
        await chain.destroy()
        stopStream(rawStream)
      }
    }
  } catch (err) {
    stopStream(rawStream)
    throw err
  }
}
