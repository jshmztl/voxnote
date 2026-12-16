/* 登录 / 注册的频率限制
 * 单实例部署，计数放进程内存即可：按客户端 IP 分桶，滑动窗口统计，
 * 进程重启后清零（宁可短暂放宽，也不引入 Redis 依赖）。
 */
const buckets = new Map()
const MAX_KEYS = 5000

/* 只清理过期的桶，避免长期运行后 Map 无限膨胀 */
function prune(now, windowMs) {
  if (buckets.size <= MAX_KEYS) return
  for (const [key, item] of buckets) {
    if (item.times.every((t) => now - t >= windowMs)) buckets.delete(key)
  }
}

/* 只判断是否已经超限，不记账 */
export function blocked(key, limit, windowMs, now = Date.now()) {
  const item = buckets.get(key)
  if (!item) return { blocked: false, retryAfterSec: 0 }

  const times = item.times.filter((t) => now - t < windowMs)
  if (!times.length) {
    buckets.delete(key)
    return { blocked: false, retryAfterSec: 0 }
  }

  buckets.set(key, { times, windowMs })
  if (times.length < limit) return { blocked: false, retryAfterSec: 0 }

  return {
    blocked: true,
    retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - times[0])) / 1000))
  }
}

/* 记一次尝试，返回窗口内的次数 */
export function hit(key, windowMs, now = Date.now()) {
  prune(now, windowMs)
  const item = buckets.get(key)
  const times = (item ? item.times : []).filter((t) => now - t < windowMs)
  times.push(now)
  buckets.set(key, { times, windowMs })
  return times.length
}

export function reset(key) {
  buckets.delete(key)
}

/* 把剩余秒数说成人话，直接拼进返回给用户的提示里 */
export function retryText(retryAfterSec) {
  if (retryAfterSec >= 3600) return `${Math.ceil(retryAfterSec / 3600)} 小时`
  return `${Math.max(1, Math.ceil(retryAfterSec / 60))} 分钟`
}
