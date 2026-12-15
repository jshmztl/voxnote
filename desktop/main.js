/**
 * TRTC Web SDK × Electron 兼容性 POC —— 主进程
 *
 * 这个文件只服务于 POC，不进入业务构建。它做成可配置的"实验台"：
 *   POC_LOAD   dev | dev-lan | file | file-esm | app | app-dev | app-file
 *   POC_PERM   handler（注册权限处理器并放行麦克风）| none（不注册）| deny（显式拒绝）
 *   POC_FAKE_MIC 1 时启用 Chromium 假麦克风，用于无声卡环境
 *   POC_AUTO   1 时运行完自动退出（CI / 批量跑），否则窗口保留给人看
 */
import { app, BrowserWindow, ipcMain, session, protocol, net, systemPreferences } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.dirname(ROOT)
const MODE = process.env.POC_LOAD || 'dev'
const PERM = process.env.POC_PERM || 'handler'
const AUTO = process.env.POC_AUTO === '1'
const FAKE_MIC = process.env.POC_FAKE_MIC === '1'
const LABEL = process.env.POC_LABEL || MODE
const REPORT_TIMEOUT = Number(process.env.POC_REPORT_TIMEOUT || 90000)
const DEV_PORT = Number(process.env.POC_DEV_PORT || 5180)
const APP_DEV_PORT = Number(process.env.POC_APP_DEV_PORT || 5180)
const IS_APP_MODE = MODE === 'app-dev' || MODE === 'app-file'

const consoleBuffer = []
let reportSaved = false
let activeWin = null
let reportTimer = null

/* ------------------------------------------------------------------ */
/* 命令行开关：麦克风假设备 / 自动播放 / 无 GPU                          */
/* ------------------------------------------------------------------ */
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
if (MODE === 'dev-lan') {
  // 容器里配了 http_proxy，内网 IP 会被代理拦掉，这一项实验必须直连
  app.commandLine.appendSwitch('no-proxy-server')
}
if (FAKE_MIC) {
  // 容器里没有 /dev/snd，用 Chromium 内置假设备验证采集链路
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  // 默认假设备是静音，喂一个本地 wav 才能验证"音量>0"，否则只能验证"能开麦"
  const fakeAudioFile = process.env.POC_FAKE_AUDIO_FILE
  if (fakeAudioFile && fs.existsSync(fakeAudioFile)) {
    app.commandLine.appendSwitch('use-file-for-fake-audio-capture', fakeAudioFile)
    console.log(`[main] 假麦克风输入文件：${fakeAudioFile}`)
  }
  console.log('[main] 启用假麦克风：use-fake-device-for-media-stream')
}
if (process.env.POC_NO_GPU === '1') {
  app.disableHardwareAcceleration()
  console.log('[main] 已禁用硬件加速（POC_NO_GPU=1）')
}
if (typeof process.getuid === 'function' && process.getuid() === 0) {
  app.commandLine.appendSwitch('no-sandbox')
  console.log('[main] 以 root 运行，追加 --no-sandbox')
}

/* app:// 自定义协议：验证"安全上下文 + 无 CORS 限制"的生产加载方案 */
if (MODE === 'app') {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
    }
  ])
}

/* ------------------------------------------------------------------ */
/* 权限：这是 Electron 里麦克风能不能用起来的关键配置                     */
/* ------------------------------------------------------------------ */
const permissionLog = { requests: [], checks: [] }

