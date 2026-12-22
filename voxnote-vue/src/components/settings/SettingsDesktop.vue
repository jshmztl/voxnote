<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const { settings, desktopShell, closeActionItems, shortcutConflicts } = useSettingsContext()
</script>

<template>
  <FpCard
    v-if="desktopShell"
    class="glass-card settings-card reveal"
    :bordered="false"
    shadow="never"
  >
    <div class="card-head">
      <h2>桌面端</h2>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        关闭主窗口时
        <span class="settings-hint">最小化到托盘后会议继续运行；会中最小化或隐藏会自动呼出悬浮窗</span>
      </div>
      <div class="settings-control">
        <FpSegmented v-model="settings.closeAction" :items="closeActionItems" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        全局快捷键
        <span class="settings-hint">
          仅会议中生效：Ctrl/Cmd+Shift+M 静音 · +C 字幕 · +R 录音暂停（主持人）
        </span>
      </div>
      <div class="settings-control">
        <FpSwitch v-model="settings.shortcuts" size="sm" />
      </div>
    </div>
    <FpAlert
      v-if="shortcutConflicts.length"
      class="settings-banner"
      type="warning"
      title="快捷键被占用"
    >
      {{ shortcutConflicts.map((item) => item.accelerator).join('、') }}，请关闭冲突应用后重新入会
    </FpAlert>
  </FpCard>
</template>

<style scoped>
.settings-banner {
  margin-top: 10px;
}
</style>
