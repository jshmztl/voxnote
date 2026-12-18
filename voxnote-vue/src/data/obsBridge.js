/* OBS 联动桥：直连 obs-websocket v5（OBS 28+ 内置），只订阅录制状态
 * - 单向：OBS 点开始 / 暂停 / 恢复 / 停止，这里把状态抛给会中录音器
 * - 用渲染层原生 WebSocket，不引入任何依赖，也不用改 OBS 安装包
 * - OBS 没开、密码错、中途重启都只降级为“未联动”，绝不影响开会
 */

const EVENT_OUTPUTS = 1 << 6
const RECONNECT_STEPS = [1000, 2000, 4000, 8000, 15000, 30000]

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

async function sha256Base64(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return toBase64(digest)
}

/* obs 的 outputState → 我们关心的四个动作 */
function normalizeState(outputState) {
  const value = String(outputState || '').replace('OBS_WEBSOCKET_OUTPUT_', '').toLowerCase()
  if (value === 'started') return 'started'
  if (value === 'paused') return 'paused'
  if (value === 'resumed') return 'resumed'
  if (value === 'stopped') return 'stopped'
  return ''
}

export function createObsBridge({ host = '127.0.0.1', port = 4455, password = '', onState, onStatus } = {}) {
  let socket = null
  let stopped = false
  let attempt = 0
  let retryTimer = null
  let status = 'idle'

  function emitStatus(next, detail) {
    if (status === next) return
    status = next
    if (onStatus) onStatus(next, detail || '')
  }

  function scheduleReconnect() {
    if (stopped) return
    const delay = RECONNECT_STEPS[Math.min(attempt, RECONNECT_STEPS.length - 1)]
    attempt += 1
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = setTimeout(connect, delay)
  }

  async function identify(payload) {
    const rpcVersion = 1
    const authentication = payload.authentication
    const frame = { op: 1, d: { rpcVersion, eventSubscriptions: EVENT_OUTPUTS } }
    if (authentication) {
      if (!password) throw new Error('OBS 需要密码，请在设置里填写')
      const secret = await sha256Base64(password + authentication.salt)
      frame.d.authentication = await sha256Base64(secret + authentication.challenge)
    }
    socket.send(JSON.stringify(frame))
  }

  function connect() {
    if (stopped) return
    emitStatus('connecting')
    try {
      socket = new WebSocket(`ws://${host}:${port}`)
    } catch (e) {
      emitStatus('error', e.message)
      scheduleReconnect()
      return
    }

    socket.onmessage = async (event) => {
      let message = null
      try {
        message = JSON.parse(event.data)
      } catch (e) {
        return
      }
      if (!message || typeof message.op !== 'number') return

      if (message.op === 0) {
        try {
          await identify(message.d || {})
        } catch (e) {
          emitStatus('error', e.message)
          safeClose()
          return
        }
        return
      }
      if (message.op === 2) {
        /* Identified：握手完成，重置退避，并补查一次当前录制状态
         * （OBS 先开始录制、声笺后进会的情况收不到 STARTED 事件） */
        attempt = 0
        emitStatus('connected')
        if (socket) {
          socket.send(
            JSON.stringify({
              op: 6,
              d: { requestType: 'GetRecordStatus', requestId: 'voxnote-record-status' }
            })
          )
        }
        return
      }
      if (message.op === 7) {
        const data = message.d || {}
        if (data.requestType !== 'GetRecordStatus') return
        const status = data.responseData || {}
        if (!status.outputActive) return
        if (onState) {
          onState({
            action: status.outputPaused ? 'paused' : 'started',
            active: true,
            path: '',
            snapshot: true,
            at: Date.now()
          })
        }
        return
      }
      if (message.op === 5) {
        const data = message.d || {}
        if (data.eventType !== 'RecordStateChanged') return
        const payload = data.eventData || {}
        const action = normalizeState(payload.outputState)
        if (!action) return
        if (onState) {
          onState({
            action,
            active: Boolean(payload.outputActive),
            path: payload.outputPath || '',
            at: Date.now()
          })
        }
      }
    }

    socket.onerror = () => {
      /* 浏览器只给一个笼统的 error，真正原因是 OBS 没开或端口不对 */
      emitStatus('error', '连不上 OBS，请确认 OBS 已打开并启用 WebSocket')
    }

    socket.onclose = () => {
      socket = null
      if (stopped) {
        emitStatus('idle')
        return
      }
      emitStatus('disconnected')
      scheduleReconnect()
    }
  }

  function safeClose() {
    if (!socket) return
    try {
      socket.close()
    } catch (e) {
      /* 已经断开时忽略 */
    }
    socket = null
  }

  return {
    start() {
      stopped = false
      attempt = 0
      connect()
    },
    stop() {
      stopped = true
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      safeClose()
      emitStatus('idle')
    },
    status() {
      return status
    }
  }
}
