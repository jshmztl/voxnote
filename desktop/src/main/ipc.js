/* 主进程 · IPC 入口
 * 桌面壳契约：应用信息 + 窗口控制 + 数据接口（voxnote:api）+ 媒体权限状态 + POC 配置。
 * 数据接口按请求路径复用 server 的 REST 契约，渲染层无需感知 HTTP。
 */
import { app, BrowserWindow, clipboard, ipcMain, Notification, shell } from 'electron'
import { createWriteStream, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { getMainWindow } from './window.js'
import { handleApiRequest } from './api.js'
import { getMediaStatus } from './permissions.js'
import { getDatabase } from './db.js'
import { startSpeechRecognition, stopSpeechRecognition, recognizeWaveFile } from './speech.js'
import {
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
  disableTray
} from './shell.js'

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

  /* 本地录音：渲染层把 MediaRecorder 产出的音频块整段传过来，主进程落盘并登记 */
  ipcMain.handle('recording:save', (_event, meta, chunk) => {
    const payload = meta || {}
    const meetingId = String(payload.meetingId || '').trim()
    if (!meetingId) throw new Error('缺少会议 id')
    if (!chunk) throw new Error('没有收到录音数据')

    const dir = join(app.getPath('userData'), 'recordings', meetingId)
    mkdirSync(dir, { recursive: true })
    const ext = String(payload.mimeType || '').includes('webm') ? 'webm' : 'bin'
    const filePath = join(dir, `${payload.userId || 'local'}-${Date.now()}.${ext}`)
    writeFileSync(filePath, Buffer.from(chunk))

    const id = randomUUID()
    const sizeBytes = statSync(filePath).size
    const createdAt = new Date().toISOString()
    getDatabase()
      .prepare(
        `INSERT INTO recordings (id, meeting_id, user_id, file_path, mime_type, size_bytes, duration_sec, started_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        meetingId,
        payload.userId || '',
        filePath,
        payload.mimeType || '',
        sizeBytes,
        Math.round(Number(payload.durationSec) || 0),
        payload.startedAt || '',
        createdAt
      )

    return { id, path: filePath, sizeBytes, durationSec: Math.round(Number(payload.durationSec) || 0) }
  })

  /* 在系统文件管理器里定位录音文件 */
  ipcMain.handle('recording:reveal', (_event, filePath) => {
    if (!filePath) return false
    shell.showItemInFolder(String(filePath))
    return true
  })

  ipcMain.handle('media:status', () => getMediaStatus())

  /* 检查更新：读服务端 update.json，比较版本号；下载与安装走下面一条 */
  ipcMain.handle('update:check', async (_event, baseUrl) => {
    const base = String(baseUrl || '').replace(/\/$/, '')
    if (!base) throw new Error('缺少更新服务地址')
    const res = await fetch(`${base}/update.json?t=${Date.now()}`)
    if (!res.ok) throw new Error(`更新信息读取失败（HTTP ${res.status}）`)
    const info = await res.json()
    const current = app.getVersion()
    const compare = (a, b) => {
      const left = String(a).split('.').map((n) => Number(n) || 0)
      const right = String(b).split('.').map((n) => Number(n) || 0)
      for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
        const diff = (left[i] || 0) - (right[i] || 0)
        if (diff) return diff
      }
      return 0
    }
    const version = String(info.version || '')
    if (!version) throw new Error('更新信息缺少版本号')
    const url = /^https?:/i.test(String(info.url || '')) ? String(info.url) : `${base}/${String(info.url || '').replace(/^\//, '')}`
    return {
      current,
      version,
      url,
      notes: String(info.notes || ''),
      available: compare(version, current) > 0
    }
  })

  /* 下载安装包到用户目录后交给系统安装：不依赖第三方更新服务 */
  ipcMain.handle('update:install', async (event, url) => {
    const target = String(url || '')
    if (!/^https?:/i.test(target)) throw new Error('安装包地址不合法')
    const res = await fetch(target, { redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`下载失败（HTTP ${res.status}）`)
    const dir = join(app.getPath('userData'), 'updates')
    mkdirSync(dir, { recursive: true })
    const name = basename(new URL(target).pathname) || `VoxNote-${Date.now()}.exe`
    const filePath = join(dir, name)
    await pipeline(Readable.fromWeb(res.body), createWriteStream(filePath))
    const size = statSync(filePath).size
    if (!size) throw new Error('安装包下载为空')
    /* 静态目录对不存在的路径会回退到 index.html，这里用体积兜底，避免装成网页 */
    if (size < 5 * 1024 * 1024) {
      await unlink(filePath).catch(() => {})
      throw new Error('安装包大小异常，已中止安装')
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win && !win.isDestroyed()) win.hide()
    /* 安装程序起来后退出当前版本，避免文件被占用 */
    await shell.openPath(filePath)
    setTimeout(() => app.quit(), 1200)
    return { filePath, size }
  })

  /* 剪贴板走主进程：窗口失焦时渲染层的 Clipboard API 会直接拒绝 */
  ipcMain.handle('clipboard:write', (_event, text) => {
    clipboard.writeText(String(text || ''))
    return true
  })

  /* 系统通知：会后识别完成等需要应用最小化时也能感知，点击聚焦主窗口 */
  ipcMain.handle('notify', (_event, payload) => {
    if (!Notification.isSupported()) return false
    const title = String((payload && payload.title) || '声笺 VOXNOTE')
    const body = String((payload && payload.body) || '')
    const item = new Notification({ title, body })
    item.on('click', () => {
      const win = getMainWindow()
      if (!win) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    })
    item.show()
    return true
  })

  /* 会中字幕：本地离线识别进程，结果通过 captions:result 事件推回渲染层 */
  ipcMain.handle('captions:start', () => startSpeechRecognition())
  ipcMain.handle('captions:stop', () => stopSpeechRecognition())

  /* 会后识别：渲染层把重采样好的 16 kHz WAV 交过来，主进程调离线引擎逐句识别 */
  ipcMain.handle('asr:recognize', (_event, buffer, options) =>
    recognizeWaveFile(buffer, { sampleRate: Number((options && options.sampleRate) || 16000) })
  )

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

  /* 会中桌面能力：全局快捷键、置顶悬浮窗、托盘常驻 */
  ipcMain.handle('shortcuts:register', () => registerShortcuts())
  ipcMain.handle('shortcuts:unregister', () => {
    unregisterShortcuts()
    return true
  })
  ipcMain.handle('shortcuts:status', () => ({ items: getShortcutStatus() }))

  ipcMain.handle('float:open', (_event, state) => openFloat(state))
  ipcMain.handle('float:close', () => closeFloat())
  ipcMain.handle('float:update', (_event, state) => updateFloat(state))
  ipcMain.handle('float:get-state', () => getFloatState())
  ipcMain.handle('float:action', (_event, payload) => handleFloatAction(payload))

  ipcMain.handle('tray:enable', (_event, state) => enableTray(state))
  ipcMain.handle('tray:update', (_event, state) => updateTray(state))
  ipcMain.handle('tray:disable', () => disableTray())

  handleWindow('window:minimize', (win) => win.minimize())

  handleWindow('window:toggle-maximize', (win) => {
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  handleWindow('window:close', (win) => win.close())
}
