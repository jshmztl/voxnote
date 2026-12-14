export const STATUS_META = {
  live: { label: '进行中', type: 'danger' },
  scheduled: { label: '待开始', type: null },
  processing: { label: '处理中', type: 'warning' },
  ready: { label: '已完成', type: 'success' },
  expired: { label: '已过期', type: null }
}

export function statusMeta(status) {
  return STATUS_META[status] || STATUS_META.ready
}

export function fmtDuration(seconds) {
  const total = Math.max(0, Math.round(seconds || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