function configurePermissions () {
  const ses = session.defaultSession
  const note = { mode: PERM, handlerInstalled: false, checkHandlerInstalled: false, mediaAccess: null }

  if (PERM === 'handler' || PERM === 'deny') {
    ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const mediaTypes = details && details.mediaTypes ? details.mediaTypes : []
      // media / audioCapture 是麦克风；speaker-selection 是 TRTC.setCurrentSpeaker 切换扬声器所必需
      const allowed = ['media', 'audioCapture', 'speaker-selection']
      const allow = PERM === 'handler' && allowed.includes(permission)
      permissionLog.requests.push({ permission, mediaTypes, allow })
      console.log(`[perm] request permission=${permission} mediaTypes=${JSON.stringify(mediaTypes)} -> ${allow ? 'allow' : 'deny'}`)
      callback(allow)
    })
    ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      const allowed = ['media', 'audioCapture', 'speaker-selection']
      const allow = PERM === 'handler' && allowed.includes(permission)
      permissionLog.checks.push({ permission, requestingOrigin, allow })
      console.log(`[perm] check permission=${permission} origin=${requestingOrigin} -> ${allow ? 'allow' : 'deny'}`)
      return allow
    })
    note.handlerInstalled = true
    note.checkHandlerInstalled = true
  } else {
    console.log('[perm] 未注册任何权限处理器，观察 Electron 默认行为')
  }

  // 操作系统层面的麦克风授权（macOS 有弹窗 / 状态查询；Windows 可查状态；Linux 无该 API）
  try {
    if (typeof systemPreferences.getMediaAccessStatus === 'function') {
      const status = systemPreferences.getMediaAccessStatus('microphone')
      note.mediaAccess = { api: 'getMediaAccessStatus', status }
      console.log(`[perm] systemPreferences.getMediaAccessStatus('microphone') = ${status}`)
      if (process.platform === 'darwin' && typeof systemPreferences.askForMediaAccess === 'function' && status !== 'granted') {
        note.mediaAccess.askResult = null
        systemPreferences.askForMediaAccess('microphone').then((granted) => {
          note.mediaAccess.askResult = granted
          console.log(`[perm] askForMediaAccess('microphone') = ${granted}`)
        })
      }
    } else {
      note.mediaAccess = { api: 'unavailable', reason: `platform=${process.platform}，当前 Electron 未提供 getMediaAccessStatus` }
    }
  } catch (err) {
    note.mediaAccess = { api: 'error', message: String(err && err.message ? err.message : err) }
  }

  return note
}

/* ------------------------------------------------------------------ */
/* app:// 协议处理：从 dist 目录读文件                                   */
/* ------------------------------------------------------------------ */
function registerAppProtocol () {
  const distDir = path.join(ROOT, 'dist')
  protocol.handle('app', (request) => {
    const url = new URL(request.url)
    let pathname = decodeURIComponent(url.pathname || '/')
    if (pathname === '/' || pathname === '') pathname = '/index.html'
    const filePath = path.resolve(path.join(distDir, pathname))
    if (!filePath.startsWith(distDir + path.sep) && filePath !== distDir) {
      return new Response('forbidden', { status: 403 })
    }
    if (!fs.existsSync(filePath)) {
      return new Response('not found: ' + pathname, { status: 404 })
    }
    return net.fetch(pathToFileURL(filePath).toString())
  })
  console.log(`[app://] 已注册自定义协议，静态根目录 ${distDir}`)
}

/* ------------------------------------------------------------------ */
/* 加载目标                                                             */
/* ------------------------------------------------------------------ */
function resolveTarget () {
  switch (MODE) {
    case 'dev':
      return `http://localhost:${DEV_PORT}/`
    case 'dev-lan':
      // 用容器/局域网 IP 访问同一个 dev server，验证"非 localhost 的 http"是否还算安全上下文
      return process.env.POC_TARGET_URL || `http://localhost:${DEV_PORT}/`
    case 'file':
      return pathToFileURL(path.join(ROOT, 'static', 'static.html')).toString()
    case 'file-esm':
      // 故意用 Vite 默认 ESM 产物，验证 file:// 下的 ES Module 限制
      return pathToFileURL(path.join(ROOT, 'dist', 'index.html')).toString()
    case 'app':
      return 'app://voxnote-poc/index.html'
    case 'app-dev':
      return `http://localhost:${APP_DEV_PORT}/`
    case 'app-file':
      return pathToFileURL(path.join(REPO_ROOT, 'voxnote-vue', 'dist', 'index.html')).toString()
    default:
      throw new Error(`未知 POC_LOAD=${MODE}`)
  }
}

/* ------------------------------------------------------------------ */
/* 报告落盘 + 控制台摘要                                                */
/* ------------------------------------------------------------------ */
function sanitizeName (name) {
  return String(name).replace(/[^a-zA-Z0-9._-]+/g, '_')
}

async function captureScreenshot (label) {
  if (!activeWin || activeWin.isDestroyed()) return null
  try {
    // 等一帧渲染，避免截到诊断跑完之前的旧画面
    await new Promise((resolve) => setTimeout(resolve, 500))
    const image = await activeWin.webContents.capturePage()
    const dir = path.join(ROOT, 'reports')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `shot-${sanitizeName(label)}.png`)
    fs.writeFileSync(file, image.toPNG())
    return file
  } catch (err) {
    console.log(`[main] 截图失败：${err && err.message}`)
    return null
  }
}

