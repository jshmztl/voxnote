/* 主进程 · 语音识别模型文件管理（Qwen3-ASR，transcribe.cpp GGUF）
 * 提供两档模型供自由选择：Qwen3-ASR-0.6B（快、省资源，适合实时字幕）与 Qwen3-ASR-1.7B（更准，适合会后识别）。
 * 默认在应用内一键下载、校验并安装到 userData/models/asr/<模型目录>/（downloadModel）；
 * 网络不佳时回退手动下载：把文件放到 userData/models/asr/manual/ 后扫描导入，或通过文件选择器导入任意位置文件。
 * 两种方式最终都会校验文件大小与 SHA-256，安装后可随时删除。
 * 推理运行时（asr-host.exe + transcribe.cpp DLL + warmup.pcm，约 55MB）随安装包一起分发。 */
import { app, BrowserWindow, net } from 'electron'
import os from 'node:os'
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, join, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const HF_MIRROR = 'https://hf-mirror.com'
const HUGGINGFACE = 'https://huggingface.co'

export const ASR_MODELS = [
  {
    id: 'qwen3-asr-0.6b',
    displayName: 'Qwen3-ASR-0.6B',
    badge: '标准',
    dirName: 'qwen3-asr-0.6b',
    fileName: 'Qwen3-ASR-0.6B-Q8_0.gguf',
    /* handy-computer/Qwen3-ASR-0.6B-gguf 的 Q8_0（transcribe.cpp 专用转换格式，不能换成 llama.cpp 版 GGUF） */
    sizeBytes: 850423456,
    sha256: 'f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8',
    description: '速度快、占用低，适合实时字幕与日常会后识别，CPU 也能较流畅运行。',
    recommendedFor: '实时字幕 / 会后识别',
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
        url: `${HF_MIRROR}/handy-computer/Qwen3-ASR-0.6B-gguf/resolve/main/Qwen3-ASR-0.6B-Q8_0.gguf`
      },
      {
        id: 'huggingface',
        label: '官方源（HuggingFace · 单文件 GGUF）',
        url: `${HUGGINGFACE}/handy-computer/Qwen3-ASR-0.6B-gguf/resolve/main/Qwen3-ASR-0.6B-Q8_0.gguf`
      }
    ]
  },
  {
    id: 'qwen3-asr-1.7b',
    displayName: 'Qwen3-ASR-1.7B',
    badge: '高精度',
    dirName: 'qwen3-asr-1.7b',
    fileName: 'Qwen3-ASR-1.7B-Q8_0.gguf',
    /* handy-computer/Qwen3-ASR-1.7B-gguf 的 Q8_0（transcribe.cpp 专用转换格式） */
    sizeBytes: 2185030624,
    sha256: '9a0d81792dfea2d5f278b8a63deb3ea6e02139ce42c2301f32ea19c4f77526b7',
    description: '识别更准确（官方测试错误率约再降 0.5 个百分点），模型更大、加载与解码更慢，建议用于会后识别。',
    recommendedFor: '会后识别 / 高精度场景',
    sources: [
      {
        id: 'hf-mirror',
        label: '国内镜像（hf-mirror · 单文件 GGUF）',
        url: `${HF_MIRROR}/handy-computer/Qwen3-ASR-1.7B-gguf/resolve/main/Qwen3-ASR-1.7B-Q8_0.gguf`
      },
      {
        id: 'huggingface',
        label: '官方源（HuggingFace · 单文件 GGUF）',
        url: `${HUGGINGFACE}/handy-computer/Qwen3-ASR-1.7B-gguf/resolve/main/Qwen3-ASR-1.7B-Q8_0.gguf`
      }
    ]
  }
]

const DEFAULT_PREFS = {
  captionModelId: 'qwen3-asr-0.6b',
  postModelId: 'auto'
}

export function findModel(id) {
  const key = String(id || '')
  return ASR_MODELS.find((item) => item.id === key) || null
}

export function defaultModel() {
  return ASR_MODELS[0]
}

/* 推理运行时目录：打包后在 resources/asr-runtime（electron-builder extraResources），
 * 开发态（含 electron . 启动，Electron 45 下 app.isPackaged 不可靠）在源码 desktop/resources/asr-runtime */
