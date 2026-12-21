/* 主持人心跳独立于渲染层：由主进程定时 POST，窗口隐藏、渲染层卡顿或请求队列堵塞都不影响。
 * 成功按 intervalMs 续约，失败按 retryMs 快速重试；超时用 AbortController 收口，避免请求悬挂。
 * 每次发送结果通过 onEvent 写入客户端诊断日志，便于与服务端日志对齐排查。 */
export function createHostHeartbeat({
  fetchImpl,
  intervalMs = 15000,
  retryMs = 4000,
  timeoutMs = 8000,
  onEvent = () => {}
}) {
  let session = null

  function notify(event, fields) {
    try {
      onEvent(event, fields || {})
    } catch (e) {
      /* 日志回调失败不影响心跳 */
    }
  }

  function stop() {
    if (!session) return
    const current = session
    session = null
    if (current.timer) clearTimeout(current.timer)
    if (current.controller) current.controller.abort()
    notify('heartbeat_stop', { meetingId: current.meetingId, attempts: current.attempt })
  }

  function start({ meetingId, baseUrl, token } = {}) {
    stop()
    const id = String(meetingId || '')
    const base = String(baseUrl || '').replace(/\/+$/, '')
    const auth = String(token || '')
    if (!id || !/^https?:\/\//i.test(base) || !auth || typeof fetchImpl !== 'function') {
      notify('heartbeat_invalid', { meetingId: id || '', hasBaseUrl: Boolean(base), hasToken: Boolean(auth) })
      return { ok: false, error: '心跳参数不完整' }
    }
    const current = { meetingId: id, attempt: 0, timer: null, controller: null }
    session = current
    const url = `${base}/v1/meetings/${encodeURIComponent(id)}/heartbeat`
    notify('heartbeat_start', { meetingId: id, intervalMs, retryMs, timeoutMs })

    const tick = async () => {
      if (session !== current) return
      current.attempt += 1
      const attempt = current.attempt
      const startedAt = Date.now()
      const controller = new AbortController()
      current.controller = controller
      let timedOut = false
      let ok = false
      let httpStatus = 0
      let code = null
      let reason = ''
      let errorMessage = ''
      const timeout = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${auth}` },
          signal: controller.signal
        })
        httpStatus = Number(res && res.status) || 0
        if (res && res.ok) {
          const payload = await res.json().catch(() => null)
          code = payload && typeof payload.code === 'number' ? payload.code : null
          ok = code === 0
          if (!ok) reason = 'bad_code'
        } else {
          reason = `http_${httpStatus || 'error'}`
        }
      } catch (err) {
        errorMessage = String((err && err.message) || err || '').slice(0, 180)
        reason = timedOut
          ? 'timeout'
          : err && err.name === 'AbortError'
            ? 'aborted'
            : 'network'
      } finally {
        clearTimeout(timeout)
        if (current.controller === controller) current.controller = null
      }
      if (session !== current) return
      const ms = Date.now() - startedAt
      const nextMs = ok ? intervalMs : retryMs
      if (ok) {
        notify('heartbeat_ok', { meetingId: id, attempt, ms, httpStatus, nextMs })
      } else {
        notify('heartbeat_fail', {
          meetingId: id,
          attempt,
          ms,
          reason,
          httpStatus,
          code,
          error: errorMessage || undefined,
          nextMs
        })
      }
      current.timer = setTimeout(tick, nextMs)
      if (current.timer.unref) current.timer.unref()
    }

    tick()
    return { ok: true }
  }

  return {
    start,
    stop,
    isRunning: () => Boolean(session)
  }
}