function summarize (report, file) {
  const groups = { PASS: [], FAIL: [], BLOCKED: [], SKIP: [], INFO: [] }
  for (const item of report.results || []) {
    ;(groups[item.status] || groups.INFO).push(item)
  }
  console.log('')
  console.log(`=== POC ${report.label} | mode=${report.mode} perm=${report.perm} fakeMic=${report.fakeMic} ===`)
  console.log(`target=${report.target}`)
  for (const [status, items] of Object.entries(groups)) {
    for (const item of items) {
      console.log(`${status.padEnd(7)} ${item.id.padEnd(24)} ${item.detail}`)
    }
  }
  const total = Object.values(groups).reduce((n, list) => n + list.length, 0)
  console.log(`TOTALS  pass=${groups.PASS.length} fail=${groups.FAIL.length} blocked=${groups.BLOCKED.length} skip=${groups.SKIP.length} info=${groups.INFO.length} (${total})`)
  console.log(`REPORT  ${file}`)
  console.log('')
}

function saveReport (report) {
  if (reportSaved) return
  reportSaved = true
  if (reportTimer) clearTimeout(reportTimer)
  const dir = path.join(ROOT, 'reports')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const name = `${sanitizeName(report.label)}-${stamp}.json`
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, `latest-${sanitizeName(report.label)}.json`), JSON.stringify(report, null, 2) + '\n')
  summarize(report, file)
  if (AUTO) setTimeout(() => app.exit(0), 300)
}

function baseReport (extra) {
  return Object.assign({
    label: LABEL,
    mode: MODE,
    perm: PERM,
    fakeMic: FAKE_MIC,
    platform: process.platform,
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    target: null,
    startedAt: new Date().toISOString(),
    permissionLog,
    console: consoleBuffer.slice(-80),
    results: []
  }, extra || {})
}

/* ------------------------------------------------------------------ */
/* 页面探针：在真实应用页面里注入 SDK 并跑诊断（app-dev / app-file）      */
/* ------------------------------------------------------------------ */
async function runAppProbe (win, hostConfig) {
  const wc = win.webContents
  const report = baseReport()
  report.target = wc.getURL()
  const results = report.results

  const pageFacts = await wc.executeJavaScript(`(() => ({
    title: document.title,
    href: location.href,
    appChildren: (document.querySelector('#app') || {}).childElementCount || 0,
    bodyText: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 160),
    isSecureContext: window.isSecureContext === true,
    hasMediaDevices: !!navigator.mediaDevices
  }))()`)
  results.push({
    id: 'app-page',
    title: '真实应用页面加载',
    status: pageFacts.appChildren > 0 ? 'PASS' : 'FAIL',
    detail: pageFacts.appChildren > 0
      ? `页面已渲染（#app 子节点 ${pageFacts.appChildren} 个），title=${pageFacts.title}`
      : `页面未渲染，#app 为空；body 文本：${pageFacts.bodyText || '(空)'}`,
    data: pageFacts
  })

  const suiteSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'public', 'suite.js'), 'utf8')
  const trtcSrc = fs.readFileSync(path.join(ROOT, 'node_modules', 'trtc-sdk-v5', 'trtc.js'), 'utf8')

  try {
    await wc.executeJavaScript(suiteSrc)
    await wc.executeJavaScript(trtcSrc)
    const opts = {
      mode: MODE,
      perm: PERM,
      fakeMic: FAKE_MIC,
      source: 'umd trtc.js（注入真实应用页面）',
      host: hostConfig,
      placeholder: { sdkAppId: Number(process.env.POC_SDK_APP_ID || 1400000000) },
      assetsPath: process.env.POC_DENOISER_ASSETS || null
    }
    const suite = await wc.executeJavaScript(`window.__POC_SUITE__.run(${JSON.stringify(opts)})`, true)
    results.push(...(suite.results || []))
    report.env = suite.env
  } catch (err) {
    results.push({
      id: 'sdk-inject',
      title: '向真实应用页面注入 SDK',
      status: 'FAIL',
      detail: String(err && err.stack ? err.stack : err)
    })
  }

  report.finishedAt = new Date().toISOString()
  report.screenshot = await captureScreenshot(LABEL)
  saveReport(report)
}

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */
function wireDiagnostics (win) {
  const wc = win.webContents

  wc.on('console-message', (event, level, message, line, sourceId) => {
    const text = (event && typeof event === 'object' && typeof event.message === 'string')
      ? event.message
      : message
    const src = (event && typeof event === 'object' && event.sourceId) || sourceId || ''
    const lineNo = (event && typeof event === 'object' && event.lineNumber) || line || 0
    const entry = { level: level ?? (event && event.level), text: String(text), source: String(src), line: lineNo }
    consoleBuffer.push(entry)
    console.log(`[renderer] ${String(text)}${src ? ` (${src}:${lineNo})` : ''}`)
  })

  wc.on('did-fail-load', (event, code, description, url, isMainFrame) => {
    consoleBuffer.push({ level: 'error', text: `did-fail-load code=${code} ${description} ${url}` })
    console.log(`[main] did-fail-load code=${code} desc=${description} url=${url} mainFrame=${isMainFrame}`)
  })

  wc.on('preload-error', (event, preloadPath, error) => {
    console.log(`[main] preload-error ${preloadPath}: ${error && error.message}`)
  })

  wc.on('render-process-gone', (event, details) => {
    console.log(`[main] render-process-gone reason=${details && details.reason} exitCode=${details && details.exitCode}`)
  })

  if (AUTO) {
    wc.once('did-finish-load', () => {
      reportTimer = setTimeout(() => {
        if (reportSaved) return
        console.log('[main] 超时未收到渲染进程报告，写入兜底报告（含控制台日志）')
        const report = baseReport()
        report.target = wc.getURL()
        report.results = [{
          id: 'renderer-report',
          title: '渲染进程自检报告',
          status: 'FAIL',
          detail: `页面在 ${Math.round(REPORT_TIMEOUT / 1000)}s 内未返回诊断结果（可能脚本/模块未加载），详见 console 字段`,
          data: { url: wc.getURL() }
        }]
        report.finishedAt = new Date().toISOString()
        saveReport(report)
      }, REPORT_TIMEOUT)
    })
  }
}

