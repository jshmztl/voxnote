/* 预加载脚本：只通过 contextBridge 暴露最小桌面壳契约
 * 渲染层按 window.voxnote 是否存在来判断是否运行在桌面端，
 * 现有 voxnote-vue 源码暂不读取它，后续接入原生能力时再使用。
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('voxnote', {
  isDesktop: true,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close')
  }
})
