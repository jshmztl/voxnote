/* 主进程 · 语音识别模型文件管理（Qwen3-ASR-0.6B GGUF，用户自行下载后导入）
 * 应用内不再下载模型：界面展示官方 / 国内下载地址，用户用浏览器下载后点「选择模型文件」导入
 * （支持单文件 .gguf，也支持整包 .zip —— 会自动取出里面的 Qwen3-ASR-0.6B-Q8_0.gguf），
 * 校验文件大小与 SHA-256 后放到 userData/models/asr/qwen3-asr-0.6b/；可随时删除，删除后实时字幕不可用。
 * 推理运行时（asr-host.exe + transcribe.cpp DLL + warmup.pcm，约 55MB）随安装包一起分发，用户只需准备 GGUF 一个文件。 */
import { app, BrowserWindow } from 'electron'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const ASR_MODEL = {
  id: 'qwen3-asr-0.6b',
  displayName: 'Qwen3-ASR-0.6B',
  dirName: 'qwen3-asr-0.6b',
  fileName: 'Qwen3-ASR-0.6B-Q8_0.gguf',
  /* handy-computer/Qwen3-ASR-0.6B-gguf 的 Q8_0（transcribe.cpp 专用转换格式，不能换成 llama.cpp 版 GGUF） */
  sizeBytes: 850423456,
  sha256: 'f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8',
  /* 给用户自行下载的地址（按推荐顺序）：应用内不发起下载，复制到浏览器下载后回来导入 */
  sources: [
    {
      id: 'cloudflare',
      label: '国内加速（Cloudflare 代理 · 完整包 zip）',
      url: 'https://dl.jshmztl.de5.net/jshmztl/voxnote/releases/download/asr-model-qwen3-0.6b-v1/voxnote-asr-qwen3-0.6b-q8-v1.zip',
      hint: '浏览器打开下载，下载好的 zip 可直接导入（包内含模型与运行时，应用只取其中的 GGUF）'
    },
    {
      id: 'hf-mirror',
      label: '国内镜像（hf-mirror · 单文件 GGUF）',
      url: 'https://hf-mirror.com/handy-computer/Qwen3-ASR-0.6B-gguf/resolve/main/Qwen3-ASR-0.6B-Q8_0.gguf'
    },
    {
      id: 'huggingface',
      label: '官方源（HuggingFace · 单文件 GGUF）',
      url: 'https://huggingface.co/handy-computer/Qwen3-ASR-0.6B-gguf/resolve/main/Qwen3-ASR-0.6B-Q8_0.gguf'
    }
  ]
}

/* 推理运行时目录：打包后在 resources/asr-runtime（electron-builder extraResources），
 * 开发态（含 electron . 启动，Electron 45 下 app.isPackaged 不可靠）在源码 desktop/resources/asr-runtime */
export function runtimeDir() {
  const dev = process.defaultApp === true || !app.isPackaged
  return dev ? join(__dirname, '../../resources/asr-runtime') : join(process.resourcesPath, 'asr-runtime')
}

function modelRoot() {
  return join(app.getPath('userData'), 'models', 'asr')
}

export function modelDir() {
  return join(modelRoot(), ASR_MODEL.dirName)
}

export function modelFilePath() {
  return join(modelDir(), ASR_MODEL.fileName)
}

/* 是否已安装：模型文件存在且大小与官方 Q8_0 完全一致 */
export function isModelInstalled() {
  try {
    return existsSync(modelFilePath()) && statSync(modelFilePath()).size === ASR_MODEL.sizeBytes
  } catch {
    return false
  }
}

let job = null

function broadcast(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    } catch {
      /* 窗口关闭后忽略 */
    }
  }
}

function emitProgress(payload) {
  broadcast('asrModel:progress', payload)
}

export function modelStatus() {
  const installed = isModelInstalled()
  return {
    id: ASR_MODEL.id,
    displayName: ASR_MODEL.displayName,
    installed,
    importing: Boolean(job),
    phase: job ? job.phase : '',
    sizeBytes: ASR_MODEL.sizeBytes,
    sha256: ASR_MODEL.sha256,
    fileName: ASR_MODEL.fileName,
    path: modelFilePath(),
    sources: ASR_MODEL.sources,
    error: job && job.phase === 'failed' ? job.error : ''
  }
}

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolvePromise(hash.digest('hex')))
  })
}

function formatSize(bytes) {
  return `${(Number(bytes) / 1024 / 1024).toFixed(1)} MB`
}

function findModelFile(dir, depth = 0) {
  if (depth > 3) return ''
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return ''
  }
  /* 优先精确匹配官方文件名，其次任意 .gguf */
  for (const entry of entries) {
    if (entry.isFile() && entry.name === ASR_MODEL.fileName) return join(dir, entry.name)
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf')) return join(dir, entry.name)
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findModelFile(join(dir, entry.name), depth + 1)
      if (found) return found
    }
  }
  return ''
}

