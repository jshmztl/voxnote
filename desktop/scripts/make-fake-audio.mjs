/**
 * 生成一段 440Hz 正弦波 wav，喂给 Chromium 的假麦克风。
 * Chromium 默认假设备输出静音，只有用 --use-file-for-fake-audio-capture 指定文件，
 * 才能验证"采集 → 编码 → 音量回调"整条链路真的在跑数据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const OUT_DIR = path.join(ROOT, 'assets')
const OUT_FILE = path.join(OUT_DIR, 'fake-mic-440hz.wav')

const SAMPLE_RATE = 48000
const SECONDS = 3
const FREQ = 440
const AMPLITUDE = 0.25

const samples = SAMPLE_RATE * SECONDS
const dataSize = samples * 2
const buffer = Buffer.alloc(44 + dataSize)

buffer.write('RIFF', 0)
buffer.writeUInt32LE(36 + dataSize, 4)
buffer.write('WAVE', 8)
buffer.write('fmt ', 12)
buffer.writeUInt32LE(16, 16)
buffer.writeUInt16LE(1, 20) // PCM
buffer.writeUInt16LE(1, 22) // mono
buffer.writeUInt32LE(SAMPLE_RATE, 24)
buffer.writeUInt32LE(SAMPLE_RATE * 2, 28)
buffer.writeUInt16LE(2, 32)
buffer.writeUInt16LE(16, 34)
buffer.write('data', 36)
buffer.writeUInt32LE(dataSize, 40)

const fadeSamples = Math.floor(SAMPLE_RATE * 0.02)
for (let i = 0; i < samples; i += 1) {
  const value = Math.sin((2 * Math.PI * FREQ * i) / SAMPLE_RATE) * AMPLITUDE
  let fade = 1
  if (i < fadeSamples) fade = i / fadeSamples
  if (i > samples - fadeSamples) fade = (samples - i) / fadeSamples
  buffer.writeInt16LE(Math.round(value * fade * 32767), 44 + i * 2)
}

fs.mkdirSync(OUT_DIR, { recursive: true })
fs.writeFileSync(OUT_FILE, buffer)
console.log(`[fake-audio] 已生成 ${path.relative(ROOT, OUT_FILE)}（${SECONDS}s ${FREQ}Hz）`)