async function createWindow (hostConfig) {
  const win = new BrowserWindow({
    width: 1200,
    height: 880,
    show: process.env.POC_HIDE !== '1',
    backgroundColor: '#0b0d12',
    title: 'TRTC × Electron 兼容性 POC',
    webPreferences: {
      preload: path.join(ROOT, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  activeWin = win
  wireDiagnostics(win)

  const target = resolveTarget()
  console.log(`[main] 加载 ${MODE}: ${target}`)
  try {
    await win.loadURL(target)
  } catch (err) {
    console.log(`[main] loadURL 失败：${err && err.message}`)
  }

  if (IS_APP_MODE) {
    // 等页面（含 Vue 挂载）稳定后再注入
    await new Promise((r) => setTimeout(r, 1800))
    await runAppProbe(win, hostConfig)
  }

  win.on('closed', () => {
    activeWin = null
  })
  return win
}

/* ------------------------------------------------------------------ */
/* 生命周期                                                             */
/* ------------------------------------------------------------------ */
let hostConfig = {}

ipcMain.on('poc:config', (event) => {
  event.returnValue = hostConfig
})

ipcMain.on('poc:log', (event, message) => {
  console.log(`[suite] ${message}`)
})

ipcMain.handle('poc:report', async (event, report) => {
  const enriched = Object.assign({}, report, {
    label: LABEL,
    mode: MODE,
    perm: PERM,
    fakeMic: FAKE_MIC,
    platform: process.platform,
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    target: activeWin ? activeWin.webContents.getURL() : null,
    permissionLog: { requests: permissionLog.requests, checks: permissionLog.checks },
    finishedAt: new Date().toISOString(),
    console: consoleBuffer.slice(-80)
  })
  enriched.screenshot = await captureScreenshot(LABEL)
  saveReport(enriched)
  return { ok: true, screenshot: enriched.screenshot }
})

app.whenReady().then(async () => {
  const permissionNote = configurePermissions()
  if (MODE === 'app') registerAppProtocol()

  hostConfig = {
    mode: MODE,
    perm: PERM,
    fakeMic: FAKE_MIC,
    label: LABEL,
    auto: AUTO,
    platform: process.platform,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      v8: process.versions.v8
    },
    permissionNote,
    denoiserAssets: process.env.POC_DENOISER_ASSETS || null,
    sdkAppId: Number(process.env.POC_SDK_APP_ID || 1400000000)
  }

  try {
    await createWindow(hostConfig)
  } catch (err) {
    const report = baseReport()
    report.results = [{ id: 'fatal', title: '主进程启动', status: 'FAIL', detail: String(err && err.stack ? err.stack : err) }]
    saveReport(report)
    if (AUTO) app.exit(1)
  }
})

app.on('window-all-closed', () => {
  if (AUTO) app.exit(0)
})

// 安全兜底：自动模式下即使渲染进程挂了也要退出并留下报告
if (AUTO) {
  setTimeout(() => {
    if (!reportSaved) {
      console.log('[main] 全局超时，写入兜底报告')
      const report = baseReport()
      report.results = [{ id: 'global-timeout', title: '整体流程', status: 'FAIL', detail: 'POC 未在超时时间内完成，详见 console 字段' }]
      saveReport(report)
    }
  }, REPORT_TIMEOUT + 20000)
}