/* 解压整包 zip 到临时目录：优先 Windows 自带 tar.exe（bsdtar，约 1 秒），失败退回 PowerShell Expand-Archive */
async function extractZip(zipPath, targetDir) {
  const tarExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  let tarFailed = false
  if (existsSync(tarExe)) {
    try {
      await execFileAsync(tarExe, ['-xf', zipPath, '-C', targetDir], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
    } catch (e) {
      tarFailed = true
    }
  } else {
    tarFailed = true
  }
  if (!tarFailed && findModelFile(targetDir)) return
  /* PowerShell 兜底；路径里的单引号转义成两个单引号 */
  const quote = (value) => String(value).replace(/'/g, "''")
  const script = `Expand-Archive -LiteralPath '${quote(zipPath)}' -DestinationPath '${quote(targetDir)}' -Force`
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  )
}

/* 导入用户自行下载的模型文件（.gguf 单文件，或含模型的整包 .zip）：
 * 1) zip 先解压到临时目录并找到 GGUF；2) 校验大小；3) 带进度复制到模型目录；4) 校验 SHA-256 后原子替换；5) 写安装标记。
 * 进度通过 asrModel:progress 广播（phase: preparing/extracting/importing/verifying/done/failed）。 */
export async function importModelFile(filePath) {
  if (job) throw new Error('正在导入模型，请稍候')
  const ext = extname(String(filePath || '')).toLowerCase()
  if (!['.gguf', '.zip'].includes(ext)) throw new Error('请选择 .gguf 模型文件，或包含模型的整包 .zip')
  if (!existsSync(filePath)) throw new Error('找不到所选文件')

  job = { phase: 'preparing', error: '' }
  const tempDir = join(tmpdir(), `voxnote-asr-import-${Date.now()}`)
  const target = modelFilePath()
  const tempTarget = `${target}.importing`
  let createdTempDir = false
  try {
    let source = filePath
    if (ext === '.zip') {
      job.phase = 'extracting'
      emitProgress({ phase: 'extracting', percent: 0 })
      mkdirSync(tempDir, { recursive: true })
      createdTempDir = true
      await extractZip(filePath, tempDir)
      source = findModelFile(tempDir)
      if (!source) throw new Error(`压缩包里没有找到模型文件（${ASR_MODEL.fileName}）`)
    }

    /* 先校验大小，避免把下载不完整或选错的文件复制进来 */
    const sourceSize = statSync(source).size
    if (sourceSize !== ASR_MODEL.sizeBytes) {
      throw new Error(
        `模型文件大小不正确：应为 ${formatSize(ASR_MODEL.sizeBytes)}（${ASR_MODEL.sizeBytes} 字节），当前 ${formatSize(sourceSize)}，请确认已完整下载 Qwen3-ASR-0.6B-Q8_0.gguf`
      )
    }

    mkdirSync(modelDir(), { recursive: true })
    job.phase = 'importing'
    const total = ASR_MODEL.sizeBytes
    const startedAt = Date.now()
    let loaded = 0
    let lastReport = 0
    emitProgress({ phase: 'importing', loaded: 0, total, percent: 0, speed: 0 })
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        loaded += chunk.length
        const now = Date.now()
        if (now - lastReport >= 200 || loaded >= total) {
          lastReport = now
          const elapsed = Math.max(0.2, (now - startedAt) / 1000)
          emitProgress({
            phase: 'importing',
            loaded,
            total,
            percent: Math.min(100, Math.round((loaded / total) * 1000) / 10),
            speed: loaded / elapsed
          })
        }
        callback(null, chunk)
      }
    })
    try {
      await pipeline(createReadStream(source), counter, createWriteStream(tempTarget))
    } catch (e) {
      rmSync(tempTarget, { force: true })
      throw new Error(`写入模型文件失败：${(e && e.message) || e}`)
    }

    /* 完整性校验：SHA-256 必须与官方 Qwen3-ASR-0.6B-Q8_0.gguf 一致 */
    job.phase = 'verifying'
    emitProgress({ phase: 'verifying', loaded: total, total, percent: 100, speed: 0 })
    const actual = await sha256File(tempTarget)
    if (actual !== ASR_MODEL.sha256) {
      rmSync(tempTarget, { force: true })
      throw new Error('模型文件校验失败（SHA-256 不一致），文件可能损坏或不是 Qwen3-ASR-0.6B-Q8_0.gguf')
    }
    try {
      if (existsSync(target)) unlinkSync(target)
    } catch (e) {
      /* 旧文件删除失败时下面的 rename 会报错并提示 */
    }
    renameSync(tempTarget, target)
    writeFileSync(
      join(modelDir(), 'installed.json'),
      JSON.stringify(
        { id: ASR_MODEL.id, sha256: actual, source: filePath, importedAt: new Date().toISOString() },
        null,
        2
      )
    )
    job = null
    emitProgress({ phase: 'done', loaded: total, total, percent: 100, speed: 0 })
    return { ok: true, status: modelStatus() }
  } catch (e) {
    const message = (e && e.message) || String(e)
    rmSync(tempTarget, { force: true })
    if (job) {
      job.phase = 'failed'
      job.error = message
    }
    emitProgress({ phase: 'failed', message })
    throw new Error(message)
  } finally {
    job = null
    if (createdTempDir) rmSync(tempDir, { recursive: true, force: true })
  }
}

/* 删除已导入的模型文件和所在目录（调用方保证先停掉识别引擎） */
export function removeModel() {
  if (job) throw new Error('模型正在导入中，请稍候再删除')
  rmSync(modelDir(), { recursive: true, force: true })
  return modelStatus()
}