export function runtimeDir() {
  const dev = process.defaultApp === true || !app.isPackaged
  return dev ? join(__dirname, '../../resources/asr-runtime') : join(process.resourcesPath, 'asr-runtime')
}

export function modelRoot() {
  return join(app.getPath('userData'), 'models', 'asr')
}

/* 手动下载兜底目录：应用本地数据目录下的 models/asr/manual，
 * 不依赖浏览器下载目录，用户清理 Downloads 也不会把模型删掉 */
export function manualDir() {
  return join(modelRoot(), 'manual')
}

export function ensureManualDir() {
  const dir = manualDir()
  mkdirSync(dir, { recursive: true })
  return dir
}

function downloadCacheDir() {
  return join(modelRoot(), '.downloads')
}

/* 自动下载的临时文件后缀：沿用来源链接的 .zip / .gguf，供导入流程识别 */
function sourceExtension(source) {
  try {
    const ext = extname(new URL(source.url).pathname).toLowerCase()
    return ext === '.zip' ? '.zip' : '.gguf'
  } catch {
    return '.gguf'
  }
}

function readHeadBytes(filePath, count = 4) {
  const fd = openSync(filePath, 'r')
  try {
    const buffer = Buffer.alloc(count)
    const read = readSync(fd, buffer, 0, count, 0)
    return buffer.subarray(0, read)
  } finally {
    closeSync(fd)
  }
}

function prefsPath() {
  return join(modelRoot(), 'active.json')
}

export function getModelPrefs() {
  const prefs = { ...DEFAULT_PREFS }
  try {
    const raw = JSON.parse(readFileSync(prefsPath(), 'utf8'))
    if (raw && findModel(raw.captionModelId)) prefs.captionModelId = raw.captionModelId
    if (raw && (raw.postModelId === 'auto' || findModel(raw.postModelId))) prefs.postModelId = raw.postModelId
  } catch {
    /* 还没有配置文件或内容损坏时用默认值 */
  }
  return prefs
}

export function setModelPrefs(patch = {}) {
  const next = { ...getModelPrefs() }
  if (patch.captionModelId !== undefined) {
    const model = findModel(patch.captionModelId)
    if (!model) throw new Error('未知的语音识别模型')
    next.captionModelId = model.id
  }
  if (patch.postModelId !== undefined) {
    if (patch.postModelId === 'auto') next.postModelId = 'auto'
    else {
      const model = findModel(patch.postModelId)
      if (!model) throw new Error('未知的语音识别模型')
      next.postModelId = model.id
    }
  }
  mkdirSync(modelRoot(), { recursive: true })
  const temp = `${prefsPath()}.tmp`
  writeFileSync(temp, JSON.stringify(next, null, 2))
  renameSync(temp, prefsPath())
  return next
}

export function modelDir(id) {
  const model = findModel(id) || defaultModel()
  return join(modelRoot(), model.dirName)
}

export function modelFilePath(id) {
  const model = findModel(id) || defaultModel()
  return join(modelDir(model.id), model.fileName)
}

/* 是否已安装：模型文件存在且大小与官方 Q8_0 完全一致 */
export function isModelInstalled(id) {
  const model = findModel(id)
  if (!model) return false
  try {
    const target = modelFilePath(model.id)
    return existsSync(target) && statSync(target).size === model.sizeBytes
  } catch {
    return false
  }
}

/* 实时字幕使用的模型（按用户选择） */
export function resolveCaptionModel() {
  return findModel(getModelPrefs().captionModelId) || defaultModel()
}

/* ---------- 电脑硬件画像：会后识别「自动」策略据此选择 0.6B / 1.7B ----------
 * 有可用 GPU（非 Microsoft Basic / SwiftShader 等软件渲染）且内存 >= 8GB 时优先已安装的 1.7B（更准）；
 * 纯 CPU 或内存不足时优先 0.6B（更快、更省资源），没有 0.6B 时仍会退回已安装的 1.7B。 */
let hardwareCache = null
let hardwarePromise = null

function usableGpu(device) {
  if (!device) return false
  const text = [device.vendorString, device.deviceString, device.driverVendor]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  if (!text.trim()) return false
  return !/microsoft|basic render|basic display|swiftshader|llvmpipe|software|remote display|vmware|virtualbox|hyper-v|vbox/.test(
    text
  )
}

