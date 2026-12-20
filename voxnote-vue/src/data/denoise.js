/* 本地 WASM 降噪链路（零成本，不依赖 TRTC 付费 AI 降噪）
 * 输入流 → AudioContext(48 kHz) → AudioWorklet(GTCRN / RNNoise) → MediaStreamDestination
 * 处理后的音轨交给 TRTC 发布，同时给主持人分轨录音使用，音画与文字稿保持同一路声音。
 */
import { GtcrnWorkletNode, RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor'
import gtcrnWorkletUrl from '@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url'
import gtcrnWasmUrl from '@sapphi-red/web-noise-suppressor/gtcrn.wasm?url'
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'

export const DENOISE_MODES = ['off', 'standard', 'enhanced']

export const DENOISE_LABELS = {
  off: '关闭',
  standard: '标准降噪',
  enhanced: '增强降噪'
}

/* 老版本只存 enhanceDenoise 布尔值，这里统一迁移成三档 */
export function normalizeDenoiseMode(settings) {
  const cfg = settings || {}
  const raw = cfg.denoiseMode || (cfg.enhanceDenoise ? 'enhanced' : 'standard')
  return DENOISE_MODES.includes(raw) ? raw : 'standard'
}

/* worklet 与 wasm 都按 URL 加载一次，多个 AudioContext 之间共享 wasm 二进制 */
const binaryCache = new Map()
const moduleCache = new WeakMap()

function absoluteUrl(url) {
  try {
    return new URL(url, document.baseURI).href
  } catch (e) {
    return url
  }
}

function fetchBinary(url) {
  const key = absoluteUrl(url)
  if (!binaryCache.has(key)) {
    binaryCache.set(
      key,
      fetch(key)
        .then((res) => {
          if (!res.ok) throw new Error(`降噪模型加载失败：${res.status}`)
          return res.arrayBuffer()
        })
        .catch((err) => {
          binaryCache.delete(key)
          throw err
        })
    )
  }
  return binaryCache.get(key)
}

/* AudioWorklet.addModule 对自定义协议（Electron 的 app://、file://）不总是友好，
 * 统一先取回脚本再用 Blob URL 注册，跨协议也能用 */
async function addWorklet(ctx, url) {
  let loaded = moduleCache.get(ctx)
  if (!loaded) {
    loaded = new Set()
    moduleCache.set(ctx, loaded)
  }
  const key = absoluteUrl(url)
  if (loaded.has(key)) return
  const res = await fetch(key)
  if (!res.ok) throw new Error(`降噪处理器加载失败：${res.status}`)
  const code = await res.text()
  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    await ctx.audioWorklet.addModule(blobUrl)
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
  loaded.add(key)
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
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

/* GTCRN 是轻量神经网络，48 kHz 输入由 worklet 内部处理；
 * 初始化失败（wasm 不支持、驱动异常等）自动回退 RNNoise。 */
async function buildChain(ctx, sourceStream) {
  const source = ctx.createMediaStreamSource(sourceStream)
  let node = null
  let engine = 'gtcrn'

  try {
    await addWorklet(ctx, gtcrnWorkletUrl)
    const wasmBinary = await fetchBinary(gtcrnWasmUrl)
    node = new GtcrnWorkletNode(ctx, { maxChannels: 1, wasmBinary })
  } catch (e) {
    engine = 'rnnoise'
    await addWorklet(ctx, rnnoiseWorkletUrl)
    const wasmBinary = await fetchBinary(rnnoiseWasmUrl)
    node = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary })
  }

  /* 输出强制单声道：GTCRN/RNNoise worklet 只处理第 0 声道，输入若是立体声（部分立体声麦克风），
   * 输出会变成「左声道有人声、右声道静音」，对方听起来就是只有左耳有声。
   * 这里把 worklet 输出拆开只取第 0 声道，再合并成 1 声道送进单声道 destination。 */
  const splitter = ctx.createChannelSplitter(2)
  const merger = ctx.createChannelMerger(1)
  const dest = ctx.createMediaStreamDestination()
  dest.channelCount = 1
  dest.channelCountMode = 'explicit'
  source.connect(node)
  node.connect(splitter)
  splitter.connect(merger, 0, 0)
  merger.connect(dest)
  /* worklet 的 wasm 初始化是异步的，前几帧会被吞掉；等它准备好再交付，
   * 避免刚入会的第一句话被吃掉。 */
  await wait(120)

  return { source, node, splitter, merger, dest, engine }
}

/**
 * 给任意音频流套一层本地增强降噪（麦克风、远端流都可复用）。
 * @param {MediaStream} sourceStream
 */
export async function createEnhancedChain(sourceStream) {
  const Ctx = window.AudioContext || window.webkitAudioContext
  const ctx = new Ctx({ sampleRate: 48000 })
  try {
    if (ctx.state === 'suspended') await ctx.resume()
    if (Math.round(ctx.sampleRate) !== 48000) {
      throw new Error(`当前声卡只支持 ${ctx.sampleRate} Hz，增强降噪需要 48 kHz`)
    }
    const chain = await buildChain(ctx, sourceStream)
    let destroyed = false
    return {
      stream: chain.dest.stream,
      engine: chain.engine,
      sampleRate: ctx.sampleRate,
      async destroy() {
        if (destroyed) return
        destroyed = true
        try {
          chain.source.disconnect()
        } catch (e) {
          /* 已断开 */
        }
        try {
          chain.node.disconnect()
        } catch (e) {
          /* 已断开 */
        }
        try {
          if (chain.node.destroy) chain.node.destroy()
        } catch (e) {
          /* worklet 已销毁 */
        }
        try {
          chain.splitter.disconnect()
        } catch (e) {
          /* 已断开 */
        }
        try {
          chain.merger.disconnect()
        } catch (e) {
          /* 已断开 */
        }
        try {
          chain.dest.disconnect()
        } catch (e) {
          /* 已断开 */
        }
        stopStream(chain.dest.stream)
        try {
          await ctx.close()
        } catch (e) {
          /* 已关闭 */
        }
      }
    }
  } catch (err) {
    try {
      await ctx.close()
    } catch (e) {
      /* 已关闭 */
    }
    throw err
  }
}

/**
 * 采集麦克风并做本地增强降噪。
 * @param {{ deviceId?: string }} options
 */
export async function createEnhancedMic({ deviceId } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前环境不支持麦克风采集')
  }
  const exact = deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined
  /* 增强降噪自己做，关掉浏览器自带的噪声抑制避免双重处理；
   * 回声消除与自动增益仍交给 3A，自定义音轨不会经过 TRTC 的音频处理。 */
  const rawStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      deviceId: exact,
      echoCancellation: true,
      autoGainControl: true,
      noiseSuppression: false
    }
  })

  const rawTrack = rawStream.getAudioTracks()[0]
  const rawSettings = rawTrack && rawTrack.getSettings ? rawTrack.getSettings() : {}

  try {
    const chain = await createEnhancedChain(rawStream)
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
