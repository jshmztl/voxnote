import { inject } from 'vue'

/* 设置页上下文：SettingsView 编排状态与逻辑后注入，分区子组件按需取用 */
export const SETTINGS_CONTEXT_KEY = Symbol('settings-context')

export function useSettingsContext() {
  const context = inject(SETTINGS_CONTEXT_KEY, null)
  if (!context) {
    throw new Error('Settings context is not provided')
  }
  return context
}
