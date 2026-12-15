/* 主进程 · IPC 入口
 * 桌面壳契约：应用信息 + 窗口控制 + 数据接口（voxnote:api）+ 媒体权限状态 + POC 配置。
 * 数据接口按请求路径复用 server 的 REST 契约，渲染层无需感知 HTTP。
 */
import { app, BrowserWindow, ipcMain } from 'electron'
import { writeFileSync } from 'node:fs'
import { getMainWindow } from './window.js'
import { handleApiRequest } from './api.js'
import { getMediaStatus } from './permissions.js'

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

  ipcMain.handle('media:status', () => getMediaStatus())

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

  handleWindow('window:minimize', (win) => win.minimize())

  handleWindow('window:toggle-maximize', (win) => {
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  handleWindow('window:close', (win) => win.close())
}
