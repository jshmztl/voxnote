/* 主进程入口：应用生命周期 + 单实例 + 低占用配置 */
import { app, Menu } from 'electron'
import { createMainWindow, getMainWindow } from './window.js'
import { registerIpc } from './ipc.js'
import { initDatabase, closeDatabase } from './db.js'
import { registerAppScheme, serveAppProtocol } from './protocol.js'
import { configurePermissions } from './permissions.js'

const APP_ID = 'com.voxnote.desktop'

// Windows 通知/任务栏分组依赖 AppUserModelID，必须在 ready 前设置
app.setAppUserModelId(APP_ID)

// app:// 的 scheme 权限也必须在 ready 前声明，否则打包后无法作为安全上下文加载页面
registerAppScheme()

// 兼容性诊断页（npm run poc）：无声卡环境用 Chromium 假麦克风验证采集链路
if (process.env.VOXNOTE_POC === '1' && process.env.VOXNOTE_POC_FAKE_MIC === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
}

// 单实例：重复启动时聚焦已有窗口
const hasLock = app.requestSingleInstanceLock()
if (!hasLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  app.whenReady().then(() => {
    // 生产态移除菜单栏；开发态保留默认菜单便于使用 DevTools 快捷键
    if (app.isPackaged) Menu.setApplicationMenu(null)

    serveAppProtocol()
    configurePermissions()
    initDatabase()
    registerIpc()
    createMainWindow()

    app.on('activate', () => {
      if (!getMainWindow()) createMainWindow()
    })
  })

  app.on('will-quit', () => {
    closeDatabase()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
