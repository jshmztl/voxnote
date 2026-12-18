import { API_BASE } from '../data/http'

export const STATUS_META = {
  live: { label: '进行中', type: 'danger' },
  scheduled: { label: '待开始', type: null },
  processing: { label: '处理中', type: 'warning' },
  partial_ready: { label: '部分完成', type: 'warning' },
  ended_unexpected: { label: '异常结束', type: 'warning' },
  ready: { label: '已完成', type: 'success' },
  expired: { label: '已过期', type: null }
}

export function statusMeta(status) {
  return STATUS_META[status] || STATUS_META.ready
}

const AVATAR_PALETTE = [
  '#007AFF', '#00C7BE', '#FF9500', '#FF375F', '#5856D6',
  '#34C759', '#30B0C7', '#AF52DE', '#A2845E', '#6C6C70'
]

/* 没有配色字段时按姓名稳定取色，保证同一个人在各页面颜色一致 */
export function avatarColor(name) {
  const text = String(name || '')
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) % 100000
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length]
}

export function fmtDuration(seconds) {
  const total = Math.max(0, Math.round(seconds || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/* 9 位会议号按 3-3-3 分组，便于口头播报 */
export function fmtMeetingNo(no) {
  const digits = String(no || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length !== 9) return digits
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`
}

/* 邀请链接指向服务端的产品落地页：网页版已下线，页面会显示会议号并引导装桌面端
 * 链接形如 http://IP:8787/?join=<code> */
export function inviteUrl(code) {
  const value = String(code || '').trim()
  if (!value) return ''
  const origin = API_BASE || (typeof window !== 'undefined' ? window.location.origin : '')
  return `${String(origin).replace(/\/$/, '')}/?join=${encodeURIComponent(value)}`
}
