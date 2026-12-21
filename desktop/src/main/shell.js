/* 主进程 · 会中桌面能力
 * 全局快捷键（仅会议中注册）、置顶/可取消置顶的会中悬浮窗、托盘常驻（会中模式 / 临时隐藏模式）。
 * 渲染层负责把会中状态（含当前发言人）经 IPC 推过来，动作经 IPC 回传渲染层执行。
 */
import { app, BrowserWindow, globalShortcut, Menu, Tray, nativeImage, screen } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ORIGIN } from './protocol.js'
import { clientLog } from './client-log.js'
import { getMainWindow, isDevRuntimeMode, setForceQuit, setMeetingActive } from './window.js'

const DEV_SERVER_URL = process.env.ELECTRON_RENDERER_URL
/* 打包后图标由 electron-builder 的 extraResources 放到 resources/icon.png（见 electron-builder.yml），
 * 开发态（含 electron . 启动）直接用源码目录 desktop/build/icon.png；托盘与悬浮窗都必须用软件自己的 logo，
 * 避免退回 Electron 默认图标 / 托盘因找不到图标而创建失败 */
const SHELL_DEV_RUNTIME = process.defaultApp === true || !app.isPackaged
const ICON_PATH = SHELL_DEV_RUNTIME ? join(__dirname, '../../build/icon.png') : join(process.resourcesPath, 'icon.png')

const SHORTCUT_DEFS = [
  { id: 'mute', accelerator: 'CommandOrControl+Shift+M' },
  { id: 'captions', accelerator: 'CommandOrControl+Shift+C' },
  { id: 'recording', accelerator: 'CommandOrControl+Shift+R' }
]

/* 悬浮窗固定尺寸：只展示优先级最高的第一位发言人，避免遮挡桌面 */
const FLOAT_WIDTH = 240
const FLOAT_HEIGHT = 74

let shortcutStatus = SHORTCUT_DEFS.map((item) => ({ ...item, ok: false }))
let tray = null
/* 托盘模式：meeting = 会议中常驻（带静音/离开菜单）；idle = 非会议期间“关闭时最小化到托盘”的临时托盘 */
let trayMode = ''
let trayState = {}
let trayMenuKey = ''
let floatWindow = null
let floatState = {}
let floatPinned = true
let floatAutoShown = false
/* 托盘不可用、退回系统最小化时抑制 minimize 事件重入 */
let suppressMinimizeHook = false

function sendToMain(channel, payload) {
  const win = getMainWindow()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
}

function showMainWindow() {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return
  clientLog('window_show', { trayMode })
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  /* 最小化/隐藏时自动呼出的悬浮窗：主窗口回来后收起 */
  if (floatAutoShown) closeFloat()
  /* 非会议期间的临时托盘只是隐藏窗口用的，窗口回来后撤掉托盘图标 */
  if (trayMode === 'idle') {
    destroyTray()
    trayMode = ''
  }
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
  floatWindow.webContents.send('float:state', { ...floatState, pinned: floatPinned })
}

