/* 主进程 · IPC 入口
 * 桌面壳契约：应用信息 + 窗口控制 + 数据接口（voxnote:api）+ 媒体权限状态 + POC 配置。
 * 数据接口按请求路径复用 server 的 REST 契约，渲染层无需感知 HTTP。
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, net, Notification, session, shell } from 'electron'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createHash, randomUUID } from 'node:crypto'
import { rankDownloadCandidates, resolveUpdate, UPDATE_CDN_BASE, UPDATE_CNB_REPO, UPDATE_REPO } from './update.js'
import { createHostHeartbeat } from './heartbeat.js'
import { clientLog } from './client-log.js'
import { getMainWindow, hideMainWindowToTray } from './window.js'
import { handleApiRequest } from './api.js'
import { getMediaStatus } from './permissions.js'
import { getDatabase } from './db.js'
import {
  cancelModelDownload,
  downloadModel,
  ensureHardwareProfile,
  ensureManualDir,
  findModel,
  importModelFile,
  isModelInstalled,
  modelFilePath,
  modelStatus,
  removeModel,
  resolveCaptionModel,
  resolvePostModel,
  runtimeDir,
  scanManualModel,
  setModelPrefs
} from './asr-model.js'
import { AsrHost } from './asr-host.js'
import { CaptionEngine } from './caption-engine.js'
import { recognizePostAudio } from './post-asr.js'
import {
  registerShortcuts,
  unregisterShortcuts,
  getShortcutStatus,
  openFloat,
  closeFloat,
  updateFloat,
  getFloatState,
  handleFloatAction,
  enableTray,
  updateTray,
  ensureIdleTray,
  disableTray,
  showFloatAuto,
  minimizeMainToTray,
  quitApp,
  finishQuit
} from './shell.js'

/* TRTC 凭据只从环境变量读取，绝不写入仓库与安装包；缺省时 POC 页面按 SKIP 处理 */
function pocCredentials() {
  const sdkAppId = Number(process.env.VOXNOTE_TRTC_SDK_APP_ID || 0)
  return {
    sdkAppId: Number.isFinite(sdkAppId) && sdkAppId > 0 ? sdkAppId : 0,
    userSig: process.env.VOXNOTE_TRTC_USER_SIG || ''
  }
}

function handleWindow(channel, action) {
  ipcMain.on(channel, (event) => {
    const win = getMainWindow() || BrowserWindow.fromWebContents(event.sender)
    if (win && !win.isDestroyed()) action(win)
  })
}

/* 最近一次 update:check 确认的安装包信息；update:install 只允许安装这里记录的地址 */
let pendingUpdate = null
/* 同一时间只允许一个检查更新任务、一个下载安装任务：
 * 启动自动检查与设置页手动检查并发时共用同一份结果，避免重复请求，
 * 两个入口同时点安装时复用同一个下载任务，避免并行下载同一文件互相覆盖 */
let updateCheckTask = null
let updateInstallTask = null

function sendUpdateEvent(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    } catch {
      /* 窗口关闭后忽略 */
    }
  }
}

/* 流式计算文件 SHA-256（安装包百兆级，不整包读入内存） */
async function sha256File(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

/* 更新相关请求走 Electron net.fetch：会遵循系统代理（开了代理访问 GitHub 明显更快），
 * 同时保留 Chromium 的证书校验与重定向处理；fetchImpl 注入给 update.js 便于测试。 */
function updateFetch(url, init) {
  return net.fetch(url, init)
}

/* 主持人心跳走主进程：与渲染层解耦，关闭到托盘、页面卡顿或请求队列堵塞时仍能持续续约 */
const hostHeartbeat = createHostHeartbeat({
  fetchImpl: (url, init) => net.fetch(url, init),
  onEvent: (event, fields) => clientLog(event, fields)
})
app.on('will-quit', () => hostHeartbeat.stop())

/* 下载单个候选源到 filePath；15 秒后平均速度仍低于 60 KB/s 直接中止，交给下一个候选源。
 * onProgress({ loaded, total, speed }) 节流回调（约 200ms 一次），供设置页显示下载进度与速度。 */
async function downloadUpdateFile(url, filePath, onProgress) {
  const controller = new AbortController()
  const res = await updateFetch(url, { redirect: 'follow', signal: controller.signal })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 0
  const started = Date.now()
  let loaded = 0
  let lastReport = 0
  const report = (force) => {
    if (!onProgress) return
    const now = Date.now()
    if (!force && now - lastReport < 200) return
    lastReport = now
    const elapsed = Math.max(0.2, (now - started) / 1000)
    onProgress({ loaded, total, speed: loaded / elapsed })
  }
  report(true)
  const watchdog = setInterval(() => {
    const elapsed = Date.now() - started
    if (elapsed > 15000 && loaded / (elapsed / 1000) < 60 * 1024) controller.abort()
  }, 1000)
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      loaded += chunk.length
      report(false)
      callback(null, chunk)
    }
  })
  try {
    /* Electron net.fetch 的 body 是 Web ReadableStream；兼容 Node 流以便本地单测替换 */
    const body = typeof res.body.getReader === 'function' ? Readable.fromWeb(res.body) : res.body
    await pipeline(body, counter, createWriteStream(filePath))
    report(true)
  } catch (e) {
    if (controller.signal.aborted) throw new Error('下载速度过慢，已切换其他下载源')
    throw e
  } finally {
    clearInterval(watchdog)
  }
}

