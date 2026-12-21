/* 声笺 · 会议事件流（SSE）
 * 字幕要所有参会者低延迟可见：写入接口落库后立刻推给订阅了这场会议的长连接。
 * 进程内只维护连接集合，不缓存消息——客户端断线重连时带 ?after= 游标补齐。
 */
const rooms = new Map()

function frame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/* 把一条长连接挂到会议房间；返回取消订阅函数 */
export function subscribe(meetingId, res) {
  const key = String(meetingId)
  let set = rooms.get(key)
  if (!set) {
    set = new Set()
    rooms.set(key, set)
  }
  set.add(res)

  /* 15 秒一次具名 ping 事件：既防止代理掐掉空闲连接，也让客户端能感知连接是否还活着
   * （SSE 注释帧对浏览器 JS 不可见，无法用来做卡死检测） */
  const ping = () => {
    if (res.writableEnded || res.destroyed) return
    res.write(frame('ping', { t: Date.now() }))
  }
  ping()
  const timer = setInterval(ping, 15000)

  return () => {
    clearInterval(timer)
    set.delete(res)
    if (!set.size) rooms.delete(key)
  }
}

/* 推一条事件给房间里的所有订阅者；-1 标记表示连接已写坏，顺手清掉 */
export function publish(meetingId, event, data) {
  const set = rooms.get(String(meetingId))
  if (!set || !set.size) return 0
  const payload = frame(event, data)
  let sent = 0
  set.forEach((res) => {
    if (res.writableEnded || res.destroyed) {
      set.delete(res)
      return
    }
    res.write(payload)
    sent += 1
  })
  if (!set.size) rooms.delete(String(meetingId))
  return sent
}

export function eventFrame(event, data) {
  return frame(event, data)
}

export function subscriberCount(meetingId) {
  const set = rooms.get(String(meetingId))
  return set ? set.size : 0
}