function openFloat(state, options = {}) {
  floatState = state && typeof state === 'object' ? { ...state } : {}
  floatAutoShown = Boolean(options.auto)
  const existing = floatWindow && !floatWindow.isDestroyed() ? floatWindow : null
  if (existing) {
    pushFloatState()
    existing.showInactive()
    return { opened: true }
  }
  try {
    /* 默认贴近主屏工作区右下角（任务栏上方） */
    const area = screen.getPrimaryDisplay().workArea
    const x = Math.round(area.x + area.width - FLOAT_WIDTH - 18)
    const y = Math.round(area.y + area.height - FLOAT_HEIGHT - 18)
    floatWindow = new BrowserWindow({
      width: FLOAT_WIDTH,
      height: FLOAT_HEIGHT,
      x,
      y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: floatPinned,
      show: false,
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
    floatWindow.setAlwaysOnTop(floatPinned, floatPinned ? 'floating' : 'normal')
    floatWindow.once('ready-to-show', () => {
      if (!floatWindow || floatWindow.isDestroyed()) return
      floatWindow.showInactive()
      pushFloatState()
    })
    floatWindow.on('closed', () => {
      floatWindow = null
      floatAutoShown = false
      sendToMain('room:float-action', { action: 'closed' })
    })
    floatWindow.webContents.on('did-finish-load', pushFloatState)
    floatWindow.loadURL(floatUrl())
    return { opened: true }
  } catch (e) {
    floatWindow = null
    floatAutoShown = false
    return { opened: false, error: String((e && e.message) || e) }
  }
}

function closeFloat() {
  floatAutoShown = false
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
  return { ...floatState, pinned: floatPinned }
}

function handleFloatAction(payload) {
  const action = String((payload && payload.action) || '')
  if (action === 'mute') {
    sendToMain('room:float-action', { action: 'mute' })
  } else if (action === 'pin') {
    /* 悬浮窗“是否置顶”切换：即时生效并把新状态推回悬浮窗更新图标 */
    floatPinned = !floatPinned
    if (floatWindow && !floatWindow.isDestroyed()) {
      floatWindow.setAlwaysOnTop(floatPinned, floatPinned ? 'floating' : 'normal')
    }
    pushFloatState()
    return { pinned: floatPinned }
  } else if (action === 'back') {
    closeFloat()
    showMainWindow()
  } else if (action === 'close') {
    closeFloat()
  }
  return true
}

/* 会议中主窗口最小化 / 隐藏到托盘：自动呼出悬浮窗（内容取最近一次渲染层推来的 trayState） */
function showFloatAuto() {
  if (trayMode !== 'meeting') return false
  /* 用户已经手动打开过悬浮窗：保持原样（不标记为自动呼出，恢复主窗口时也不会被自动收起） */
  if (floatWindow && !floatWindow.isDestroyed()) {
    pushFloatState()
    return true
  }
  const result = openFloat(trayState, { auto: true })
  if (result && result.opened) {
    sendToMain('room:float-action', { action: 'opened' })
    return true
  }
  return false
}

/* 最小化到托盘（标题栏最小化按钮 / 系统最小化统一走这里）：
 * 窗口隐藏进托盘而不留在任务栏；会中同时自动呼出悬浮窗，主窗口与悬浮窗互斥。
 * 托盘不可用（极少数环境）时退回系统最小化到任务栏，避免窗口“消失”又无处恢复。 */
function minimizeMainToTray() {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return { ok: false, error: '窗口不存在' }
  if (!ensureIdleTray()) {
    suppressMinimizeHook = true
    win.minimize()
    clientLog('window_minimize', { trayMode, tray: false })
    setTimeout(() => {
      suppressMinimizeHook = false
    }, 300)
    return { ok: false, error: '系统托盘不可用，已最小化到任务栏' }
  }
  win.hide()
  const floated = showFloatAuto()
  clientLog('window_minimize', { trayMode, tray: true, floatShown: Boolean(floated) })
  return { ok: true }
}

/* 主窗口创建后调用一次：挂上“最小化到托盘 + 自动呼出悬浮窗 / 恢复自动收起”的监听 */
function attachMainWindowHooks() {
  const win = getMainWindow()
  if (!win || win.__shellHooks) return
  win.__shellHooks = true
  win.on('minimize', () => {
    /* 系统级最小化（任务栏右键最小化 / Win+↓ 等）也收进托盘；退回任务栏的最小化会被 suppress 标记跳过 */
    if (suppressMinimizeHook) return
    minimizeMainToTray()
  })
  win.on('restore', () => {
    if (floatAutoShown) closeFloat()
  })
}

/* ---------- 托盘常驻 ---------- */

function trayKeyOf(state) {
  return [state.title || '', Boolean(state.muted), Boolean(state.isHost), Boolean(state.recordingPaused), Boolean(state.recording)].join('|')
}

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

/* 会中主持人退出程序：先让渲染层把会议正常结束（/end + 排队会后识别），
 * 最多等 10 秒；渲染层不在或超时再兜底强退，避免服务端只能等掉线巡检判异常 */
let quitRequested = false
let quitFallbackTimer = null

function quitApp() {
  clientLog('quit_requested', {
    trayMode,
    isHost: Boolean(trayState && trayState.isHost),
    graceful: !quitRequested && trayMode === 'meeting' && Boolean(trayState && trayState.isHost)
  })
  if (!quitRequested && trayMode === 'meeting' && trayState && trayState.isHost) {
    const win = getMainWindow()
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      quitRequested = true
      sendToMain('window:quit-requested')
      quitFallbackTimer = setTimeout(() => finishQuit('fallback'), 10000)
      if (quitFallbackTimer.unref) quitFallbackTimer.unref()
      return
    }
  }
  finishQuit('direct')
}

function finishQuit(source = 'direct') {
  if (quitFallbackTimer) {
    clearTimeout(quitFallbackTimer)
    quitFallbackTimer = null
  }
  quitRequested = false
  clientLog('app_quit', { source, trayMode })
  setForceQuit(true)
  destroyTray()
  closeFloat()
  unregisterShortcuts()
  setMeetingActive(false)
  trayMode = ''
  app.quit()
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return
  if (trayMode === 'idle') {
    tray.setToolTip('声笺 VOXNOTE')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示主窗口', click: showMainWindow },
        { type: 'separator' },
        { label: '退出', click: quitApp }
      ])
    )
    return
  }
  const muted = Boolean(trayState && trayState.muted)
  const host = Boolean(trayState && trayState.isHost)
  const menu = Menu.buildFromTemplate([
    { label: '显示主窗口', click: showMainWindow },
    { label: muted ? '取消静音' : '静音', click: () => sendToMain('room:tray-action', { action: 'mute' }) },
    { label: host ? '离开会议（需在主窗口确认）' : '离开会议', click: handleTrayLeave },
    { type: 'separator' },
    { label: host ? '退出程序（将结束会议）' : '退出', click: quitApp }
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
  trayMode = 'meeting'
  trayMenuKey = trayKeyOf(trayState)
  const created = createTray()
  if (created) {
    refreshTrayMenu()
    /* 只有托盘真正创建成功才启用会中托盘逻辑，否则隐藏后用户将无处恢复窗口 */
    setMeetingActive(true)
  } else {
    trayMode = ''
    setMeetingActive(false)
  }
  return { enabled: Boolean(created) }
}

/* 非会议期间“最小化到托盘”用的临时托盘：会中托盘已存在时直接复用 */
function ensureIdleTray() {
  if (tray && !tray.isDestroyed()) return true
  if (trayMode) return false
  trayMode = 'idle'
  const created = createTray()
  if (!created) {
    trayMode = ''
    return false
  }
  return true
}

function updateTray(state) {
  trayState = state && typeof state === 'object' ? { ...state } : {}
  if (tray && !tray.isDestroyed() && trayMode === 'meeting') {
    /* 菜单只在关键字段变化时重建，避免每秒刷新把用户正打开的菜单顶掉 */
    const key = trayKeyOf(trayState)
    if (key !== trayMenuKey) {
      trayMenuKey = key
      refreshTrayMenu()
    }
  }
  return true
}

function destroyTray() {
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
  trayMenuKey = ''
}

function disableTray() {
  destroyTray()
  setMeetingActive(false)
  trayState = {}
  trayMode = ''
  return true
}

/* 应用退出时统一收尾：释放快捷键、托盘与悬浮窗 */
function shutdownShell() {
  unregisterShortcuts()
  closeFloat()
  destroyTray()
  setMeetingActive(false)
  trayMode = ''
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
  ensureIdleTray,
  disableTray,
  attachMainWindowHooks,
  minimizeMainToTray,
  showFloatAuto,
  quitApp,
  finishQuit,
  shutdownShell
}