function updateHost(url) {
  try {
    return new URL(url).host
  } catch {
    return String(url)
  }
}

/* ---------- 会中实时字幕：识别宿主 + VAD 引擎（主持人端） ---------- */
let captionSession = null

function captionInfo(host) {
  const ready = (host && host.ready) || {}
  return {
    backend: ready.backend || '',
    device: ready.device || '',
    loadMs: ready.loadMs || 0,
    warmupMs: ready.warmupMs || 0
  }
}

/* 停止识别引擎：先把正在说的句子定稿并等队列跑完，再关掉 sidecar 释放内存/显存 */
export async function stopCaptionEngine() {
  const current = captionSession
  captionSession = null
  if (!current) return
  try {
    if (current.engine) await current.engine.flushAndWait(3000)
  } catch {
    /* 收尾失败不阻塞停止 */
  }
  try {
    if (current.engine) current.engine.stop()
  } catch {
    /* 忽略 */
  }
  try {
    await current.host.stop()
  } catch {
    /* 忽略 */
  }
  try {
    if (current.sender && !current.sender.isDestroyed()) {
      current.sender.send('captions:event', { type: 'status', state: 'stopped' })
    }
  } catch {
    /* 窗口已关闭时忽略 */
  }
}

/* 退出应用时同步杀掉 sidecar（不等待定稿） */
export function stopCaptionEngineSync() {
  const current = captionSession
  captionSession = null
  if (!current) return
  try {
    if (current.engine) current.engine.stop()
  } catch {
    /* 忽略 */
  }
  try {
    current.host.kill()
  } catch {
    /* 忽略 */
  }
}

/* ---------- 会后识别：Qwen3-ASR 本地模型（与会中字幕共用 asr-host 运行时，独立宿主进程） ---------- */
let postSession = null
let postIdleTimer = null
const POST_IDLE_MS = 120000

function schedulePostIdleStop() {
  if (postIdleTimer) clearTimeout(postIdleTimer)
  postIdleTimer = setTimeout(() => {
    postIdleTimer = null
    stopPostEngine().catch(() => {})
  }, POST_IDLE_MS)
}

async function stopPostEngine() {
  if (postIdleTimer) {
    clearTimeout(postIdleTimer)
    postIdleTimer = null
  }
  const current = postSession
  postSession = null
  if (!current) return
  try {
    await current.host.stop()
  } catch {
    /* 忽略 */
  }
}

export function stopPostEngineSync() {
  if (postIdleTimer) {
    clearTimeout(postIdleTimer)
    postIdleTimer = null
  }
  const current = postSession
  postSession = null
  if (!current) return
  try {
    current.host.kill()
  } catch {
    /* 忽略 */
  }
}

async function ensurePostHost(modelId, onWarming) {
  if (postSession && postSession.modelId === modelId && postSession.host && postSession.host.alive) {
    return postSession.host
  }
  await stopPostEngine()
  const host = new AsrHost({
    runtimeDir: runtimeDir(),
    modelPath: modelFilePath(modelId),
    logPath: join(app.getPath('userData'), 'logs', 'asr-host-post.log'),
    device: process.env.VOXNOTE_ASR_DEVICE || 'auto'
  })
  host.onExit = () => {
    if (postSession && postSession.host === host) postSession = null
  }
  postSession = { modelId, host }
  try {
    await host.start(onWarming)
  } catch (e) {
    if (postSession && postSession.host === host) postSession = null
    await host.stop().catch(() => {})
    throw e
  }
  return host
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value))
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  return Buffer.from(value || [])
}

/* ---------- 本地缓存统计与清理：Chromium 各类缓存目录 + 历史更新安装包 ----------
 * 不动账号登录态、localStorage 设置与已导入的语音识别模型（模型在设置页单独管理）。 */
const CHROMIUM_CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'ShaderCache',
  'GPUPersistentCache',
  'Dictionaries',
  'Shared Dictionary'
]

function dirBytes(dir) {
  let total = 0
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) total += dirBytes(full)
      else if (entry.isFile()) {
        try {
          total += statSync(full).size
        } catch {
          /* 文件被占用或已删除 */
        }
      }
    }
  } catch {
    /* 目录不存在 */
  }
  return total
}