function buildHardware({ gpuName = '', gpuAvailable = false, pending = false } = {}) {
  const memoryGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10
  const preferHigh = gpuAvailable && memoryGb >= 8
  let reason = ''
  if (pending) reason = '正在检测电脑硬件…'
  else if (preferHigh) reason = `检测到 GPU${gpuName ? `（${gpuName}）` : ''} 与 ${memoryGb} GB 内存`
  else if (!gpuAvailable) reason = '未检测到可用 GPU，使用 CPU 识别'
  else reason = `内存 ${memoryGb} GB，低于 8 GB`
  return {
    gpuAvailable,
    gpuName,
    memoryGb,
    preferModelId: preferHigh ? 'qwen3-asr-1.7b' : 'qwen3-asr-0.6b',
    reason,
    pending
  }
}

export async function refreshHardwareProfile() {
  try {
    const info = await Promise.race([
      app.getGPUInfo('basic'),
      new Promise((resolve) => setTimeout(() => resolve(null), 2500))
    ])
    const devices = info && Array.isArray(info.gpuDevice) ? info.gpuDevice : []
    const gpu = devices.find(usableGpu)
    hardwareCache = buildHardware({
      gpuAvailable: Boolean(gpu),
      gpuName: gpu ? String(gpu.deviceString || gpu.vendorString || 'GPU').trim() : ''
    })
  } catch {
    hardwareCache = buildHardware({})
  }
  return hardwareCache
}

/* 只检测一次；IPC 状态查询与主进程启动时都会调用，避免每次查询重复探测 */
export function ensureHardwareProfile() {
  if (!hardwarePromise) hardwarePromise = refreshHardwareProfile()
  return hardwarePromise
}

export function hardwareProfile() {
  if (hardwareCache) return hardwareCache
  return buildHardware({ pending: true })
}

