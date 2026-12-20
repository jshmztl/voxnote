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
    /* 每条连接的握手进度：用来在断开时区分「没连上」「密码错」「握手中断」 */
    let connHello = false
    let connIdentified = false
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
        connHello = true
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
        connIdentified = true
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
      /* 浏览器只给一个笼统的 error：没收到 Hello 通常是 OBS 未启用 WebSocket 服务器或端口不对 */
      if (!connHello) emitStatus('error', '连不上 OBS，请确认 OBS 已打开并启用 WebSocket 服务器（工具 → WebSocket 服务器设置）')
    }

    socket.onclose = (event) => {
      socket = null
      if (stopped) {
        emitStatus('idle')
        return
      }
      if (!connIdentified) {
        /* 4009 为 obs-websocket v5 的认证失败关闭码；其余握手中断统一按密码/认证失败提示 */
        if (event && event.code === 4009) {
          emitStatus('error', 'OBS 密码错误，请检查设置里的 WebSocket 密码')
        } else if (connHello) {
          emitStatus('error', 'OBS 认证失败，请检查设置里的 WebSocket 密码')
        } else {
          emitStatus('error', '连不上 OBS，请确认 OBS 已打开并启用 WebSocket 服务器（工具 → WebSocket 服务器设置）')
        }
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

/* 测试 OBS 连接：一次性握手（Hello → Identify → Identified → GetRecordStatus），不订阅事件、
 * 不触发重连；成功返回 { obsVersion, recording: { active, paused } }，
 * 失败抛出带明确原因的中文错误（未启用 WebSocket / 密码错误 / 超时），供设置页「测试 OBS 连接」展示。 */
export function testObsConnection({ host = '127.0.0.1', port = 4455, password = '', timeoutMs = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    const targetPort = Number(port) || 4455
    const notReachable = `无法连接 OBS（${host}:${targetPort}）：请确认 OBS 已启动，并在「工具 → WebSocket 服务器设置」勾选「启用 WebSocket 服务器」且端口一致`
    const authFailed = '认证失败：WebSocket 密码不正确（区分大小写），请核对 OBS「工具 → WebSocket 服务器设置」里的密码'
    let ws = null
    let settled = false
    let helloSent = false
    let identified = false
    let obsVersion = ''
    let timer = null

    const finish = (ok, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (ws) {
        try {
          ws.onopen = null
          ws.onmessage = null
          ws.onerror = null
          ws.onclose = null
          ws.close()
        } catch (e) {
          /* 已经断开时忽略 */
        }
      }
      if (ok) resolve(value)
      else reject(value)
    }

    timer = setTimeout(() => {
      finish(false, new Error(identified ? 'OBS 已连接，但查询录制状态超时' : '连接 OBS 超时：请检查 OBS 是否开启 WebSocket 服务器以及端口是否正确'))
    }, timeoutMs)

    try {
      ws = new WebSocket(`ws://${host}:${targetPort}`)
    } catch (e) {
      finish(false, new Error('WebSocket 地址不合法，请检查端口（默认 4455）'))
      return
    }

    ws.onerror = () => {
      /* 浏览器只给笼统 error：若还没收到 Hello，说明根本没连上 OBS 的 WebSocket 端口 */
      if (!helloSent) finish(false, new Error(notReachable))
    }

    ws.onclose = (event) => {
      if (settled) return
      if (event && event.code === 4009) finish(false, new Error(authFailed))
      else if (!helloSent) finish(false, new Error(notReachable))
      else if (!identified) finish(false, new Error(authFailed))
      else finish(false, new Error('OBS 在返回录制状态前断开了连接'))
    }

    ws.onmessage = async (event) => {
      let message = null
      try {
        message = JSON.parse(event.data)
      } catch (e) {
        return
      }
      if (!message || typeof message.op !== 'number') return

      if (message.op === 0) {
        helloSent = true
        const hello = message.d || {}
        obsVersion = String(hello.obsWebSocketVersion || '')
        const frame = { op: 1, d: { rpcVersion: 1, eventSubscriptions: 0 } }
        const authentication = hello.authentication
        if (authentication) {
          if (!password) {
            finish(false, new Error('OBS 已启用认证，但设置里的 WebSocket 密码为空，请填写密码后再测试'))
            return
          }
          try {
            const secret = await sha256Base64(password + authentication.salt)
            frame.d.authentication = await sha256Base64(secret + authentication.challenge)
          } catch (e) {
            finish(false, new Error(`计算 OBS 认证信息失败：${e.message || e}`))
            return
          }
        }
        try {
          ws.send(JSON.stringify(frame))
        } catch (e) {
          finish(false, new Error('向 OBS 发送认证信息失败'))
        }
        return
      }

      if (message.op === 2) {
        identified = true
        try {
          ws.send(
            JSON.stringify({
              op: 6,
              d: { requestType: 'GetRecordStatus', requestId: 'voxnote-test-connection' }
            })
          )
        } catch (e) {
          finish(false, new Error('向 OBS 查询录制状态失败'))
        }
        return
      }

      if (message.op === 7) {
        const data = message.d || {}
        if (data.requestType !== 'GetRecordStatus') return
        const status = data.responseData || {}
        finish(true, {
          obsVersion,
          recording: { active: Boolean(status.outputActive), paused: Boolean(status.outputPaused) }
        })
      }
    }
  })
}
