/* 主进程入口：应用生命周期 + 单实例 + 低占用配置 */
import { app, Menu } from 'electron'
import { createMainWindow, getMainWindow } from './window.js'
import { registerIpc } from './ipc.js'
import { initDatabase, closeDatabase } from './db.js'

const APP_ID = 'com.voxnote.desktop'

// Windows 通知/任务栏分组依赖 AppUserModelID，必须在 ready 前设置
app.setAppUserModelId(APP_ID)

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
