import { computed } from 'vue'
import { BUBBLE_GROUPS, bubbleStyleLabel } from '../data/bubbleStyles'

/* 字幕与音频：降噪档位、字幕位置 / 字号与气泡皮肤选项 */
export function useSettingsCaptions(settings) {
  const positionItems = [
    { label: '顶部', value: 'top' },
    { label: '底部', value: 'bottom' }
  ]

  const denoiseItems = [
    { label: '关闭', value: 'off' },
    { label: '标准', value: 'standard' },
    { label: '增强', value: 'enhanced' }
  ]

  const sizeTooltip = (value) => `${value} px`

  /* 字幕气泡皮肤：清单在 data/bubbleStyles.js，样式在 app.css，这里只做选择与预览 */
  const bubbleGroups = BUBBLE_GROUPS
  const activeBubbleLabel = computed(() => bubbleStyleLabel(settings.captionBubble))

  return { positionItems, denoiseItems, sizeTooltip, bubbleGroups, activeBubbleLabel }
}
