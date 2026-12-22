import { computed, onMounted, ref, watch } from 'vue'

/* 桌面端设置：关闭主窗口行为与全局快捷键状态 */
export function useSettingsDesktop(settings, desktopShell) {
  /* 关闭主窗口的行为：每次询问 / 最小化到托盘（会中自动呼出悬浮窗）/ 直接退出 */
  const closeActionItems = [
    { label: '每次询问', value: 'ask' },
    { label: '最小化到托盘', value: 'tray' },
    { label: '直接退出', value: 'quit' }
  ]
  const shortcutStatus = ref([])
  const shortcutConflicts = computed(() =>
    shortcutStatus.value.filter((item) => item && item.ok === false)
  )

  onMounted(() => {
    if (desktopShell) {
      /* 会中注册结果存在本地：有冲突时设置页持续提示，直到下次入会重新注册 */
      try {
        const stored = JSON.parse(localStorage.getItem('voxnote-shortcut-status') || '[]')
        if (Array.isArray(stored) && stored.length) shortcutStatus.value = stored
      } catch (e) {
        /* 本地记录损坏时忽略 */
      }
    }
  })

  /* 关闭全局快捷键总开关时立刻注销（会中修改立即生效） */
  watch(
    () => settings.shortcuts,
    (value) => {
      if (!value && desktopShell) {
        window.voxnote.shortcuts.unregister().catch(() => {})
        shortcutStatus.value = []
        try {
          localStorage.removeItem('voxnote-shortcut-status')
        } catch (e) {
          /* 本地记录清理失败忽略 */
        }
      }
    }
  )

  return { closeActionItems, shortcutStatus, shortcutConflicts }
}
