/* 会后识别进度展示用的小工具：阶段文案与当前会后模型解析 */
export const ASR_STAGE_LABELS = {
  queued: '等待领取',
  starting: '准备识别',
  downloading: '下载录音',
  decoding: '解码与切句',
  loading: '加载识别模型',
  recognizing: '识别音频',
  saving: '写回字幕',
  done: '已完成',
  failed: '识别失败'
}

export function asrStageLabel(stage) {
  return ASR_STAGE_LABELS[String(stage || '')] || '识别中'
}

/* 当前生效的会后识别模型（未安装或没有可用模型时返回 null） */
export function effectivePostModel(status) {
  if (!status || !status.effectivePostId) return null
  const list = Array.isArray(status.models) ? status.models : []
  return list.find((item) => item.id === status.effectivePostId && item.installed) || null
}

/* 预计剩余时间：秒 → 人类可读文案；0 或非法值返回空串（界面不展示） */
export function formatEta(seconds) {
  const n = Number(seconds)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 45) return '不到 1 分钟'
  const mins = Math.max(1, Math.round(n / 60))
  if (mins < 60) return `约 ${mins} 分钟`
  const hours = Math.floor(mins / 60)
  const rest = mins % 60
  return rest ? `约 ${hours} 小时 ${rest} 分钟` : `约 ${hours} 小时`
}