/* 会后识别使用的模型：自动模式按硬件选择，优先已安装的首选档位，没有则退回另一档 */
export function resolvePostModel() {
  const prefs = getModelPrefs()
  if (prefs.postModelId === 'auto') {
    const preferred = hardwareProfile().preferModelId === 'qwen3-asr-1.7b'
      ? ['qwen3-asr-1.7b', 'qwen3-asr-0.6b']
      : ['qwen3-asr-0.6b', 'qwen3-asr-1.7b']
    for (const id of preferred) {
      if (isModelInstalled(id)) return findModel(id)
    }
    return null
  }
  const selected = findModel(prefs.postModelId)
  return selected && isModelInstalled(selected.id) ? selected : null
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

function describeModel(model) {
  const active = Boolean(job && job.modelId === model.id)
  const downloading = active && (job.phase === 'connecting' || job.phase === 'downloading')
  return {
    id: model.id,
    displayName: model.displayName,
    badge: model.badge,
    description: model.description,
    recommendedFor: model.recommendedFor,
    installed: isModelInstalled(model.id),
    importing: active && !downloading,
    downloading,
    busy: active,
    phase: active ? job.phase : '',
    sizeBytes: model.sizeBytes,
    sha256: model.sha256,
    fileName: model.fileName,
    path: modelFilePath(model.id),
    dir: modelDir(model.id),
    manualDir: manualDir(),
    sources: model.sources,
    error: active && job.phase === 'failed' ? job.error : ''
  }
}

export function modelStatus() {
  const prefs = getModelPrefs()
  const caption = resolveCaptionModel()
  const post = resolvePostModel()
  return {
    captionModelId: prefs.captionModelId,
    postModelId: prefs.postModelId,
    effectiveCaptionId: caption.id,
    effectivePostId: post ? post.id : '',
    storageRoot: modelRoot(),
    manualDir: manualDir(),
    hardware: hardwareProfile(),
    models: ASR_MODELS.map(describeModel)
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

function findModelFile(dir, model, depth = 0) {
  if (depth > 3) return ''
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return ''
  }
  /* 优先精确匹配官方文件名，其次任意 .gguf */
  for (const entry of entries) {
    if (entry.isFile() && entry.name === model.fileName) return join(dir, entry.name)
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf')) return join(dir, entry.name)
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findModelFile(join(dir, entry.name), model, depth + 1)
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
  if (!tarFailed) return
  /* PowerShell 兜底；路径里的单引号转义成两个单引号 */
  const quote = (value) => String(value).replace(/'/g, "''")
  const script = `Expand-Archive -LiteralPath '${quote(zipPath)}' -DestinationPath '${quote(targetDir)}' -Force`
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  )
}

/* 导入模型文件（.gguf 单文件，或含模型的整包 .zip）：
 * 1) zip 先解压到临时目录并找到 GGUF；2) 校验大小；3) 带进度复制到模型目录；4) 校验 SHA-256 后原子替换；5) 写安装标记。
 * 进度通过 asrModel:progress 广播（phase: preparing/extracting/importing/verifying/done/failed，附 modelId）。
 * 自动下载完成后会复用已有 job（options.reuseJob=true）继续走同一套校验与安装流程。 */
export async function importModelFile(filePath, modelId, options = {}) {
  const model = findModel(modelId)
  if (!model) throw new Error('未知的语音识别模型')
  if (job && !options.reuseJob) throw new Error('正在下载或导入模型，请稍候')
  const ext = extname(String(filePath || '')).toLowerCase()
  if (!['.gguf', '.zip'].includes(ext)) throw new Error('请选择 .gguf 模型文件，或包含模型的整包 .zip')
  if (!existsSync(filePath)) throw new Error('找不到所选文件')

  if (job) {
    job.modelId = model.id
    job.phase = 'preparing'
    job.error = ''
    if (options.origin) job.origin = options.origin
  } else {
    job = { modelId: model.id, phase: 'preparing', error: '', origin: options.origin || 'import' }
  }
  const origin = job.origin || 'import'
  const tempDir = join(tmpdir(), `voxnote-asr-import-${Date.now()}`)
  const target = modelFilePath(model.id)
  const tempTarget = `${target}.importing`
  let createdTempDir = false
  try {
    let source = filePath
    if (ext === '.zip') {
      job.phase = 'extracting'
      emitProgress({ modelId: model.id, phase: 'extracting', origin, percent: 0 })
      mkdirSync(tempDir, { recursive: true })
      createdTempDir = true
      await extractZip(filePath, tempDir)
      source = findModelFile(tempDir, model)
      if (!source) throw new Error(`压缩包里没有找到模型文件（${model.fileName}）`)
    }

    /* 先校验大小，避免把下载不完整或选错的文件复制进来 */
    const sourceSize = statSync(source).size
    if (sourceSize !== model.sizeBytes) {
      throw new Error(
        `模型文件大小不正确：应为 ${formatSize(model.sizeBytes)}（${model.sizeBytes} 字节），当前 ${formatSize(sourceSize)}，请确认已完整下载 ${model.fileName}`
      )
    }

    mkdirSync(modelDir(model.id), { recursive: true })
    job.phase = 'importing'
    const total = model.sizeBytes
    const startedAt = Date.now()
    let loaded = 0
    let lastReport = 0
    emitProgress({ modelId: model.id, phase: 'importing', origin, loaded: 0, total, percent: 0, speed: 0 })
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        loaded += chunk.length
        const now = Date.now()
        if (now - lastReport >= 200 || loaded >= total) {
          lastReport = now
          const elapsed = Math.max(0.2, (now - startedAt) / 1000)
          emitProgress({
            modelId: model.id,
            phase: 'importing',
            origin,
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

    /* 完整性校验：SHA-256 必须与官方 GGUF 一致 */
    job.phase = 'verifying'
    emitProgress({ modelId: model.id, phase: 'verifying', origin, loaded: total, total, percent: 100, speed: 0 })
    const actual = await sha256File(tempTarget)
    if (actual !== model.sha256) {
      rmSync(tempTarget, { force: true })
      throw new Error(`模型文件校验失败（SHA-256 不一致），文件可能损坏或不是 ${model.fileName}`)
    }
    try {
      if (existsSync(target)) unlinkSync(target)
    } catch (e) {
      /* 旧文件删除失败时下面的 rename 会报错并提示 */
    }
    renameSync(tempTarget, target)
    writeFileSync(
      join(modelDir(model.id), 'installed.json'),
      JSON.stringify(
        {
          id: model.id,
          sha256: actual,
          source: options.sourceLabel || filePath,
          importedAt: new Date().toISOString()
        },
        null,
        2
      )
    )

    /* 当前实时字幕模型还没安装时，自动切到刚导入的这个模型 */
    const prefs = getModelPrefs()
    if (!isModelInstalled(prefs.captionModelId)) {
      setModelPrefs({ captionModelId: model.id })
    }
    job = null
    emitProgress({ modelId: model.id, phase: 'done', origin, loaded: total, total, percent: 100, speed: 0 })
    return { ok: true, status: modelStatus() }
  } catch (e) {
    const message = (e && e.message) || String(e)
    rmSync(tempTarget, { force: true })
    if (job) {
      job.phase = 'failed'
      job.error = message
    }
    emitProgress({ modelId: model.id, phase: 'failed', origin, manual: true, message })
    throw new Error(message)
  } finally {
    job = null
    if (createdTempDir) rmSync(tempDir, { recursive: true, force: true })
  }
}

/* ---------- 应用内自动下载（主流程）；失败时由界面切换为手动下载 + 本地目录扫描 ---------- */
const DOWNLOAD_STALL_MS = 30000

function canceledDownloadError() {
  const error = new Error('已取消下载')
  error.canceled = true
  return error
}

function validateDownloadedFile(filePath, ext, model) {
  const size = existsSync(filePath) ? statSync(filePath).size : 0
  if (!size) throw new Error('下载的文件为空')
  if (ext === '.gguf') {
    if (size !== model.sizeBytes) {
      throw new Error(`模型文件大小不正确（应为 ${formatSize(model.sizeBytes)}，实际 ${formatSize(size)}）`)
    }
    const magic = readHeadBytes(filePath, 4).toString('latin1')
    if (magic !== 'GGUF') throw new Error('下载内容不是有效的 GGUF 模型文件')
    return
  }
  if (size < 1024) throw new Error('下载的压缩包过小，可能不是有效的模型包')
  const head = readHeadBytes(filePath, 2)
  if (head.length < 2 || head[0] !== 0x50 || head[1] !== 0x4b) {
    throw new Error('下载内容不是有效的 zip 压缩包')
  }
}

/* 用 Electron net.fetch 流式下载单个来源（走 Chromium 网络栈，自动跟随重定向并尊重系统代理） */
async function downloadSourceToFile(source, model, destPath, { signal, onStart, onProgress }) {
  let stalled = false
  const local = new AbortController()
  const forwardAbort = () => local.abort()
  if (signal) {
    if (signal.aborted) local.abort()
    else signal.addEventListener('abort', forwardAbort, { once: true })
  }
  let stallTimer = null
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer)
    stallTimer = setTimeout(() => {
      stalled = true
      local.abort()
    }, DOWNLOAD_STALL_MS)
  }
  try {
    armStall()
    const response = await net.fetch(source.url, {
      redirect: 'follow',
      signal: local.signal,
      headers: {
        'User-Agent': `VoxNote/${app.getVersion()}`,
        Accept: '*/*'
      }
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    if (!response.body) throw new Error('服务器没有返回文件内容')
    armStall()

    const ext = sourceExtension(source)
    const contentLength = Number(response.headers.get('content-length')) || 0
    const total = contentLength > 0 ? contentLength : ext === '.gguf' ? model.sizeBytes : 0
    if (onStart) onStart({ loaded: 0, total, percent: total > 0 ? 0 : null, speed: 0 })

    const startedAt = Date.now()
    let loaded = 0
    let lastReport = 0
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        armStall()
        loaded += chunk.length
        const now = Date.now()
        if (now - lastReport >= 250 || (total > 0 && loaded >= total)) {
          lastReport = now
          const elapsed = Math.max(0.2, (now - startedAt) / 1000)
          if (onProgress) {
            onProgress({
              loaded,
              total,
              percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 1000) / 10) : null,
              speed: loaded / elapsed
            })
          }
        }
        callback(null, chunk)
      }
    })
    await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(destPath))
    if (total > 0 && loaded !== total) {
      throw new Error(`下载未完成（${formatSize(loaded)} / ${formatSize(total)}）`)
    }
  } catch (err) {
    if (signal && signal.aborted) throw canceledDownloadError()
    if (stalled) throw new Error('下载超时，网络连接中断或速度过慢')
    throw new Error((err && err.message) || String(err))
  } finally {
    if (stallTimer) clearTimeout(stallTimer)
    if (signal) signal.removeEventListener('abort', forwardAbort)
  }
}

