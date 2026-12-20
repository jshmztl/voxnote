/* 主进程 · 语音识别模型包管理（Qwen3-ASR-0.6B，按需下载）
 * 首次开启实时字幕时下载模型包（约 0.9GB，内含 transcribe.cpp 运行时 DLL、asr-host.exe、GGUF 与预热片段），
 * 保存到 userData/models/asr/qwen3-asr-0.6b；用户可在设置页随时删除，删除后实时字幕不可用（再次开启会引导重新下载）。
 * 下载走 Cloudflare 代理（dl.jshmztl.de5.net）并回退 GitHub Release，支持 Range 断点续传与 sha256 校验。 */
import { app, BrowserWindow, net } from 'electron'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/* 打包脚本（scripts/package-asr-model.mjs）产出 zip 后回填 sizeBytes / sha256 */
export const ASR_MODEL = {
  id: 'qwen3-asr-0.6b',
  packageVersion: 'v1',
  displayName: 'Qwen3-ASR-0.6B',
  dirName: 'qwen3-asr-0.6b',
  fileName: 'voxnote-asr-qwen3-0.6b-q8-v1.zip',
  /* 由 scripts/package_asr_model.py 打包后回填（含 asr-host.exe + transcribe.cpp Vulkan/CPU 运行时 + Q8_0 模型 + 预热片段） */
  sizeBytes: 868931654,
  sha256: 'faeb7824e78697fbf828c38e58c2f2364e1e93f4d32ea12e61d699a118ec6aab',
  urls: [
    'https://dl.jshmztl.de5.net/jshmztl/voxnote/releases/download/asr-model-qwen3-0.6b-v1/voxnote-asr-qwen3-0.6b-q8-v1.zip',
    'https://github.com/jshmztl/voxnote/releases/download/asr-model-qwen3-0.6b-v1/voxnote-asr-qwen3-0.6b-q8-v1.zip'
  ],
  requiredFiles: ['asr-host.exe', 'transcribe.dll', 'Qwen3-ASR-0.6B-Q8_0.gguf', 'warmup.pcm']
}

function modelRoot() {
  return join(app.getPath('userData'), 'models', 'asr')
}

export function modelDir() {
  return join(modelRoot(), ASR_MODEL.dirName)
}

function markerFile() {
  return join(modelDir(), 'installed.json')
}

function zipPartFile() {
  return join(modelRoot(), `${ASR_MODEL.fileName}.part`)
}

/* 是否已安装：版本标记 + 关键文件齐全且非空 */
export function isModelInstalled() {
  try {
    const marker = JSON.parse(readFileSync(markerFile(), 'utf8'))
    if (!marker || marker.version !== ASR_MODEL.packageVersion) return false
    return ASR_MODEL.requiredFiles.every((name) => {
      const file = join(modelDir(), name)
      return existsSync(file) && statSync(file).size > 0
    })
  } catch {
    return false
  }
}

/* 已下载但尚未完整/解压的断点大小（用于设置页提示“继续下载”） */
function partialSize() {
  try {
    return statSync(zipPartFile()).size
  } catch {
    return 0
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
    version: ASR_MODEL.packageVersion,
    installed,
    downloading: Boolean(job),
    cancelling: Boolean(job && job.cancelRequested),
    phase: job ? job.phase : '',
    sizeBytes: ASR_MODEL.sizeBytes,
    partialBytes: installed ? 0 : partialSize(),
    path: modelDir(),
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

/* Windows 自带 bsdtar（System32\tar.exe）可直接解压 zip；失败时退回 PowerShell Expand-Archive */
async function extractZip(zipPath, targetDir) {
  mkdirSync(targetDir, { recursive: true })
  const tarExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  try {
    if (!existsSync(tarExe)) throw new Error('tar.exe 不存在')
    await execFileAsync(tarExe, ['-xf', zipPath, '-C', targetDir], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
    return
  } catch (e) {
    /* 退回 PowerShell；路径里的单引号转义成两个单引号 */
    const quote = (value) => String(value).replace(/'/g, "''")
    const script = `Expand-Archive -LiteralPath '${quote(zipPath)}' -DestinationPath '${quote(targetDir)}' -Force`
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    )
  }
}

/* 单个源下载到 .part（支持续传）；返回完成的 part 文件路径 */
async function downloadFrom(url, signal, onProgress) {
  const partPath = zipPartFile()
  let existing = partialSize()
  const total = ASR_MODEL.sizeBytes
  if (existing > total) {
    unlinkSync(partPath)
    existing = 0
  }
  if (existing >= total && total > 0) return partPath

  const headers = { 'User-Agent': 'VoxNote-ASR-Model' }
  if (existing > 0) headers.Range = `bytes=${existing}-`
  const res = await net.fetch(url, { headers, redirect: 'follow', signal })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  /* 服务器忽略 Range 返回 200：从头写；返回 206：追加续传 */
  let startAt = existing
  if (existing > 0 && res.status !== 206) {
    startAt = 0
  }
  let loaded = startAt
  const startedAt = Date.now()
  let lastReport = 0
  const report = (force) => {
    const now = Date.now()
    if (!force && now - lastReport < 250) return
    lastReport = now
    const elapsed = Math.max(0.2, (now - startedAt) / 1000)
    const speed = ((loaded - startAt) || loaded) / elapsed
    onProgress({
      loaded,
      total: total || loaded,
      percent: total ? Math.min(100, Math.round((loaded / total) * 1000) / 10) : null,
      speed
    })
  }
  report(true)
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      loaded += chunk.length
      report(false)
      callback(null, chunk)
    }
  })
  const body = typeof res.body.getReader === 'function' ? Readable.fromWeb(res.body) : res.body
  await pipeline(body, counter, createWriteStream(partPath, { flags: startAt > 0 ? 'a' : 'w' }))
  report(true)
  const finalSize = statSync(partPath).size
  if (total > 0 && finalSize !== total) {
    throw new Error(`下载不完整（${finalSize}/${total} 字节）`)
  }
  return partPath
}

