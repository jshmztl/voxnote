/* 主进程 · 媒体权限
 * Electron 默认不弹系统授权框，麦克风能不能用完全取决于这两个处理器：
 * 不注册 = 一律拒绝；注册但漏掉 mediaTypes 同样会被拒。
 * 因此这里显式放行 media / audioCapture / speaker-selection（TRTC 切换扬声器需要），
 * 且只对应用自身来源生效（app://、开发态 dev server、打包后 file://）。
 */
import { session, systemPreferences } from 'electron'

const ALLOWED_PERMISSIONS = ['media', 'audioCapture', 'speaker-selection']

const TRUSTED_ORIGINS = ['app://voxnote', 'file://']

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i

function isTrustedOrigin(origin) {
  if (!origin) return true
  // Electron 传入的 origin 可能带路径（如 app://voxnote/poc/index.html），统一归一成 scheme://host
  let normalized = String(origin).replace(/\/+$/, '')
  try {
    const url = new URL(origin)
    normalized = `${url.protocol}//${url.host}`
  } catch (err) {
    /* 非法 URL 保持原样参与比较 */
  }
  return TRUSTED_ORIGINS.includes(normalized) || LOCAL_ORIGIN.test(normalized)
}

const requestLog = []
const checkLog = []

function record(log, entry) {
  log.push(entry)
  if (log.length > 50) log.shift()
}

function mediaAccess() {
  if (typeof systemPreferences.getMediaAccessStatus !== 'function') {
    return { status: 'unavailable', platform: process.platform }
  }
  try {
    return { status: systemPreferences.getMediaAccessStatus('microphone'), platform: process.platform }
  } catch (err) {
    return { status: 'error', message: String((err && err.message) || err) }
  }
}

export function configurePermissions() {
  const ses = session.defaultSession

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const allowed = ALLOWED_PERMISSIONS.includes(permission)
    record(requestLog, { permission, origin: details && details.requestingUrl ? details.requestingUrl : '', allowed })
    callback(allowed)
  })

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const allowed = ALLOWED_PERMISSIONS.includes(permission) && isTrustedOrigin(requestingOrigin)
    record(checkLog, { permission, origin: requestingOrigin, allowed })
    return allowed
  })

  const access = mediaAccess()
  console.log(`[voxnote] media permission status: ${JSON.stringify(access)}`)

  // macOS 首次启动需要主动申请系统麦克风权限，否则 getUserMedia 直接报 NotAllowedError
  if (process.platform === 'darwin' && typeof systemPreferences.askForMediaAccess === 'function' && access.status !== 'granted') {
    systemPreferences.askForMediaAccess('microphone').then((granted) => {
      console.log(`[voxnote] askForMediaAccess('microphone') = ${granted}`)
    })
  }

  return access
}

/* 供渲染层查询（设置页/诊断页展示用），不参与业务数据 */
export function getMediaStatus() {
  return {
    media: mediaAccess(),
    requests: requestLog.slice(-20),
    checks: checkLog.slice(-20)
  }
}