/* 应用内自动下载模型：按 sources 顺序依次尝试，下载到本地 .downloads 临时目录，
 * 校验文件形态后复用 importModelFile 完成解压 / 大小 / SHA-256 校验并原子安装到应用模型目录。 */
export async function downloadModel(modelId) {
  const model = findModel(modelId)
  if (!model) throw new Error('未知的语音识别模型')
  if (job) throw new Error('正在下载或导入模型，请稍候')
  const sources = Array.isArray(model.sources) ? model.sources : []
  if (!sources.length) throw new Error('该模型没有配置下载源')

  mkdirSync(downloadCacheDir(), { recursive: true })
  job = { modelId: model.id, phase: 'connecting', error: '', kind: 'download', origin: 'download', canceled: false, controller: null }
  const basePath = join(downloadCacheDir(), `${model.id}-${Date.now()}`)
  let downloadPath = ''
  let delegated = false
  try {
    const failures = []
    let chosen = null
    for (let index = 0; index < sources.length; index += 1) {
      const source = sources[index]
      if (job.canceled) throw canceledDownloadError()
      const ext = sourceExtension(source)
      const tempPath = `${basePath}${ext}`
      const basePayload = {
        modelId: model.id,
        origin: 'download',
        sourceId: source.id,
        sourceLabel: source.label,
        sourceIndex: index + 1,
        sourceTotal: sources.length
      }
      job.phase = 'connecting'
      emitProgress({
        ...basePayload,
        phase: 'connecting',
        loaded: 0,
        total: ext === '.gguf' ? model.sizeBytes : 0,
        percent: 0,
        message:
          index === 0
            ? `正在连接 ${source.label}…`
            : `正在尝试备用下载源 ${source.label}…`
      })
      const controller = new AbortController()
      job.controller = controller
      try {
        await downloadSourceToFile(source, model, tempPath, {
          signal: controller.signal,
          onStart(info) {
            job.phase = 'downloading'
            job.controller = controller
            emitProgress({ ...basePayload, ...info, phase: 'downloading' })
          },
          onProgress(info) {
            emitProgress({ ...basePayload, ...info, phase: 'downloading' })
          }
        })
        validateDownloadedFile(tempPath, ext, model)
        downloadPath = tempPath
        chosen = source
        break
      } catch (err) {
        rmSync(tempPath, { force: true })
        if (job.canceled || (err && err.canceled)) throw canceledDownloadError()
        failures.push(`${source.label}：${(err && err.message) || err}`)
        if (index < sources.length - 1) {
          emitProgress({
            ...basePayload,
            phase: 'connecting',
            sourceIndex: index + 2,
            loaded: 0,
            total: 0,
            percent: 0,
            message: `${source.label} 下载失败，正在切换备用源…`
          })
        }
      }
    }
    if (!downloadPath || !chosen) {
      const error = new Error(
        `自动下载失败（已尝试全部 ${sources.length} 个下载源）。可以改用手动下载：把模型文件放到应用本地模型目录后点「扫描并导入」。${failures.length ? `详情：${failures.join('；')}` : ''}`
      )
      error.manual = true
      throw error
    }
    if (job.canceled) throw canceledDownloadError()

    job.controller = null
    job.phase = 'preparing'
    emitProgress({
      modelId: model.id,
      origin: 'download',
      phase: 'preparing',
      loaded: model.sizeBytes,
      total: model.sizeBytes,
      percent: 100,
      speed: 0,
      message: '下载完成，正在校验并安装…'
    })
    /* 复用导入流程：解压 / 校验大小 / 复制到模型目录 / SHA-256 / 原子替换 */
    delegated = true
    await importModelFile(downloadPath, model.id, {
      reuseJob: true,
      origin: 'download',
      sourceLabel: chosen.url
    })
    return {
      ok: true,
      source: chosen.id,
      sourceLabel: chosen.label,
      status: modelStatus()
    }
  } catch (err) {
    if (!delegated) {
      if (job && job.canceled) {
        emitProgress({ modelId: model.id, origin: 'download', phase: 'canceled', canceled: true, message: '已取消下载' })
        throw canceledDownloadError()
      }
      const message = (err && err.message) || String(err)
      if (job) {
        job.phase = 'failed'
        job.error = message
      }
      emitProgress({
        modelId: model.id,
        origin: 'download',
        phase: 'failed',
        manual: true,
        message
      })
    }
    throw err
  } finally {
    if (downloadPath) rmSync(downloadPath, { force: true })
    rmSync(downloadCacheDir(), { recursive: true, force: true })
    job = null
  }
}

