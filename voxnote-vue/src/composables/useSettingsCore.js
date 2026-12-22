import { reactive, watch } from 'vue'
import { showToast } from 'fluidpill'
import { SETTINGS_DEFAULTS, loadSettings, saveSettings } from '../data/settings'
import { themeModel } from './useAppTheme'
import { resetAccent } from './useAppAccent'

/* 设置页核心状态：本机偏好读写、恢复默认与协议提示 */
export function useSettingsCore() {
  const settings = reactive(loadSettings())

  watch(
    settings,
    () => {
      saveSettings(settings)
    },
    { deep: true }
  )

  /* 桌面端专属能力：网页版隐藏全局快捷键设置 */
  const desktopShell = typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.shortcuts)

  function resetSettings() {
    Object.assign(settings, SETTINGS_DEFAULTS)
    themeModel.value = 'auto'
    resetAccent()
    showToast({ message: '已恢复默认设置，主题与主题色回到默认', tone: 'success' })
  }

  function openPolicy(name) {
    showToast({ message: `${name}将在正式版本开放`, tone: 'info' })
  }

  return { settings, desktopShell, resetSettings, openPolicy }
}
