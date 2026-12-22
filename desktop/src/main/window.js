/* 主进程 · 窗口管理
 * 只做桌面壳该做的事：单主窗口、加载渲染层、拦截外链与新窗口。
 * 后续 RTC / 录音 / 数据库等能力统一在 src/main/ipc.js 扩展，不在此文件扩散。
 */
import { app, BrowserWindow, Notification, screen, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ORIGIN } from './protocol.js'

/* electron-vite 在 dev 模式注入渲染层地址；打包后走 app:// 自定义协议 */
const DEV_SERVER_URL = process.env.ELECTRON_RENDERER_URL

/* 注意：Electron 45 起用 `electron .` 启动时 app.isPackaged 也返回 true，
 * 开发态必须以 process.defaultApp 为准，否则 DevTools、菜单和诊断页都会被误判成生产环境 */
const isDevRuntime = process.defaultApp === true || !app.isPackaged
const isDev = isDevRuntime && Boolean(DEV_SERVER_URL)

/* 兼容性诊断页：只在开发态可用，不随安装包分发 */
const isPocMode = isDevRuntime && process.env.VOXNOTE_POC === '1'

let mainWindow = null
/* 会中标记：会议进行中隐藏到托盘时弹一次“会议仍在继续”提示 */
let meetingActive = false
let forceQuit = false
let trayHintShown = false

export function setMeetingActive(active) {
  meetingActive = Boolean(active)
  if (meetingActive) trayHintShown = false
}

export function setForceQuit(flag) {
  forceQuit = Boolean(flag)
}

/* 隐藏主窗口到托盘：由渲染层的关闭确认弹窗（选“最小化到托盘”）或托盘逻辑调用 */
export function hideMainWindowToTray() {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return false
  win.hide()
  showTrayHintOnce()
  return true
}

function sendMaximizedState() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('window:maximized', mainWindow.isMaximized())
}

function showTrayHintOnce() {
  if (trayHintShown) return
  trayHintShown = true
  if (!Notification.isSupported()) return
  try {
    const item = new Notification({
      title: '声笺 VOXNOTE',
      body: '会议进行中，已最小化到托盘，会议、录音与字幕不会中断'
    })
    item.on('click', () => {
      const win = getMainWindow()
      if (!win) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    })
    item.show()
  } catch (e) {
    /* 通知不可用时静默 */
  }
}

/* 任务栏 / 窗口图标：打包后由 electron-builder 的 extraResources 放在 resources/icon.png，
 * 开发态用源码目录 desktop/build/icon.png（避免打包后路径失效退回 Electron 默认图标） */
const WINDOW_ICON = isDevRuntime ? join(__dirname, '../../build/icon.png') : join(process.resourcesPath, 'icon.png')

function isExternal(url) {
  return /^https?:\/\//i.test(url)
}

export function getMainWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

export function isDevRuntimeMode() {
  return isDevRuntime
}

export function createMainWindow() {
  const existing = getMainWindow()
  if (existing) return existing

  /* 初始尺寸按主屏工作区收敛，兼容 1366×768@125%（逻辑宽约 1092px）等小屏；
   * 最小宽度放宽到 1040，此时渲染层自动切为紧凑侧栏 */
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const initialWidth = Math.max(1040, Math.min(1440, workArea.width - 48))
  const initialHeight = Math.max(600, Math.min(900, workArea.height - 48))

  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 1040,
    minHeight: 600,
    show: false,
    /* 去掉原生标题栏：由渲染层自绘与整体 UI 一致的标题栏（最小化/最大化/关闭在右上角）；
     * POC 诊断页保留原生窗口框便于开发调试 */
    frame: isPocMode,
    backgroundColor: isPocMode ? '#0b0d12' : '#f5f7fb',
    title: isPocMode ? 'TRTC 兼容性 POC' : '声笺 VOXNOTE',
    icon: existsSync(WINDOW_ICON) ? WINDOW_ICON : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // 生产环境关闭 DevTools；开发环境保留以便调试
      devTools: isDevRuntime,
      // 关闭后台节流：窗口失焦/最小化时仍保持计时与渲染节奏
      backgroundThrottling: false
    }
  })

  // 首帧就绪后再显示，避免白屏闪烁
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.show()
  })

  // 诊断页把渲染进程日志转打到终端，无 DevTools 时也能看到每一项结论
  if (isPocMode) {
    mainWindow.webContents.on('console-message', (event, level, message) => {
      const text = typeof message === 'string' ? message : event.message
      console.log(`[poc:renderer] ${text}`)
    })
  }

  /* 关闭主窗口：一律先拦截，交给渲染层弹“最小化到托盘 / 退出程序 / 取消”确认框
   * （渲染层按用户设置直接回传选择；确认退出时先 setForceQuit(true) 再 app.quit，放行本次 close） */
  mainWindow.on('close', (event) => {
    if (forceQuit) return
    event.preventDefault()
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.webContents.send('window:close-requested')
  })

  mainWindow.on('maximize', sendMaximizedState)
  mainWindow.on('unmaximize', sendMaximizedState)

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 新窗口一律交给系统浏览器，不在应用内开新窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  // 只允许停留在应用自身页面（dev server 或 app:// 产物），其余跳转外抛
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_SERVER_URL) : url.startsWith(APP_ORIGIN)
    if (allowed) return
    event.preventDefault()
    if (isExternal(url)) shell.openExternal(url)
  })

  if (isPocMode) {
    mainWindow.loadURL(`${APP_ORIGIN}/poc/index.html`)
  } else if (isDev) {
    mainWindow.loadURL(DEV_SERVER_URL)
  } else {
    mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
  }

  return mainWindow
}
