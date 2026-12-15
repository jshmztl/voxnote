/* 主进程 · 窗口管理
 * 只做桌面壳该做的事：单主窗口、加载渲染层、拦截外链与新窗口。
 * 后续 RTC / 录音 / 数据库等能力统一在 src/main/ipc.js 扩展，不在此文件扩散。
 */
import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { APP_ORIGIN } from './protocol.js'

/* electron-vite 在 dev 模式注入渲染层地址；打包后走 app:// 自定义协议 */
const DEV_SERVER_URL = process.env.ELECTRON_RENDERER_URL
const isDev = !app.isPackaged && Boolean(DEV_SERVER_URL)

/* 兼容性诊断页：只在开发态可用，不随安装包分发 */
const isPocMode = !app.isPackaged && process.env.VOXNOTE_POC === '1'

let mainWindow = null

function isExternal(url) {
  return /^https?:\/\//i.test(url)
}

export function getMainWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

export function createMainWindow() {
  const existing = getMainWindow()
  if (existing) return existing

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    backgroundColor: isPocMode ? '#0b0d12' : '#f5f7fb',
    title: isPocMode ? 'TRTC 兼容性 POC' : '声笺 VOXNOTE',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // 生产环境关闭 DevTools；开发环境保留以便调试
      devTools: !app.isPackaged,
      // 关闭后台节流：窗口失焦/最小化时仍保持计时与渲染节奏
      backgroundThrottling: false
    }
  })

  // 首帧就绪后再显示，避免白屏闪烁
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.show()
  })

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
