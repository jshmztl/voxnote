/* 本机偏好：设置页与会前预览共用同一份 localStorage，键值保持一致 */
const STORAGE_KEY = 'voxnote-settings'

export const SETTINGS_DEFAULTS = {
  defaultRecording: true,
  defaultCaptions: true,
  autoMute: false,
  prejoinPreview: true,
  mic: 'default',
  /* 降噪三档：off / standard（浏览器 NS）/ enhanced（本地 WASM，GTCRN 或 RNNoise） */
  denoiseMode: 'standard',
  enhanceDenoise: false,
  captionSize: 16,
  captionPosition: 'bottom',
  sounds: true,
  retention: '90',
  exportRetention: '7',
  autoUpdate: true,
  /* OBS 联动：OBS 点录制 / 暂停 / 停止，会中录音跟着走（单向，只影响主持人这一侧） */
  obsSync: false,
  obsPort: 4455,
  obsPassword: '',
  /* 桌面端全局快捷键（仅会议中注册）；网页版不显示该设置 */
  shortcuts: true,
  /* 关闭主窗口时的行为：ask = 每次询问；tray = 最小化到托盘；quit = 直接退出 */
  closeAction: 'ask'
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const merged = raw ? { ...SETTINGS_DEFAULTS, ...JSON.parse(raw) } : { ...SETTINGS_DEFAULTS }
    /* 老版本只存 enhanceDenoise 布尔值，读到没有 denoiseMode 的旧设置时迁移成三档 */
    if (!['off', 'standard', 'enhanced'].includes(merged.denoiseMode)) {
      merged.denoiseMode = merged.enhanceDenoise ? 'enhanced' : 'standard'
    }
    return merged
  } catch (e) {
    return { ...SETTINGS_DEFAULTS }
  }
}

/* 合并写入：会前预览只改麦克风时不会覆盖设置页的其他项 */
export function saveSettings(patch) {
  try {
    const merged = { ...loadSettings(), ...patch }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
    /* 通知正在进行的会议页等监听了设置变化的界面（会中设置抽屉改字幕字号 / 位置即时生效） */
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('voxnote:settings-updated', { detail: merged }))
    }
  } catch (e) {
    /* 隐私模式下忽略 */
  }
}
