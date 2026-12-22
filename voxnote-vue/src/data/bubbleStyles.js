/* 实时字幕气泡皮肤：设置页选择器、设置页预览与会中字幕区共用同一份清单。
 * 具体样式在 styles/app.css 的 [data-bubble-style="..."] 规则里，这里只维护 id 与文案，
 * 新增皮肤时两处各加一段即可，无需改动模板。 */
export const BUBBLE_STYLES = [
  /* 经典：日常会议默认这一组，克制、耐看 */
  { id: 'glass', group: 'base', label: '玻璃', desc: '毛玻璃底 + 主题色渐变' },
  { id: 'soft', group: 'base', label: '柔彩', desc: '大圆角柔和色块，跟随主题色' },
  { id: 'paper', group: 'base', label: '纸片', desc: '实心卡片，长时间阅读更清晰' },
  { id: 'outline', group: 'base', label: '描边', desc: '透明底细描边，轻量不抢画面' },
  { id: 'tail', group: 'base', label: '对话', desc: '带小尖角的聊天气泡' },

  /* 可爱：粉彩糖衣、圆点尾巴、奶油高光，适合轻松的小会 */
  { id: 'candy', group: 'cute', label: '糖果', desc: '粉蓝双色糖衣，圆润饱满' },
  { id: 'cloud', group: 'cute', label: '云朵', desc: '淡紫奶白 + 圆点尾巴，软乎乎' },
  { id: 'cream', group: 'cute', label: '奶油', desc: '暖黄奶油底，带一层内高光' },

  /* 酷：霓虹发光、等宽终端、全息渐变描边，适合深夜赶工 */
  { id: 'neon', group: 'cool', label: '霓虹', desc: '主题色描边 + 外发光' },
  { id: 'terminal', group: 'cool', label: '终端', desc: '等宽字体 + 左侧信号条' },
  { id: 'holo', group: 'cool', label: '全息', desc: '青紫渐变描边，半透明面板' }
]

export const BUBBLE_GROUPS = [
  { id: 'base', label: '经典', hint: '日常会议', items: BUBBLE_STYLES.filter((item) => item.group === 'base') },
  { id: 'cute', label: '可爱', hint: '轻松小会', items: BUBBLE_STYLES.filter((item) => item.group === 'cute') },
  { id: 'cool', label: '酷', hint: '深夜赶工', items: BUBBLE_STYLES.filter((item) => item.group === 'cool') }
]

export const DEFAULT_BUBBLE_STYLE = 'glass'

/* 本地设置可能来自旧版本或被手工改坏，统一收敛到合法值 */
export function normalizeBubbleStyle(value) {
  return BUBBLE_STYLES.some((item) => item.id === value) ? value : DEFAULT_BUBBLE_STYLE
}

export function bubbleStyleLabel(value) {
  const item = BUBBLE_STYLES.find((entry) => entry.id === normalizeBubbleStyle(value))
  return item ? item.label : '玻璃'
}
