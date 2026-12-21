/* 主进程入口：应用生命周期 + 单实例 + 低占用配置 */
import { app, Menu, session } from 'electron'
import { appendFileSync } from 'node:fs'
import { createMainWindow, getMainWindow, isDevRuntimeMode } from './window.js'
import { registerIpc, stopCaptionEngineSync, stopPostEngineSync } from './ipc.js'
import { ensureHardwareProfile } from './asr-model.js'
import { initDatabase, closeDatabase } from './db.js'
import { registerAppScheme, serveAppProtocol } from './protocol.js'
import { configurePermissions } from './permissions.js'
import { ensureServer, stopServer } from './server.js'
import { attachMainWindowHooks, shutdownShell } from './shell.js'

/* 诊断模式：Windows 下 electron.exe 是 GUI 子系统，重定向后拿不到 stdout，
 * 指定了 VOXNOTE_POC_REPORT 时把主进程日志同步写一份到 <报告路径>.log。 */
if (process.env.VOXNOTE_POC_REPORT) {
  const logFile = `${process.env.VOXNOTE_POC_REPORT}.log`
  const stdout = console.log.bind(console)
  console.log = (...args) => {
    stdout(...args)
    try {
      appendFileSync(logFile, `${new Date().toISOString()} ${args.join(' ')}\n`, 'utf8')
    } catch (err) {
      /* 日志写失败不影响主流程 */
    }
  }
}

const APP_ID = 'com.voxnote.desktop'

console.log(`[voxnote] boot poc=${process.env.VOXNOTE_POC || ''} report=${process.env.VOXNOTE_POC_REPORT || ''}`)

// Windows 通知/任务栏分组依赖 AppUserModelID，必须在 ready 前设置
app.setAppUserModelId(APP_ID)

// app:// 的 scheme 权限也必须在 ready 前声明，否则打包后无法作为安全上下文加载页面
registerAppScheme()

// 兼容性诊断页（npm run poc）：无声卡环境用 Chromium 假麦克风验证采集链路
if (process.env.VOXNOTE_POC === '1' && process.env.VOXNOTE_POC_FAKE_MIC === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
}

// 诊断页要双开验证双端互通，POC 模式跳过单实例锁
const isPocMode = process.env.VOXNOTE_POC === '1'

// 单实例：重复启动时聚焦已有窗口
const hasLock = isPocMode ? true : app.requestSingleInstanceLock()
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

  app.whenReady().then(async () => {
    // 生产态移除菜单栏；开发态保留默认菜单便于使用 DevTools 快捷键
    if (!isDevRuntimeMode()) Menu.setApplicationMenu(null)

    // 系统代理会让 TRTC 的信令 WSS 握手超时（进房一直重试），媒体/信令必须直连；
    // 确实需要代理的环境可用 VOXNOTE_PROXY=host:port 显式指定
    const proxy = process.env.VOXNOTE_PROXY
    await session.defaultSession.setProxy(
      proxy ? { mode: 'fixed_servers', proxyRules: proxy } : { mode: 'direct' }
    )

    serveAppProtocol()
    configurePermissions()
    initDatabase()
    registerIpc()
    /* 后台检测一次 GPU / 内存，供会后识别「自动」策略选择 0.6B 或 1.7B，不阻塞窗口创建 */
    ensureHardwareProfile().catch(() => {})
    createMainWindow()
    attachMainWindowHooks()

    // 账号 / UserSig 需要账号服务；探活失败则后台拉起 server/index.js
    ensureServer()

    app.on('activate', () => {
      const win = getMainWindow()
      if (!win) {
        createMainWindow()
        attachMainWindowHooks()
        return
      }
      /* 会中最小化到托盘后从任务栏 / Dock 唤起：隐藏的窗口要重新显示 */
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    })
  })

  app.on('will-quit', () => {
    shutdownShell()
    stopCaptionEngineSync()
    stopPostEngineSync()
    stopServer()
    closeDatabase()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
