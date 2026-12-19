/* 主进程 · 会中桌面能力
 * 全局快捷键（仅会议中注册）、置顶悬浮窗、托盘常驻。
 * 渲染层只负责把会中状态经 IPC 推过来，动作经 IPC 回传渲染层执行。
 */
import { app, BrowserWindow, globalShortcut, Menu, Tray, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ORIGIN } from './protocol.js'
import { getMainWindow, isDevRuntimeMode, setForceQuit, setMeetingActive } from './window.js'

const DEV_SERVER_URL = process.env.ELECTRON_RENDERER_URL
const ICON_PATH = join(__dirname, '../../build/icon.png')

const SHORTCUT_DEFS = [
  { id: 'mute', accelerator: 'CommandOrControl+Shift+M' },
  { id: 'captions', accelerator: 'CommandOrControl+Shift+C' },
  { id: 'recording', accelerator: 'CommandOrControl+Shift+R' }
]

let shortcutStatus = SHORTCUT_DEFS.map((item) => ({ ...item, ok: false }))
let tray = null
let trayState = {}
let floatWindow = null
let floatState = {}

function sendToMain(channel, payload) {
  const win = getMainWindow()
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function showMainWindow() {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/* ---------- 全局快捷键 ---------- */

function unregisterShortcuts() {
  SHORTCUT_DEFS.forEach((item) => {
    try {
      globalShortcut.unregister(item.accelerator)
    } catch (e) {
      /* 未注册时注销失败可忽略 */
    }
  })
  shortcutStatus = SHORTCUT_DEFS.map((item) => ({ ...item, ok: false }))
}

function getShortcutStatus() {
  return shortcutStatus.map((item) => ({ ...item }))
}

function registerShortcuts() {
  unregisterShortcuts()
  shortcutStatus = SHORTCUT_DEFS.map((item) => {
    let ok = false
    try {
      ok = globalShortcut.register(item.accelerator, () => {
        sendToMain('room:shortcut', { id: item.id })
      })
    } catch (e) {
      ok = false
    }
    return { ...item, ok }
  })
  return { items: shortcutStatus }
}

/* ---------- 悬浮窗 ---------- */

function floatUrl() {
  if (isDevRuntimeMode() && DEV_SERVER_URL) return `${DEV_SERVER_URL}#/float`
  return `${APP_ORIGIN}/index.html#/float`
}

function pushFloatState() {
  if (!floatWindow || floatWindow.isDestroyed()) return
  floatWindow.webContents.send('float:state', floatState)
}

function openFloat(state) {
  floatState = state && typeof state === 'object' ? { ...state } : {}
  const existing = floatWindow && !floatWindow.isDestroyed() ? floatWindow : null
  if (existing) {
    pushFloatState()
    existing.showInactive()
    return { opened: true }
  }
  try {
    floatWindow = new BrowserWindow({
      width: 340,
      height: 156,
      minWidth: 320,
      minHeight: 140,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: '#12151c',
      title: '声笺 · 会中悬浮窗',
      icon: existsSync(ICON_PATH) ? ICON_PATH : undefined,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    floatWindow.setAlwaysOnTop(true, 'floating')
    floatWindow.once('ready-to-show', () => {
      if (!floatWindow || floatWindow.isDestroyed()) return
      floatWindow.showInactive()
      pushFloatState()
    })
    floatWindow.on('closed', () => {
      floatWindow = null
      sendToMain('room:float-action', { action: 'closed' })
    })
    floatWindow.webContents.on('did-finish-load', pushFloatState)
    floatWindow.loadURL(floatUrl())
    return { opened: true }
  } catch (e) {
    floatWindow = null
    return { opened: false, error: String((e && e.message) || e) }
  }
}

function closeFloat() {
  if (floatWindow && !floatWindow.isDestroyed()) floatWindow.close()
  floatWindow = null
  return true
}

function updateFloat(state) {
  floatState = state && typeof state === 'object' ? { ...state } : {}
  pushFloatState()
  return true
}

function getFloatState() {
  return { ...floatState }
}

function handleFloatAction(payload) {
  const action = String((payload && payload.action) || '')
  if (action === 'mute') {
    sendToMain('room:float-action', { action: 'mute' })
  } else if (action === 'back') {
    showMainWindow()
  } else if (action === 'close') {
    closeFloat()
  }
  return true
}

/* ---------- 托盘常驻 ---------- */

function handleTrayLeave() {
  const host = Boolean(trayState && trayState.isHost)
  /* 从托盘离开时主窗口可能还藏在托盘里：先恢复主窗口，避免离会后窗口和托盘都看不到 */
  showMainWindow()
  if (host) {
    /* 主持人结束会议需要回主窗口确认 */
    sendToMain('room:tray-action', { action: 'leave-host' })
  } else {
    sendToMain('room:tray-action', { action: 'leave' })
  }
}

function quitApp() {
  setForceQuit(true)
  destroyTray()
  closeFloat()
  unregisterShortcuts()
  setMeetingActive(false)
  app.quit()
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return
  const muted = Boolean(trayState && trayState.muted)
  const host = Boolean(trayState && trayState.isHost)
  const menu = Menu.buildFromTemplate([
    { label: '显示主窗口', click: showMainWindow },
    { label: muted ? '取消静音' : '静音', click: () => sendToMain('room:tray-action', { action: 'mute' }) },
    { label: host ? '离开会议（需在主窗口确认）' : '离开会议', click: handleTrayLeave },
    { type: 'separator' },
    { label: '退出', click: quitApp }
  ])
  tray.setContextMenu(menu)
  const title = trayState && trayState.title ? trayState.title : '会议进行中'
  tray.setToolTip(`声笺 VOXNOTE · ${title}`)
}

function createTray() {
  if (tray && !tray.isDestroyed()) return tray
  if (!existsSync(ICON_PATH)) return null
  try {
    let image = nativeImage.createFromPath(ICON_PATH)
    if (image.isEmpty()) return null
    image = image.resize({ width: 16, height: 16 })
    tray = new Tray(image)
    tray.on('click', showMainWindow)
    tray.on('double-click', showMainWindow)
    refreshTrayMenu()
    return tray
  } catch (e) {
    tray = null
    return null
  }
}

function enableTray(state) {
  trayState = state && typeof state === 'object' ? { ...state } : {}
  const created = createTray()
  if (created) {
    refreshTrayMenu()
    /* 只有托盘真正创建成功才拦截主窗口关闭，否则关闭后用户将无处恢复窗口 */
    setMeetingActive(true)
  } else {
    setMeetingActive(false)
  }
  return { enabled: Boolean(created) }
}

function updateTray(state) {
  trayState = state && typeof state === 'object' ? { ...state } : {}
  if (tray && !tray.isDestroyed()) refreshTrayMenu()
  return true
}

function destroyTray() {
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
}

function disableTray() {
  destroyTray()
  setMeetingActive(false)
  trayState = {}
  return true
}

/* 应用退出时统一收尾：释放快捷键、托盘与悬浮窗 */
function shutdownShell() {
  unregisterShortcuts()
  closeFloat()
  destroyTray()
  setMeetingActive(false)
}

export {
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
  disableTray,
  shutdownShell
}
