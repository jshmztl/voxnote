/**
 * POC preload（CommonJS，sandbox: true 下必须用 CJS）
 * 只暴露 POC 需要的三个能力，不开放任何 Node 能力给渲染进程。
 */
const { contextBridge, ipcRenderer } = require('electron')

const config = ipcRenderer.sendSync('poc:config')

contextBridge.exposeInMainWorld('__POC_HOST__', {
  mode: config.mode,
  perm: config.perm,
  fakeMic: config.fakeMic,
  label: config.label,
  auto: config.auto,
  platform: config.platform,
  versions: config.versions || {},
  permissionNote: config.permissionNote || null,
  denoiserAssets: config.denoiserAssets || null,
  sdkAppId: config.sdkAppId || 0,
  log: (message) => ipcRenderer.send('poc:log', String(message)),
  submit: (report) => ipcRenderer.invoke('poc:report', report)
})