/* 取消正在进行的自动下载（导入 / 校验阶段不提供取消，避免破坏模型目录） */
export function cancelModelDownload(modelId) {
  if (!job) return false
  if (modelId && job.modelId !== modelId) return false
  if (!job.controller || !['connecting', 'downloading'].includes(job.phase)) return false
  job.canceled = true
  try {
    job.controller.abort()
  } catch {
    /* 忽略已结束的请求 */
  }
  return true
}

function collectCandidateFiles(dir, depth, acc) {
  if (depth > 3) return
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectCandidateFiles(full, depth + 1, acc)
      continue
    }
    const ext = extname(entry.name).toLowerCase()
    if (!['.gguf', '.zip'].includes(ext)) continue
    try {
      acc.push({ path: full, name: entry.name, ext, mtimeMs: statSync(full).mtimeMs })
    } catch {
      /* 文件被占用或删除时忽略 */
    }
  }
}

function manualCandidateScore(file, model) {
  const base = file.name.toLowerCase()
  const token = model.dirName.toLowerCase()
  const shortToken = model.id.includes('1.7b') ? '1.7b' : '0.6b'
  if (base === model.fileName.toLowerCase()) return 100
  if (base.includes(token) || base.includes(model.id.toLowerCase())) return 80
  if (base.includes(shortToken) && /qwen3.*asr/i.test(base)) return 70
  if (file.ext === '.gguf') return 40
  if (file.ext === '.zip') return 30
  return 0
}