async function runDownload() {
  const partPath = zipPartFile()
  const errors = []
  let lastError = null
  for (let index = 0; index < ASR_MODEL.urls.length; index += 1) {
    if (job.cancelRequested) break
    const url = ASR_MODEL.urls[index]
    const source = (() => {
      try {
        return new URL(url).host
      } catch {
        return url
      }
    })()
    const controller = new AbortController()
    job.controller = controller
    job.phase = 'downloading'
    emitProgress({ phase: 'connecting', source, attempt: index + 1, attempts: ASR_MODEL.urls.length, percent: 0, loaded: partialSize(), total: ASR_MODEL.sizeBytes, speed: 0 })
    try {
      await downloadFrom(url, controller.signal, (p) => {
        job.phase = 'downloading'
        emitProgress({ phase: 'downloading', source, attempt: index + 1, attempts: ASR_MODEL.urls.length, ...p })
      })
      lastError = null
      break
    } catch (e) {
      if (job.cancelRequested || (e && e.name === 'AbortError')) {
        emitProgress({ phase: 'cancelled', message: '已取消下载，已下载部分会保留，下次可继续' })
        return
      }
      lastError = e
      errors.push(`${source}: ${(e && e.message) || e}`)
      if (index < ASR_MODEL.urls.length - 1) {
        emitProgress({
          phase: 'retry',
          source,
          message: `${source} 下载失败（${(e && e.message) || e}），正在切换下一个下载源…`
        })
      }
    }
  }
  if (job.cancelRequested) {
    emitProgress({ phase: 'cancelled', message: '已取消下载，已下载部分会保留，下次可继续' })
    return
  }
  if (lastError) throw lastError

  /* 校验整包 sha256，防止代理/镜像被替换或下载损坏 */
  job.phase = 'verifying'
  emitProgress({ phase: 'verifying', loaded: ASR_MODEL.sizeBytes, total: ASR_MODEL.sizeBytes, percent: 100, speed: 0 })
  const actual = await sha256File(partPath)
  if (ASR_MODEL.sha256 && actual !== ASR_MODEL.sha256) {
    unlinkSync(partPath)
    throw new Error('模型包校验失败（SHA-256 不一致），已删除损坏文件，请重新下载')
  }

  /* 解压到目标目录：先清空旧目录，避免残留旧版本文件 */
  job.phase = 'extracting'
  emitProgress({ phase: 'extracting', loaded: ASR_MODEL.sizeBytes, total: ASR_MODEL.sizeBytes, percent: 100, speed: 0 })
  const dir = modelDir()
  rmSync(dir, { recursive: true, force: true })
  await extractZip(partPath, dir)

  /* 兼容 zip 里多包一层目录的情况：把文件提到根目录 */
  const missing = ASR_MODEL.requiredFiles.filter((name) => !existsSync(join(dir, name)))
  if (missing.length) {
    const entries = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    if (entries.length === 1) {
      const inner = join(dir, entries[0].name)
      if (ASR_MODEL.requiredFiles.every((name) => existsSync(join(inner, name)))) {
        for (const name of readdirSync(inner)) renameSync(join(inner, name), join(dir, name))
        rmSync(inner, { recursive: true, force: true })
      }
    }
  }
  const stillMissing = ASR_MODEL.requiredFiles.filter((name) => !existsSync(join(dir, name)))
  if (stillMissing.length) {
    throw new Error(`模型包内容不完整（缺少 ${stillMissing.join('、')}）`)
  }
  writeFileSync(
    markerFile(),
    JSON.stringify(
      { id: ASR_MODEL.id, version: ASR_MODEL.packageVersion, sha256: actual, installedAt: new Date().toISOString() },
      null,
      2
    )
  )
  try {
    unlinkSync(partPath)
  } catch {
    /* 清理失败不影响使用 */
  }
  emitProgress({ phase: 'done', loaded: ASR_MODEL.sizeBytes, total: ASR_MODEL.sizeBytes, percent: 100, speed: 0 })
}

/* 开始下载（幂等）：立即返回，进度通过 asrModel:progress 事件广播，完成后 isModelInstalled() 为 true */
export function startModelDownload() {
  if (isModelInstalled()) return { started: false, installed: true }
  if (job) return { started: false, alreadyRunning: true }
  mkdirSync(modelRoot(), { recursive: true })
  job = { phase: 'downloading', cancelRequested: false, controller: null, error: '' }
  runDownload()
    .catch((e) => {
      if (!job) return
      job.phase = 'failed'
      job.error = (e && e.message) || String(e)
      emitProgress({ phase: 'failed', message: job.error })
    })
    .finally(() => {
      job = null
    })
  return { started: true }
}

export function cancelModelDownload() {
  if (!job) return { cancelled: false }
  job.cancelRequested = true
  try {
    if (job.controller) job.controller.abort()
  } catch {
    /* 已结束时忽略 */
  }
  return { cancelled: true }
}

/* 删除已下载的模型包（同时清掉未完成的 .part），由调用方保证先停掉识别引擎 */
export function removeModel() {
  if (job) throw new Error('模型正在下载中，请先取消下载再删除')
  rmSync(modelDir(), { recursive: true, force: true })
  try {
    rmSync(zipPartFile(), { force: true })
  } catch {
    /* 忽略 */
  }
  return modelStatus()
}
