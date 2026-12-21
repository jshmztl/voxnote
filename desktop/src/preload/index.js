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
  media: {
    // 系统麦克风授权状态 + 最近的权限请求记录（设置页/诊断页展示用）
    getStatus: () => ipcRenderer.invoke('media:status')
  },
  update: {
    // 检查更新：并发读取 GitHub / Cloudflare 代理 / 自建服务的 update.json 并与当前版本比较
    check: (baseUrl) => ipcRenderer.invoke('update:check', baseUrl),
    // 下载安装包并拉起安装程序：先测速择优、低速自动换源、下载后校验 sha256
    install: (url) => ipcRenderer.invoke('update:install', url),
    // 检查更新进度：主进程每查完一个更新源推送 { source, ok, done, total }
    onCheckProgress: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('update:check-progress', listener)
      return () => ipcRenderer.removeListener('update:check-progress', listener)
    },
    // 下载进度：主进程推送 { phase, loaded, totalBytes, percent, speed, source, message }
    onProgress: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('update:progress', listener)
      return () => ipcRenderer.removeListener('update:progress', listener)
    }
  },
  clipboard: {
    // 写系统剪贴板，窗口未聚焦时也能复制
    write: (text) => ipcRenderer.invoke('clipboard:write', text)
  },
  // 用系统默认浏览器打开外部链接（http/https）
  openExternal: (url) => ipcRenderer.invoke('system:open-external', url),
  notify: {
    // 系统通知：应用最小化或失焦时提示会后识别结果，点击聚焦主窗口
    show: (payload) => ipcRenderer.invoke('notify', payload || {})
  },
  cache: {
    // 本地缓存大小：{ sizeBytes, browserCache, installerBytes, installerCount }
    info: () => ipcRenderer.invoke('cache:info'),
    // 清理 Chromium 缓存与历史更新安装包（不动账号、设置与已导入模型）
    clear: () => ipcRenderer.invoke('cache:clear')
  },
  captions: {
    // 会中实时字幕（主持人端）：Qwen3-ASR 本地模型（0.6B / 1.7B 可选），按人分轨 VAD + 滚动草稿 + 句末定稿
    // 主流程：downloadModel 在应用内自动下载、校验并安装到应用本地模型目录；网络不佳时回退手动下载（手动文件放本地模型目录后 scanManualModel 导入）
    modelStatus: () => ipcRenderer.invoke('captions:model-status'),
    downloadModel: (modelId) => ipcRenderer.invoke('captions:model-download', modelId),
    cancelModelDownload: (modelId) => ipcRenderer.invoke('captions:model-download-cancel', modelId),
    scanManualModel: (modelId) => ipcRenderer.invoke('captions:model-scan-manual', modelId),
    openModelFolder: () => ipcRenderer.invoke('captions:model-open-folder'),
    importModel: (modelId, filePath) => ipcRenderer.invoke('captions:model-import', modelId, filePath),
    removeModel: (modelId) => ipcRenderer.invoke('captions:model-remove', modelId),
    selectModel: (selection) => ipcRenderer.invoke('captions:model-select', selection || {}),
    // 进度：{ modelId, origin, phase: connecting/downloading/preparing/extracting/importing/verifying/done/failed/canceled, loaded, total, percent, speed, sourceLabel, message }
    onModelProgress: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('asrModel:progress', listener)
      return () => ipcRenderer.removeListener('asrModel:progress', listener)
    },
    // options.vocabulary 传词表热词；ready 后主进程推送 captions:event（status/draft/final/discard）
    start: (options) => ipcRenderer.invoke('captions:start', options || {}),
    stop: () => ipcRenderer.invoke('captions:stop'),
    // 喂一包 16k 单声道 Int16 PCM：pid 为该路参会者 userId，t 为该包末尾对应的会议进行秒数
    feed: (pid, t, pcm) => ipcRenderer.send('captions:feed', { pid, t }, pcm),
    onEvent: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('captions:event', listener)
      return () => ipcRenderer.removeListener('captions:event', listener)
    }
  },
  meeting: {
    // 主持人心跳由主进程独立定时上报，不受窗口隐藏 / 渲染层卡顿影响
    startHeartbeat: (payload) => ipcRenderer.invoke('meeting:heartbeat-start', payload || {}),
    stopHeartbeat: () => ipcRenderer.invoke('meeting:heartbeat-stop')
  },
  diag: {
    // 渲染层诊断事件（可见性 / 焦点 / 网络 / SSE / 生命周期），落入客户端 logs/client.log
    log: (event, fields) => ipcRenderer.send('diag:log', { event, fields })
  },
  asr: {
    // 会后识别模型状态（与 captions.modelStatus 同源，实时字幕 / 会后识别各有选择）
    modelStatus: () => ipcRenderer.invoke('asr:model-status'),
    // 会后识别：渲染层传 16 kHz WAV，主进程用 Qwen3-ASR 离线 VAD 切句识别，返回 { segments, modelId, modelName }
    // options: { modelId, requestId, vocabulary }；识别进度通过 onProgress 推送
    recognize: (buffer, options) => ipcRenderer.invoke('asr:recognize', buffer, options || {}),
    // 进度：{ requestId, modelId, phase: 'loading' | 'recognizing', percent, current, total, step }
    onProgress: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('asr:progress', listener)
      return () => ipcRenderer.removeListener('asr:progress', listener)
    }
  },
  poc: {
    // 仅兼容性诊断页使用：运行环境信息 + 环境变量注入的 TRTC 凭据
    getConfig: () => ipcRenderer.invoke('poc:config'),
    // 结果落盘仅当启动时显式给了 VOXNOTE_POC_REPORT 路径
    saveReport: (report) => ipcRenderer.invoke('poc:report', report)
  },
  recording: {
    // 本地录音：音频块整段交给主进程落盘，返回 { id, path, sizeBytes, durationSec }
    save: (meta, chunk) => ipcRenderer.invoke('recording:save', meta, chunk),
    reveal: (filePath) => ipcRenderer.invoke('recording:reveal', filePath)
  },
  exportDir: {
    // 导出目录：choose 弹系统目录选择框；save 把渲染层下载好的文件（ArrayBuffer）写进所选目录
    choose: (currentDir) => ipcRenderer.invoke('export:choose-dir', currentDir || ''),
    save: (payload) => ipcRenderer.invoke('export:save-to-dir', payload || {})
  },
  window: {
    // 最小化到托盘（会中同时自动呼出悬浮窗）；托盘不可用时主进程会退回系统最小化并返回 ok:false
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    // 关闭主窗口时主进程先拦截，弹出自绘确认框（最小化到托盘 / 退出程序）；这里回传用户选择
    resolveClose: (action) => ipcRenderer.invoke('window:resolve-close', action),
    onMaximizeChange: (handler) => {
      const listener = (_event, maximized) => handler(Boolean(maximized))
      ipcRenderer.on('window:maximized', listener)
      return () => ipcRenderer.removeListener('window:maximized', listener)
    },
    onCloseRequest: (handler) => {
      const listener = () => handler()
      ipcRenderer.on('window:close-requested', listener)
      return () => ipcRenderer.removeListener('window:close-requested', listener)
    },
    // 主持人会中退出程序：主进程先请求渲染层优雅结束会议，完成后回传 confirmQuit
    onQuitRequested: (handler) => {
      const listener = () => handler()
      ipcRenderer.on('window:quit-requested', listener)
      return () => ipcRenderer.removeListener('window:quit-requested', listener)
    },
    confirmQuit: () => ipcRenderer.invoke('window:confirm-quit')
  },
  shortcuts: {
    // 全局快捷键：仅会议中注册，触发后主进程推回渲染层执行动作
    register: () => ipcRenderer.invoke('shortcuts:register'),
    unregister: () => ipcRenderer.invoke('shortcuts:unregister'),
    status: () => ipcRenderer.invoke('shortcuts:status'),
    on: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('room:shortcut', listener)
      return () => ipcRenderer.removeListener('room:shortcut', listener)
    }
  },
  float: {
    // 置顶悬浮窗：主窗口推状态，悬浮窗操作经 IPC 回传主窗口
    open: (state) => ipcRenderer.invoke('float:open', state || {}),
    close: () => ipcRenderer.invoke('float:close'),
    update: (state) => ipcRenderer.invoke('float:update', state || {}),
    getState: () => ipcRenderer.invoke('float:get-state'),
    action: (action) => ipcRenderer.invoke('float:action', { action }),
    onState: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('float:state', listener)
      return () => ipcRenderer.removeListener('float:state', listener)
    },
    onAction: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('room:float-action', listener)
      return () => ipcRenderer.removeListener('room:float-action', listener)
    }
  },
  tray: {
    // 托盘常驻：会中启用，菜单动作回传渲染层执行
    enable: (state) => ipcRenderer.invoke('tray:enable', state || {}),
    update: (state) => ipcRenderer.invoke('tray:update', state || {}),
    disable: () => ipcRenderer.invoke('tray:disable'),
    onAction: (handler) => {
      const listener = (_event, payload) => handler(payload)
      ipcRenderer.on('room:tray-action', listener)
      return () => ipcRenderer.removeListener('room:tray-action', listener)
    }
  }
})