/* 扫描应用本地模型目录（manual/ 与目标模型目录）里用户手动放入的 .gguf / .zip 并导入 */
export async function scanManualModel(modelId) {
  const model = findModel(modelId)
  if (!model) throw new Error('未知的语音识别模型')
  if (job) throw new Error('正在下载或导入模型，请稍候')
  ensureManualDir()
  const candidates = []
  collectCandidateFiles(manualDir(), 0, candidates)
  collectCandidateFiles(modelDir(model.id), 0, candidates)
  const ranked = candidates
    .map((file) => ({ ...file, score: manualCandidateScore(file, model) }))
    .filter((file) => file.score > 0)
    .sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs)
  if (!ranked.length) {
    const error = new Error(
      `本地模型目录中没有找到 ${model.displayName} 的模型文件（${model.fileName} 或整包 .zip）。请把下载好的文件放到：${manualDir()}`
    )
    error.notFound = true
    throw error
  }
  return importModelFile(ranked[0].path, model.id, {
    origin: 'manual',
    sourceLabel: `manual:${ranked[0].path}`
  })
}

/* 删除已导入的模型文件和所在目录（调用方保证先停掉识别引擎） */
export function removeModel(modelId) {
  const model = findModel(modelId)
  if (!model) throw new Error('未知的语音识别模型')
  if (job) throw new Error('模型正在导入中，请稍候再删除')
  rmSync(modelDir(model.id), { recursive: true, force: true })
  /* 删除后修正偏好：实时字幕模型缺失时切到其它已安装模型；会后识别指向被删模型时回到自动 */
  const prefs = getModelPrefs()
  const patch = {}
  if (prefs.captionModelId === model.id) {
    const fallback = ASR_MODELS.find((item) => item.id !== model.id && isModelInstalled(item.id))
    patch.captionModelId = fallback ? fallback.id : model.id
  }
  if (prefs.postModelId === model.id) patch.postModelId = 'auto'
  if (Object.keys(patch).length) setModelPrefs(patch)
  return modelStatus()
}
