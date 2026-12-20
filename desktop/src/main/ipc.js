/* 主进程 · IPC 入口
 * 桌面壳契约：应用信息 + 窗口控制 + 数据接口（voxnote:api）+ 媒体权限状态 + POC 配置。
 * 数据接口按请求路径复用 server 的 REST 契约，渲染层无需感知 HTTP。
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, net, Notification, shell } from 'electron'
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createHash, randomUUID } from 'node:crypto'
import { rankDownloadCandidates, resolveUpdate, UPDATE_CDN_BASE, UPDATE_CNB_REPO, UPDATE_REPO } from './update.js'
import { getMainWindow, hideMainWindowToTray } from './window.js'
import { handleApiRequest } from './api.js'
import { getMediaStatus } from './permissions.js'
import { getDatabase } from './db.js'
import { recognizeWaveFile } from './speech.js'
import { importModelFile, isModelInstalled, modelDir, modelStatus, removeModel, runtimeDir } from './asr-model.js'
import { AsrHost } from './asr-host.js'
import { CaptionEngine } from './caption-engine.js'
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
  quitApp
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
   * 结果里的 url / sha256 / 候选下载源缓存为 pendingUpdate，下面的安装只认这一份记录 */
  ipcMain.handle('update:check', async (_event, baseUrl) => {
    const result = await resolveUpdate({
      current: app.getVersion(),
      baseUrl,
      repo: process.env.VOXNOTE_UPDATE_REPO || UPDATE_REPO,
      cdnBase: process.env.VOXNOTE_UPDATE_CDN || UPDATE_CDN_BASE,
      cnbRepo: process.env.VOXNOTE_UPDATE_CNB || UPDATE_CNB_REPO,
      fetchImpl: updateFetch
    })
    /* url / sha256 / 候选下载源都缓存在主进程，安装时只认这一份记录 */
    pendingUpdate = result.available
      ? { url: result.url, sha256: result.sha256, version: result.version, candidates: result.mirrors || [result.url] }
      : null
    return result
  })

  /* 下载安装包：先探测所有候选源（CNB 探测成功时优先，其余按测速排序：GitHub / Cloudflare 代理），逐个尝试并在每个源下载后校验 SHA-256，
   * 校验通过才交给系统安装；全程通过 update:progress 向设置页推送阶段、进度与速度；全部失败时删除临时文件并报错 */
  ipcMain.handle('update:install', async (event, url) => {
    const target = String(url || '')
    if (!/^https?:/i.test(target)) throw new Error('安装包地址不合法')
    const pending = pendingUpdate
    if (!pending || pending.url !== target) throw new Error('安装地址与最近一次检查更新结果不一致，请重新检查更新')
    if (!/^[0-9a-f]{64}$/.test(pending.sha256 || '')) throw new Error('更新信息缺少安装包校验值（sha256），已拒绝安装')
    const candidates = Array.isArray(pending.candidates) && pending.candidates.includes(pending.url)
      ? pending.candidates.filter((item) => /^https?:/i.test(item))
      : [pending.url]
    const sender = event.sender
    const progress = (payload) => {
      try {
        if (sender && !sender.isDestroyed()) sender.send('update:progress', payload)
      } catch {
        /* 窗口关闭后忽略 */
      }
    }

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

  /* ---------- 会中实时字幕：Qwen3-ASR-0.6B 本地模型（应用不下载；界面给官方/国内地址，用户下载后自行导入，可删除） ---------- */
  ipcMain.handle('captions:model-status', () => modelStatus())

  /* 选择并导入模型文件（.gguf 或整包 .zip：自动取出其中的 GGUF，校验大小与 SHA-256 后放进用户模型目录）；
   * presetPath 仅供自动化测试直接传文件路径，界面调用时不传参、弹系统文件选择框 */
  ipcMain.handle('captions:model-import', async (_event, presetPath) => {
    let filePath = typeof presetPath === 'string' && presetPath ? presetPath : ''
    if (!filePath) {
      const win = getMainWindow()
      const result = await dialog.showOpenDialog(win, {
        title: '选择语音识别模型文件',
        buttonLabel: '导入',
        properties: ['openFile'],
        filters: [{ name: '模型文件 (*.gguf; *.zip)', extensions: ['gguf', 'zip'] }]
      })
      if (result.canceled || !result.filePaths || !result.filePaths.length) return { canceled: true }
      filePath = result.filePaths[0]
    }
    /* 导入前停掉正在运行的识别引擎，避免替换它正在加载的模型 */
    await stopCaptionEngine()
    try {
      const res = await importModelFile(filePath)
      return { canceled: false, ...res, status: modelStatus() }
    } catch (e) {
      return { canceled: false, ok: false, error: (e && e.message) || String(e), status: modelStatus() }
    }
  })

  ipcMain.handle('captions:model-remove', async () => {
    await stopCaptionEngine()
    return removeModel()
  })

  /* 启动识别引擎：校验模型已安装 → 起 sidecar（加载 + GPU 预热）→ 等 ready 后返回；
   * 阶段与结果通过 captions:event（status/draft/final/discard）推回渲染层 */
  ipcMain.handle('captions:start', async (event, options) => {
    if (!isModelInstalled()) throw new Error('尚未下载语音识别模型，请先下载（约 0.9GB）')
    if (captionSession && captionSession.host && captionSession.host.alive) {
      return { ok: true, already: true, ...captionInfo(captionSession.host) }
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
      modelDir: modelDir(),
      logPath,
      device: process.env.VOXNOTE_ASR_DEVICE || 'auto'
    })
    send({ type: 'status', state: 'starting', message: '正在加载语音识别模型…' })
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
    captionSession = { host, engine, sender }
    const info = captionInfo(host)
    send({ type: 'status', state: 'ready', ...info })
    return { ok: true, ...info }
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

  /* 会后识别：渲染层把重采样好的 16 kHz WAV 交过来，主进程调离线引擎逐句识别 */
  ipcMain.handle('asr:recognize', (_event, buffer, options) =>
    recognizeWaveFile(buffer, { sampleRate: Number((options && options.sampleRate) || 16000) })
  )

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
}
