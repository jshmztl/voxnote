/* 当前操作的会议：时间轴 / 导出等页面没有路由参数时用它兜底 */
import { API } from './api'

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

/**
 * 解析要操作的会议 ID：
 * 1. 路由 query.id
 * 2. 上次打开的会议（且服务端仍存在）
 * 3. 列表里第一场有数据的会议
 */
export async function resolveMeetingId(queryId) {
  if (queryId) return String(queryId)

  const saved = activeMeeting.get()
  if (saved) {
    try {
      await API.fetchMeeting(saved)
      return saved
    } catch (e) {
      activeMeeting.set('')
    }
  }

  const list = await API.fetchMeetings()
  const pick =
    list.find((item) => item.status === 'live') ||
    list.find((item) => item.status === 'ready' && (item.segments || 0) > 0) ||
    list.find((item) => item.status === 'processing') ||
    list.find((item) => item.status === 'ready') ||
    list[0]

  if (!pick) throw new Error('暂无会议数据，请先新建一场会议')
  activeMeeting.set(pick.id)
  return pick.id
}
