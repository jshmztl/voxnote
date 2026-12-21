/* 会议 SSE 事件流：会后识别进度改为事件推送，不再定时轮询详情接口。
 * EventSource 不能带 Authorization 头，沿用服务端的 ?token= 放行规则（与实时字幕/录音回放一致）。
 * 连接建立瞬间的进度可能错过：调用方在 onOpen 里补拉一次快照即可。 */
import { API_BASE, authToken } from './http'

export function openMeetingEventStream(meetingId, handlers = {}) {
  if (typeof EventSource === 'undefined') return null
  const token = authToken()
  if (!token) return null
  const url = `${API_BASE}/v1/meetings/${encodeURIComponent(meetingId)}/events?token=${encodeURIComponent(token)}`
  let source
  try {
    source = new EventSource(url)
  } catch (e) {
    return null
  }
  const onAsr = (event) => {
    let payload = null
    try {
      payload = JSON.parse(event.data)
    } catch (e) {
      return
    }
    if (payload && typeof handlers.onAsr === 'function') handlers.onAsr(payload)
  }
  source.addEventListener('asr', onAsr)
  source.onopen = () => {
    if (typeof handlers.onOpen === 'function') handlers.onOpen()
  }
  source.onerror = () => {
    if (typeof handlers.onError === 'function') handlers.onError(source.readyState)
  }
  return {
    close() {
      try {
        source.removeEventListener('asr', onAsr)
        source.close()
      } catch (e) {
        /* 已关闭 */
      }
    }
  }
}
