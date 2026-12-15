/* 预加载脚本：通过 contextBridge 暴露最小桌面壳契约
 * 渲染层按 window.voxnote 是否存在来判断运行环境：
 * 桌面端走 IPC 数据接口，浏览器继续走 HTTP（见 voxnote-vue/src/data/http.js）。
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('voxnote', {
  isDesktop: true,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  api: {
    // 与服务端同构的请求信封：成功 { code: 0, data }，失败 { code, message }
    request: (payload) => ipcRenderer.invoke('voxnote:api', payload)
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close')
  }
})
