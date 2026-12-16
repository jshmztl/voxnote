/* 主进程 · 本地实时字幕
 * 用 Windows 自带的离线语音识别（System.Speech）识别本机麦克风，
 * 不依赖云端 ASR，也不需要额外模型文件；识别结果按行 JSON 回传渲染层。
 * 识别与 TRTC 采集共用同一支麦克风，Windows 共享模式下可以同时打开。
 */
import { spawn } from 'node:child_process'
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
