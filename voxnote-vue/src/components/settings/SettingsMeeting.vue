<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const { settings } = useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>会议默认</h2>
    </div>
    <div class="settings-row">
      <div class="settings-label">默认开启录音</div>
      <div class="settings-control">
        <FpSwitch v-model="settings.defaultRecording" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">默认开启实时字幕</div>
      <div class="settings-control">
        <FpSwitch v-model="settings.defaultCaptions" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">入会时自动静音</div>
      <div class="settings-control">
        <FpSwitch v-model="settings.autoMute" size="sm" />
      </div>
    </div>
  </FpCard>
</template>
