/* 主进程 · 本地实时字幕
 * 用 Windows 自带的离线语音识别（System.Speech）识别本机麦克风，
 * 不依赖云端 ASR，也不需要额外模型文件；识别结果按行 JSON 回传渲染层。
 * 识别与 TRTC 采集共用同一支麦克风，Windows 共享模式下可以同时打开。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { getMainWindow } from './window.js'

let child = null
let buffer = ''

/* 同步循环逐句识别：Recognize() 阻塞到识别出一句，静音时继续等下一句 */
const SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine ([System.Globalization.CultureInfo]'zh-CN')
$engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$engine.SetInputToDefaultAudioDevice()
while ($true) {
  try { $result = $engine.Recognize() } catch { break }
  if ($result) {
    $payload = @{ text = $result.Text; confidence = [math]::Round($result.Confidence, 3); ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($payload)
  }
}
`

function emit(payload) {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return
  win.webContents.send('captions:result', payload)
}

export function isSpeechSupported() {
  return process.platform === 'win32'
}

export function startSpeechRecognition() {
  if (!isSpeechSupported()) throw new Error('当前系统不支持本地语音识别')
  stopSpeechRecognition()

  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64')
  child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  buffer = ''

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    lines.forEach((line) => {
      if (!line.trim()) return
      try {
        const data = JSON.parse(line)
        if (data && data.text) emit(data)
      } catch (e) {
        /* 非 JSON 行（引擎提示）忽略 */
      }
    })
  })

  child.on('exit', () => {
    child = null
  })
  child.on('error', () => {
    child = null
  })

  return true
}

export function stopSpeechRecognition() {
  if (!child) return false
  const current = child
  child = null
  try {
    current.kill()
  } catch (e) {
    /* 进程已退出时忽略 */
  }
  return true
}

/* 会后识别：把一段 16 kHz 单声道 WAV 交给同一个离线引擎逐句识别，
 * 每句带上在音频里的起止秒数，供时间轴对齐会议时间 */
const FILE_SCRIPT = (path) => `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine ([System.Globalization.CultureInfo]'zh-CN')
$engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$engine.SetInputToWaveFile('${path}')
while ($true) {
  try { $result = $engine.Recognize() } catch { break }
  if ($result -eq $null) { break }
  $audio = $result.Audio
  $start = 0.0
  $dur = 0.0
  if ($audio -ne $null) {
    $start = $audio.AudioPosition.TotalSeconds
    $dur = $audio.Duration.TotalSeconds
  }
  @{
    text = $result.Text
    confidence = [math]::Round($result.Confidence, 3)
    start = [math]::Round($start, 2)
    end = [math]::Round($start + $dur, 2)
  } | ConvertTo-Json -Compress
}
$engine.Dispose()
`

/* 识别一个 WAV：写入临时文件 → 跑离线引擎 → 删除临时文件，返回逐句结果 */
export function recognizeWaveFile(buffer, { sampleRate = 16000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    if (!isSpeechSupported()) {
      reject(new Error('当前系统不支持本地语音识别'))
      return
    }
    /* 渲染层传过来的是 ArrayBuffer，IPC 克隆后没有 length，先统一成 Buffer */
    const content = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
    if (!content.length) {
      reject(new Error('没有可识别的音频'))
      return
    }

    const dir = join(tmpdir(), 'voxnote-asr')
    mkdirSync(dir, { recursive: true })
    const filePath = join(dir, `${randomUUID()}.wav`)
    writeFileSync(filePath, content)

    /* 语速按实时 3 倍估算超时，避免引擎卡死拖住 worker */
    const seconds = content.length / (sampleRate * 2)
    const timeoutMs = Math.min(30 * 60 * 1000, Math.ceil(seconds * 3000) + 60000)
    const encoded = Buffer.from(FILE_SCRIPT(filePath.replace(/'/g, "''")), 'utf16le').toString('base64')
    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )

    let stdout = ''
    let stderr = ''
    let settled = false
    let timer = null

    const finish = (err, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      rmSync(filePath, { force: true })
      if (err) reject(err)
      else resolvePromise(value)
    }

    timer = setTimeout(() => {
      try {
        proc.kill()
      } catch (e) {
        /* 已退出 */
      }
      finish(new Error('识别超时'))
    }, timeoutMs)

    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    proc.on('error', (err) => finish(err))
    proc.on('exit', (code) => {
      if (settled) return
      const segments = []
      stdout.split(/\r?\n/).forEach((line) => {
        if (!line.trim()) return
        try {
          const data = JSON.parse(line)
          if (data && data.text) segments.push(data)
        } catch (e) {
          /* 引擎提示行不是 JSON，忽略 */
        }
      })
      /* 静音片段本来就可能一句都识别不出来，只有进程异常退出才算失败 */
      if (!segments.length && code !== 0) {
        const reason = stderr.trim().split(/\r?\n/)[0]
        finish(new Error(`识别引擎未返回结果${reason ? `：${reason}` : ''}`))
        return
      }
      finish(null, { segments })
    })
  })
}
