/* 当前操作的会议：进入会议详情 / 校对 / 导出时记录，方便其它页面兜底 */
const KEY = 'voxnote-active-meeting'

export const activeMeeting = {
  get() {
    try {
      return localStorage.getItem(KEY) || ''
    } catch (e) {
      return ''
    }
  },
  set(id) {
    try {
      if (id) localStorage.setItem(KEY, id)
      else localStorage.removeItem(KEY)
    } catch (e) {
      /* 隐私模式下忽略 */
    }
  }
}

/* 会前进房许可：只有从会前预览点过「加入」才允许进入 /room，
 * 用 sessionStorage 存，刷新保留、重开应用失效，避免导航直达空会议 */
const ARM_KEY = 'voxnote-armed-meeting'

export const armedMeeting = {
  arm(id, options = {}) {
    try {
      sessionStorage.setItem(ARM_KEY, JSON.stringify({ id: String(id), ...options }))
    } catch (e) {
      /* 隐私模式下忽略 */
    }
  },
  get() {
    try {
      const raw = sessionStorage.getItem(ARM_KEY)
      if (!raw) return ''
      if (raw.startsWith('{')) return JSON.parse(raw).id || ''
      return raw
    } catch (e) {
      return ''
    }
  },
  /* 会前预览里选的入会选项：录音、字幕 */
  options() {
    try {
      const raw = sessionStorage.getItem(ARM_KEY)
      return raw && raw.startsWith('{') ? JSON.parse(raw) : null
    } catch (e) {
      return null
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(ARM_KEY)
    } catch (e) {
      /* 隐私模式下忽略 */
    }
  }
}
