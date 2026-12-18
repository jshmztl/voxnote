/* 本机偏好：设置页与会前预览共用同一份 localStorage，键值保持一致 */
const STORAGE_KEY = 'voxnote-settings'

export const SETTINGS_DEFAULTS = {
  defaultRecording: true,
  defaultCaptions: true,
  autoMute: false,
  prejoinPreview: true,
  mic: 'default',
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
  obsPassword: ''
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? { ...SETTINGS_DEFAULTS, ...JSON.parse(raw) } : { ...SETTINGS_DEFAULTS }
  } catch (e) {
    return { ...SETTINGS_DEFAULTS }
  }
}

/* 合并写入：会前预览只改麦克风时不会覆盖设置页的其他项 */
export function saveSettings(patch) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loadSettings(), ...patch }))
  } catch (e) {
    /* 隐私模式下忽略 */
  }
}
