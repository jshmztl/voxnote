import { computed } from 'vue'
import { theme } from 'fluidpill'

export const themeItems = [
  { label: '自动', value: 'auto' },
  { label: '浅色', value: 'light' },
  { label: '深色', value: 'dark' }
]

/* 共享主题状态：导航与设置页共用，持久化键与 fluidpill 一致 */
export const themeModel = computed({
  get: () => theme.value,
  set: (value) => {
    theme.value = value
    try {
      localStorage.setItem('fluidpill-theme', value)
    } catch (e) {
      /* 隐私模式下忽略 */
    }
  }
})
