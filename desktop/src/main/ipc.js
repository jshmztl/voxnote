/* 主进程 · IPC 入口
 * 当前只暴露桌面壳自身的最小契约（应用信息 + 窗口控制）。
 * 后续 server 逻辑迁入主进程时，在此 registerIpc 内继续注册业务通道。
 */
import { app, BrowserWindow, ipcMain } from 'electron'
import { getMainWindow } from './window.js'

function handleWindow(channel, action) {
  ipcMain.on(channel, (event) => {
    const win = getMainWindow() || BrowserWindow.fromWebContents(event.sender)
    if (win && !win.isDestroyed()) action(win)
  })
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

  handleWindow('window:minimize', (win) => win.minimize())

  handleWindow('window:toggle-maximize', (win) => {
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  handleWindow('window:close', (win) => win.close())
}
