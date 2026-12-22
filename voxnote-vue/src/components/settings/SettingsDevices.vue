<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const { settings, micOptions, micTitle, openDeviceCheck } = useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>设备与入会</h2>
    </div>
    <div class="settings-row">
      <div class="settings-label">默认麦克风</div>
      <div class="settings-control">
        <FpSelect v-model="settings.mic" :options="micOptions" :title="micTitle" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">入会前预览</div>
      <div class="settings-control">
        <FpSwitch v-model="settings.prejoinPreview" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">设备检测</div>
      <div class="settings-control">
        <FpButton size="sm" variant="glass" @click="openDeviceCheck">打开检测</FpButton>
      </div>
    </div>
  </FpCard>
</template>
