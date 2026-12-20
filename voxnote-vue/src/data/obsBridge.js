/* OBS 联动桥：直连 obs-websocket v5（OBS 28+ 内置），只订阅录制状态
 * - 单向：OBS 点开始 / 暂停 / 恢复 / 停止，这里把状态抛给会中录音器
 * - 用渲染层原生 WebSocket，不引入任何依赖，也不用改 OBS 安装包
 * - OBS 没开、密码错、中途重启都只降级为“未联动”，绝不影响开会
 */

const EVENT_OUTPUTS = 1 << 6
const RECONNECT_STEPS = [1000, 2000, 4000, 8000, 15000, 30000]

function toBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

/* ---------- SHA-256 ----------
 * WebCrypto 的 crypto.subtle 只在安全上下文（HTTPS / localhost / 桌面端 app://）可用；
 * 网页版通过 http://<服务器 IP> 打开时 crypto.subtle 是 undefined，开启 OBS 身份认证就会认证失败。
 * 这里在 WebCrypto 不可用时退回纯 JS 实现，保证网页版也能算出 OBS 需要的认证串。 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

function sha256Bytes(data) {
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const len = data.length
  const bitLenHi = Math.floor((len * 8) / 0x100000000)
  const bitLenLo = (len * 8) >>> 0
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6)
  padded.set(data)
  padded[len] = 0x80
  const dv = new DataView(padded.buffer)
  dv.setUint32(padded.length - 8, bitLenHi)
  dv.setUint32(padded.length - 4, bitLenLo)
  const w = new Uint32Array(64)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15]
      const y = w[i - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = H[0]
    let b = H[1]
    let c = H[2]
    let d = H[3]
    let e = H[4]
    let f = H[5]
    let g = H[6]
    let h = H[7]
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    H[0] = (H[0] + a) >>> 0
    H[1] = (H[1] + b) >>> 0
    H[2] = (H[2] + c) >>> 0
    H[3] = (H[3] + d) >>> 0
    H[4] = (H[4] + e) >>> 0
    H[5] = (H[5] + f) >>> 0
    H[6] = (H[6] + g) >>> 0
    H[7] = (H[7] + h) >>> 0
  }
  const out = new Uint8Array(32)
  const outDv = new DataView(out.buffer)
  for (let i = 0; i < 8; i += 1) outDv.setUint32(i * 4, H[i])
  return out
}

async function sha256Base64(text) {
  const data = new TextEncoder().encode(text)
  const subtle = typeof crypto !== 'undefined' && crypto ? crypto.subtle : null
  if (subtle && typeof subtle.digest === 'function') {
    try {
      return toBase64(new Uint8Array(await subtle.digest('SHA-256', data)))
    } catch (e) {
      /* 极少数环境 WebCrypto 调用失败时退回纯 JS 实现 */
    }
  }
  return toBase64(sha256Bytes(data))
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
      try {
        const secret = await sha256Base64(password + authentication.salt)
        frame.d.authentication = await sha256Base64(secret + authentication.challenge)
      } catch (e) {
        throw new Error(`OBS 认证信息计算失败：${(e && e.message) || e}`)
      }
    }
    socket.send(JSON.stringify(frame))
  }

  function connect() {
    if (stopped) return
    emitStatus('connecting')
    /* 每条连接的握手进度：用来在断开时区分「没连上」「密码错」「握手中断」 */
    let connHello = false
    let connIdentified = false
    let connError = ''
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
          connError = e.message
          emitStatus('error', connError)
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
        /* 4009 为 obs-websocket v5 的认证失败关闭码；其余握手中断统一按密码/认证失败提示。
         * 这里保留 error 状态（不再立刻改成 disconnected），会议页顶部才能持续显示「OBS 连接失败」 */
        if (connError) {
          /* identify 阶段已经给出明确原因（没填密码 / 认证计算失败等） */
          emitStatus('error', connError)
        } else if (event && event.code === 4009) {
          emitStatus('error', 'OBS 密码错误，请检查设置里的 WebSocket 密码')
        } else if (connHello) {
          emitStatus('error', 'OBS 认证失败，请检查设置里的 WebSocket 密码')
        } else {
          emitStatus('error', '连不上 OBS，请确认 OBS 已打开并启用 WebSocket 服务器（工具 → WebSocket 服务器设置）')
        }
      } else {
        emitStatus('disconnected')
      }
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