function chromiumCacheBytes() {
  const base = app.getPath('userData')
  return CHROMIUM_CACHE_DIRS.reduce((sum, name) => sum + dirBytes(join(base, name)), 0)
}

function updateInstallers() {
  const dir = join(app.getPath('userData'), 'updates')
  const list = []
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.exe$/i.test(entry.name)) continue
      try {
        list.push({ path: join(dir, entry.name), size: statSync(join(dir, entry.name)).size })
      } catch {
        /* 忽略刚被移走的文件 */
      }
    }
  } catch {
    /* 目录不存在 */
  }
  return list
}

async function cacheInfo() {
  let httpCache = 0
  try {
    httpCache = await session.defaultSession.getCacheSize()
  } catch {
    /* 会话尚未就绪 */
  }
  const browserCache = Math.max(Number(httpCache) || 0, chromiumCacheBytes())
  const installers = updateInstallers()
  const installerBytes = installers.reduce((sum, item) => sum + item.size, 0)
  return {
    sizeBytes: browserCache + installerBytes,
    browserCache,
    installerBytes,
    installerCount: installers.length
  }
}

export function registerIpc() {
  ipcMain.handle('app:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  }))

  /* 主持人心跳：渲染层进房后启动，离会 / 结束时停止；由主进程独立定时上报 */
  /* 渲染层诊断日志：写入同一份客户端日志文件，便于和主进程心跳时间线对齐 */
  ipcMain.on('diag:log', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return
    clientLog(String(payload.event || ''), payload.fields && typeof payload.fields === 'object' ? payload.fields : {})
  })
  clientLog('app_ipc_ready', { version: app.getVersion(), platform: process.platform })

  ipcMain.handle('meeting:heartbeat-start', (_event, payload) => hostHeartbeat.start(payload || {}))
  ipcMain.handle('meeting:heartbeat-stop', () => {
    hostHeartbeat.stop()
    return true
  })

  ipcMain.handle('cache:info', () => cacheInfo())
  ipcMain.handle('cache:clear', async () => {
    const before = await cacheInfo()
    try {
      await session.defaultSession.clearCache()
    } catch {
      /* 忽略清理失败，后面继续删目录 */
    }
    try {
      await session.defaultSession.clearStorageData({ storages: ['cachestorage', 'shadercache'] })
    } catch {
      /* 忽略 */
    }
    const base = app.getPath('userData')
    for (const name of CHROMIUM_CACHE_DIRS) {
      try {
        rmSync(join(base, name), { recursive: true, force: true })
      } catch {
        /* 正在占用的缓存文件下次再清 */
      }
    }
    for (const item of updateInstallers()) {
      try {
        rmSync(item.path, { force: true })
      } catch {
        /* 安装包被占用时跳过 */
      }
    }
    const after = await cacheInfo()
    return {
      ok: true,
      beforeBytes: before.sizeBytes,
      afterBytes: after.sizeBytes,
      clearedBytes: Math.max(0, before.sizeBytes - after.sizeBytes)
    }
  })

  ipcMain.handle('voxnote:api', (_event, payload) => handleApiRequest(payload || {}))

  /* 本地录音：渲染层把 MediaRecorder 产出的音频块整段传过来，主进程落盘并登记 */
  ipcMain.handle('recording:save', (_event, meta, chunk) => {
    const payload = meta || {}
    const meetingId = String(payload.meetingId || '').trim()
    if (!meetingId) throw new Error('缺少会议 id')
    if (!chunk) throw new Error('没有收到录音数据')

    const dir = join(app.getPath('userData'), 'recordings', meetingId)
    mkdirSync(dir, { recursive: true })
    const ext = String(payload.mimeType || '').includes('webm') ? 'webm' : 'bin'
    const filePath = join(dir, `${payload.userId || 'local'}-${Date.now()}.${ext}`)
    writeFileSync(filePath, Buffer.from(chunk))

    const id = randomUUID()
    const sizeBytes = statSync(filePath).size
    const createdAt = new Date().toISOString()
    getDatabase()
      .prepare(
        `INSERT INTO recordings (id, meeting_id, user_id, file_path, mime_type, size_bytes, duration_sec, started_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        meetingId,
        payload.userId || '',
        filePath,
        payload.mimeType || '',
        sizeBytes,
        Math.round(Number(payload.durationSec) || 0),
        payload.startedAt || '',
        createdAt
      )

    return { id, path: filePath, sizeBytes, durationSec: Math.round(Number(payload.durationSec) || 0) }
  })

  /* 在系统文件管理器里定位录音文件 */
  ipcMain.handle('recording:reveal', (_event, filePath) => {
    if (!filePath) return false
    shell.showItemInFolder(String(filePath))
    return true
  })

  /* 导出目录选择：弹系统目录选择框，返回所选目录（导出音频等文件时保存到这里） */
  ipcMain.handle('export:choose-dir', async (event, currentDir) => {
    const win = getMainWindow() || BrowserWindow.fromWebContents(event.sender)
    const preferred = String(currentDir || '').trim()
    const result = await dialog.showOpenDialog(win, {
      title: '选择导出目录',
      buttonLabel: '选择此目录',
      defaultPath: preferred && existsSync(preferred) ? preferred : app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths || !result.filePaths.length) return { canceled: true }
    return { canceled: false, dir: result.filePaths[0] }
  })

  /* 把渲染层下载好的文件写入所选导出目录；同名文件不覆盖，自动改成「名称 (1).ext」 */
  ipcMain.handle('export:save-to-dir', async (_event, payload) => {
    const dir = String((payload && payload.dir) || '').trim()
    if (!dir) throw new Error('请先选择导出目录')
    const rawName = basename(String((payload && payload.fileName) || 'export.bin'))
    const safeName = rawName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'export.bin'
    const data = payload && payload.data
    if (!data) throw new Error('没有收到文件内容')
    mkdirSync(dir, { recursive: true })
    let target = join(dir, safeName)
    if (existsSync(target)) {
      const dot = safeName.lastIndexOf('.')
      const stem = dot > 0 ? safeName.slice(0, dot) : safeName
      const ext = dot > 0 ? safeName.slice(dot) : ''
      let index = 1
      do {
        target = join(dir, `${stem} (${index})${ext}`)
        index += 1
      } while (existsSync(target) && index < 1000)
    }
    writeFileSync(target, Buffer.from(data))
    return { ok: true, path: target, dir, fileName: basename(target) }
  })

  ipcMain.handle('media:status', () => getMediaStatus())

  /* 检查更新：并发读取 CNB / GitHub / Cloudflare 下载代理 / 自建接口服务的 update.json，取版本最高者（同版本优先 CNB）；
   * 结果里的 url / sha256 / 候选下载源缓存为 pendingUpdate，下面的安装只认这一份记录。
   * 同一时间只跑一个检查任务：自动检查与设置页手动检查并发时共用同一次请求与结果 */
  ipcMain.handle('update:check', (_event, baseUrl) => {
    if (updateCheckTask) return updateCheckTask
    updateCheckTask = (async () => {
      const result = await resolveUpdate({
        current: app.getVersion(),
        baseUrl,
        repo: process.env.VOXNOTE_UPDATE_REPO || UPDATE_REPO,
        cdnBase: process.env.VOXNOTE_UPDATE_CDN || UPDATE_CDN_BASE,
        cnbRepo: process.env.VOXNOTE_UPDATE_CNB || UPDATE_CNB_REPO,
        fetchImpl: updateFetch,
        onProgress: (payload) => sendUpdateEvent('update:check-progress', payload)
      })
      /* url / sha256 / 候选下载源都缓存在主进程，安装时只认这一份记录 */
      pendingUpdate = result.available
        ? { url: result.url, sha256: result.sha256, version: result.version, candidates: result.mirrors || [result.url] }
        : null
      return result
    })().finally(() => {
      updateCheckTask = null
    })
    return updateCheckTask
  })

  /* 下载安装包：先探测所有候选源（CNB 探测成功时优先，其余按测速排序：GitHub / Cloudflare 代理），逐个尝试并在每个源下载后校验 SHA-256，
   * 校验通过才交给系统安装；全程广播 update:progress 阶段、进度与速度给所有窗口；全部失败时删除临时文件并报错。
   * 同一时间只允许一个下载安装任务：另一处再次点击时复用当前任务，不再并行下载同一文件 */
  ipcMain.handle('update:install', (event, url) => {
    if (updateInstallTask) return updateInstallTask
    updateInstallTask = (async () => {
      const target = String(url || '')
      if (!/^https?:/i.test(target)) throw new Error('安装包地址不合法')
      const pending = pendingUpdate
      if (!pending || pending.url !== target) throw new Error('安装地址与最近一次检查更新结果不一致，请重新检查更新')
      if (!/^[0-9a-f]{64}$/.test(pending.sha256 || '')) throw new Error('更新信息缺少安装包校验值（sha256），已拒绝安装')
      const candidates = Array.isArray(pending.candidates) && pending.candidates.includes(pending.url)
        ? pending.candidates.filter((item) => /^https?:/i.test(item))
        : [pending.url]
      const progress = (payload) => sendUpdateEvent('update:progress', payload)

      progress({ phase: 'probing', message: '正在选择最快的下载源…' })
    const ordered = await rankDownloadCandidates(candidates, { fetchImpl: updateFetch })

    const dir = join(app.getPath('userData'), 'updates')
    mkdirSync(dir, { recursive: true })
    const name = basename(new URL(target).pathname) || `VoxNote-${Date.now()}.exe`
    const filePath = join(dir, name)

    const failures = []
    let downloaded = false
    for (let index = 0; index < ordered.length; index += 1) {
      const source = ordered[index]
      const sourceHost = updateHost(source)
      try {
        progress({
          phase: 'connecting',
          source: sourceHost,
          attempt: index + 1,
          attempts: ordered.length,
          loaded: 0,
          totalBytes: 0,
          percent: 0,
          speed: 0
        })
        await downloadUpdateFile(source, filePath, (p) => {
          progress({
            phase: 'downloading',
            source: sourceHost,
            attempt: index + 1,
            attempts: ordered.length,
            loaded: p.loaded,
            totalBytes: p.total,
            percent: p.total ? Math.min(100, Math.round((p.loaded / p.total) * 1000) / 10) : null,
            speed: p.speed
          })
        })
        const size = statSync(filePath).size
        if (!size) throw new Error('下载为空')
        /* 静态目录对不存在的路径会回退到 index.html，这里用体积兜底，避免装成网页 */
        if (size < 5 * 1024 * 1024) throw new Error('安装包大小异常')
        /* 完整性校验：下载内容必须与 update.json 声明的 SHA-256 一致，防止代理/镜像被替换或损坏 */
        progress({ phase: 'verifying', source: sourceHost, loaded: size, totalBytes: size, percent: 100, speed: 0 })
        const actualSha = await sha256File(filePath)
        if (actualSha !== pending.sha256) throw new Error('SHA-256 不一致')
        downloaded = true
        break
      } catch (e) {
        failures.push(`${sourceHost}: ${(e && e.message) || e}`)
        await unlink(filePath).catch(() => {})
        if (index < ordered.length - 1) {
          progress({
            phase: 'retry',
            message: `${sourceHost} 下载失败或过慢（${(e && e.message) || e}），正在换下一个下载源…`
          })
        }
      }
    }
    if (!downloaded) {
      progress({ phase: 'failed', message: failures.join('；') })
      throw new Error(`安装包下载或校验失败（${failures.join('；')}）`)
    }

    pendingUpdate = null
    const finalSize = statSync(filePath).size
    progress({ phase: 'launching', loaded: finalSize, totalBytes: finalSize, percent: 100, speed: 0, message: '下载完成，正在启动安装程序…' })
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win && !win.isDestroyed()) win.hide()
    /* 安装程序起来后退出当前版本，避免文件被占用 */
    await shell.openPath(filePath)
    setTimeout(() => app.quit(), 1200)
      return { filePath, size: finalSize, sha256: pending.sha256 }
    })().finally(() => {
      updateInstallTask = null
    })
    return updateInstallTask
  })

  /* 剪贴板走主进程：窗口失焦时渲染层的 Clipboard API 会直接拒绝 */
  ipcMain.handle('clipboard:write', (_event, text) => {
    clipboard.writeText(String(text || ''))
    return true
  })

  /* 系统通知：会后识别完成等需要应用最小化时也能感知，点击聚焦主窗口 */
  ipcMain.handle('notify', (_event, payload) => {
    if (!Notification.isSupported()) return false
    const title = String((payload && payload.title) || '声笺 VOXNOTE')
    const body = String((payload && payload.body) || '')
    const item = new Notification({ title, body })
    item.on('click', () => {
      const win = getMainWindow()
      if (!win) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    })
    item.show()
    return true
  })

  /* ---------- 语音识别模型管理（Qwen3-ASR 0.6B / 1.7B）----------
   * 主流程：应用内一键下载到本地模型目录并自动校验、安装；
   * 网络失败时回退手动下载：把文件放进本地模型目录（models/asr/manual）后扫描导入，或直接选文件导入；模型可随时删除。 */
  const modelStatusReady = async () => {
    await ensureHardwareProfile()
    return modelStatus()
  }
  ipcMain.handle('captions:model-status', modelStatusReady)
  ipcMain.handle('asr:model-status', modelStatusReady)

  /* 选择并导入模型文件（.gguf 或整包 .zip：自动取出其中的 GGUF，校验大小与 SHA-256 后放进对应模型目录）；
   * presetPath 仅供自动化测试直接传文件路径，界面调用时不传参、弹系统文件选择框 */
  ipcMain.handle('captions:model-import', async (_event, modelId, presetPath) => {
    let targetId = findModel(modelId) ? modelId : resolveCaptionModel().id
    let filePath = typeof presetPath === 'string' && presetPath ? presetPath : ''
    /* 兼容旧调用：第二个参数位置直接传了文件路径 */
    if (!findModel(modelId) && typeof modelId === 'string' && modelId) {
      filePath = modelId
    }
    const model = findModel(targetId)
    if (!model) return { canceled: false, ok: false, error: '未知的语音识别模型', status: modelStatus() }
    if (!filePath) {
      const win = getMainWindow()
      const result = await dialog.showOpenDialog(win, {
        title: `选择 ${model.displayName} 模型文件`,
        buttonLabel: '导入',
        properties: ['openFile'],
        filters: [{ name: '模型文件 (*.gguf; *.zip)', extensions: ['gguf', 'zip'] }]
      })
      if (result.canceled || !result.filePaths || !result.filePaths.length) return { canceled: true }
      filePath = result.filePaths[0]
    }
    await ensureHardwareProfile()
    /* 导入前停掉正在运行的识别引擎，避免替换它正在加载的模型 */
    await stopCaptionEngine()
    await stopPostEngine()
    try {
      const res = await importModelFile(filePath, model.id)
      return { canceled: false, modelId: model.id, ...res, status: modelStatus() }
    } catch (e) {
      return { canceled: false, modelId: model.id, ok: false, error: (e && e.message) || String(e), status: modelStatus() }
    }
  })

  /* 应用内自动下载模型：依次尝试可用下载源，带进度地下载并自动校验、安装到应用本地模型目录。
   * 全部来源失败时返回 ok:false + manual:true，界面自动展开手动下载兜底面板。 */
  ipcMain.handle('captions:model-download', async (_event, modelId) => {
    const target = findModel(modelId) || resolveCaptionModel()
    const model = findModel(target.id)
    if (!model) return { canceled: false, ok: false, error: '未知的语音识别模型', status: modelStatus() }
    await ensureHardwareProfile()
    /* 下载完成会替换模型文件，先停掉正在使用模型的引擎 */
    await stopCaptionEngine()
    await stopPostEngine()
    try {
      const res = await downloadModel(model.id)
      return { canceled: false, modelId: model.id, ...res, status: modelStatus() }
    } catch (e) {
      const canceled = Boolean(e && e.canceled)
      return {
        canceled,
        ok: false,
        modelId: model.id,
        manual: canceled ? false : true,
        error: (e && e.message) || String(e),
        status: modelStatus()
      }
    }
  })

  ipcMain.handle('captions:model-download-cancel', async (_event, modelId) => ({
    ok: cancelModelDownload(modelId)
  }))

  /* 打开应用本地模型目录（models/asr/manual），手动下载的模型放这里不会被浏览器下载目录清理影响 */
  ipcMain.handle('captions:model-open-folder', async () => {
    const dir = ensureManualDir()
    const error = await shell.openPath(dir)
    return { ok: !error, path: dir, error: error || '' }
  })

  /* 扫描本地模型目录（manual/ 与目标模型目录）里的 .gguf / .zip 并导入校验 */
  ipcMain.handle('captions:model-scan-manual', async (_event, modelId) => {
    const target = findModel(modelId) || resolveCaptionModel()
    const model = findModel(target.id)
    if (!model) return { canceled: false, ok: false, manual: true, error: '未知的语音识别模型', status: modelStatus() }
    await ensureHardwareProfile()
    await stopCaptionEngine()
    await stopPostEngine()
    try {
      const res = await scanManualModel(model.id)
      return { canceled: false, modelId: model.id, ...res, status: modelStatus() }
    } catch (e) {
      return {
        canceled: false,
        modelId: model.id,
        ok: false,
        manual: true,
        error: (e && e.message) || String(e),
        status: modelStatus()
      }
    }
  })

  ipcMain.handle('captions:model-remove', async (_event, modelId) => {
    const target = findModel(modelId) || resolveCaptionModel()
    await ensureHardwareProfile()
    await stopCaptionEngine()
    await stopPostEngine()
    return removeModel(target.id)
  })

  /* 切换模型分工：captionModelId = 实时字幕模型；postModelId = 会后识别模型（'auto' 优先高精度） */
  ipcMain.handle('captions:model-select', async (_event, selection) => {
    await ensureHardwareProfile()
    const patch = {}
    if (selection && selection.captionModelId !== undefined) {
      const model = findModel(selection.captionModelId)
      if (!model) throw new Error('未知的语音识别模型')
      if (!isModelInstalled(model.id)) throw new Error(`请先下载 ${model.displayName} 模型`)
      patch.captionModelId = model.id
    }
    if (selection && selection.postModelId !== undefined) {
      if (selection.postModelId === 'auto') {
        patch.postModelId = 'auto'
      } else {
        const model = findModel(selection.postModelId)
        if (!model) throw new Error('未知的语音识别模型')
        if (!isModelInstalled(model.id)) throw new Error(`请先下载 ${model.displayName} 模型`)
        patch.postModelId = model.id
      }
    }
    const switchingCaption =
      patch.captionModelId !== undefined &&
      captionSession &&
      captionSession.modelId &&
      captionSession.modelId !== patch.captionModelId
    setModelPrefs(patch)
    if (switchingCaption) {
      const sender = captionSession.sender
      await stopCaptionEngine()
      try {
        if (sender && !sender.isDestroyed()) {
          sender.send('captions:event', {
            type: 'status',
            state: 'error',
            message: '已切换语音识别模型，请重新开启实时字幕'
          })
        }
      } catch {
        /* 窗口已关闭时忽略 */
      }
    }
    return modelStatus()
  })

  /* 启动实时字幕引擎：校验实时字幕模型已安装 → 起 sidecar（加载 + GPU 预热）→ 等 ready 后返回；
   * 阶段与结果通过 captions:event（status/draft/final/discard）推回渲染层 */
  ipcMain.handle('captions:start', async (event, options) => {
    const model = resolveCaptionModel()
    if (!isModelInstalled(model.id)) {
      const sizeText = (model.sizeBytes / 1024 / 1024).toFixed(1)
      throw new Error(`尚未安装语音识别模型 ${model.displayName}（约 ${sizeText} MB），请先下载模型`)
    }
    if (captionSession && captionSession.host && captionSession.host.alive && captionSession.modelId === model.id) {
      return { ok: true, already: true, ...captionInfo(captionSession.host), modelId: model.id, modelName: model.displayName }
    }
    await stopCaptionEngine()
    const sender = event.sender
    const send = (payload) => {
      try {
        if (sender && !sender.isDestroyed()) sender.send('captions:event', payload)
      } catch {
        /* 窗口关闭后忽略 */
      }
    }
    const logPath = join(app.getPath('userData'), 'logs', 'asr-host.log')
    const host = new AsrHost({
      runtimeDir: runtimeDir(),
      modelPath: modelFilePath(model.id),
      logPath,
      device: process.env.VOXNOTE_ASR_DEVICE || 'auto'
    })
    send({ type: 'status', state: 'starting', message: `正在加载 ${model.displayName} 模型…` })
    host.onExit = (code) => {
      if (captionSession && captionSession.host === host) {
        const current = captionSession
        captionSession = null
        try {
          if (current.engine) current.engine.stop()
        } catch {
          /* 忽略 */
        }
        send({ type: 'status', state: 'error', message: `识别引擎意外退出（${code}），请重新开启字幕` })
      }
    }
    let ready
    try {
      ready = await host.start((warming) => {
        send({
          type: 'status',
          state: 'warming',
          message: `首次启动正在预热识别引擎（${warming.step}/${warming.total}）…`,
          step: warming.step,
          total: warming.total
        })
      })
    } catch (e) {
      await host.stop().catch(() => {})
      throw e
    }
    const vocabulary = options && Array.isArray(options.vocabulary) ? options.vocabulary : []
    const engine = new CaptionEngine({
      host,
      vocabulary,
      onEvent: (payload) => send(payload),
      onLog: (line) => console.warn(line)
    })
    captionSession = { host, engine, sender, modelId: model.id }
    const info = captionInfo(host)
    send({ type: 'status', state: 'ready', ...info })
    return { ok: true, ...info, modelId: model.id, modelName: model.displayName }
  })

  ipcMain.handle('captions:stop', async () => {
    await stopCaptionEngine()
    return { ok: true }
  })

  /* 渲染层按参会者分轨喂 16k PCM（约 320ms 一包）：{ pid, t } + Int16Array */
  ipcMain.on('captions:feed', (_event, meta, pcm) => {
    if (!captionSession || !captionSession.engine || !meta) return
    try {
      captionSession.engine.ingest(meta.pid, meta.t, pcm)
    } catch (e) {
      /* 个别坏包不影响整场字幕 */
    }
  })

  /* 会后识别：渲染层把重采样好的 16 kHz WAV 交过来，主进程用 Qwen3-ASR 本地模型离线 VAD 切句识别；
   * 阶段与进度通过 asr:progress 推回渲染层（loading / recognizing），worker 再上报服务端展示 */
  ipcMain.handle('asr:recognize', async (event, buffer, options) => {
    const requested = findModel(options && options.modelId)
    const model = requested || resolvePostModel()
    if (!model) throw new Error('尚未安装会后识别模型，请到「设置 → 语音识别模型」下载并导入')
    if (!isModelInstalled(model.id)) {
      const sizeText = (model.sizeBytes / 1024 / 1024).toFixed(1)
      throw new Error(`尚未安装 ${model.displayName}（约 ${sizeText} MB），请到「设置 → 语音识别模型」下载并导入`)
    }
    const requestId = String((options && options.requestId) || randomUUID())
    const sender = event.sender
    const emit = (payload) => {
      try {
        if (sender && !sender.isDestroyed()) sender.send('asr:progress', { requestId, modelId: model.id, ...payload })
      } catch {
        /* 窗口关闭后忽略 */
      }
    }
    const wav = toBuffer(buffer)
    /* 本次识别期间不能让空闲回收把模型停掉 */
    if (postIdleTimer) {
      clearTimeout(postIdleTimer)
      postIdleTimer = null
    }
    emit({ phase: 'loading', percent: 0 })
    try {
      const host = await ensurePostHost(model.id, (warming) => {
        emit({ phase: 'loading', step: warming.step, total: warming.total, percent: 0 })
      })
      const result = await recognizePostAudio({
        host,
        wavBuffer: wav,
        vocabulary: options && Array.isArray(options.vocabulary) ? options.vocabulary : [],
        onProgress: (payload) => emit(payload)
      })
      return { ...result, engine: 'qwen3-asr', modelId: model.id, modelName: model.displayName }
    } finally {
      schedulePostIdleStop()
    }
  })

  /* 诊断结果落盘是可选项：只有显式给了路径才写，默认仍然只在页面内展示 */
  ipcMain.handle('poc:report', (_event, report) => {
    const target = process.env.VOXNOTE_POC_REPORT
    if (!target) return { saved: false }
    writeFileSync(target, JSON.stringify(report, null, 2), 'utf8')
    return { saved: true, path: target }
  })

  ipcMain.handle('poc:config', () => ({
    mode: 'app',
    perm: 'main-handler',
    fakeMic: process.env.VOXNOTE_POC_FAKE_MIC === '1',
    userId: process.env.VOXNOTE_POC_USER || 'poc_user_1',
    roomId: Number(process.env.VOXNOTE_POC_ROOM || 0),
    roomStayMs: Number(process.env.VOXNOTE_POC_STAY_MS || 0),
    reportPath: process.env.VOXNOTE_POC_REPORT || '',
    platform: process.platform,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      v8: process.versions.v8
    },
    permissionNote: getMediaStatus().media,
    credentials: pocCredentials()
  }))

  /* 会中桌面能力：全局快捷键、置顶悬浮窗、托盘常驻 */
  ipcMain.handle('shortcuts:register', () => registerShortcuts())
  ipcMain.handle('shortcuts:unregister', () => {
    unregisterShortcuts()
    return true
  })
  ipcMain.handle('shortcuts:status', () => ({ items: getShortcutStatus() }))

  ipcMain.handle('float:open', (_event, state) => openFloat(state))
  ipcMain.handle('float:close', () => closeFloat())
  ipcMain.handle('float:update', (_event, state) => updateFloat(state))
  ipcMain.handle('float:get-state', () => getFloatState())
  ipcMain.handle('float:action', (_event, payload) => handleFloatAction(payload))

  ipcMain.handle('tray:enable', (_event, state) => enableTray(state))
  ipcMain.handle('tray:update', (_event, state) => updateTray(state))
  ipcMain.handle('tray:disable', () => disableTray())

  /* 最小化 = 最小化到托盘（会中同时自动呼出悬浮窗；托盘不可用才退回系统最小化） */
  ipcMain.handle('window:minimize', () => minimizeMainToTray())

  handleWindow('window:toggle-maximize', (win) => {
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  handleWindow('window:close', (win) => win.close())

  /* 用系统默认浏览器打开外部链接（模型下载地址等），只允许 http/https */
  ipcMain.handle('system:open-external', (_event, url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false
    shell.openExternal(url).catch(() => {})
    return true
  })

  ipcMain.handle('window:is-maximized', (event) => {
    const win = getMainWindow() || BrowserWindow.fromWebContents(event.sender)
    return Boolean(win && !win.isDestroyed() && win.isMaximized())
  })

  /* 渲染层关闭确认弹窗的选择：tray = 隐藏到托盘（会议中同时自动呼出悬浮窗），quit = 退出程序 */
  ipcMain.handle('window:resolve-close', (_event, action) => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return false
    if (action === 'tray') {
      /* 会中已有托盘就直接复用；非会议期间临时建一个“显示主窗口 / 退出”托盘，否则隐藏后无处恢复 */
      const trayReady = ensureIdleTray()
      if (!trayReady) return { ok: false, error: '系统托盘不可用，无法最小化到托盘' }
      hideMainWindowToTray()
      showFloatAuto()
      return { ok: true }
    }
    if (action === 'quit') {
      quitApp()
      return { ok: true }
    }
    return { ok: false, error: '未知操作' }
  })

  /* 渲染层完成“主持人优雅结束会议”后通知主进程真正退出 */
  ipcMain.handle('window:confirm-quit', () => {
    finishQuit('renderer')
    return true
  })
}
