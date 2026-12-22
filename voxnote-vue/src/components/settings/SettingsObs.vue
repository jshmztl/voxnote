<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const { settings, obsTesting, obsTestResult, testObsConnectionClick } = useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>OBS 联动</h2>
    </div>
    <div class="settings-row">
      <div class="settings-label">跟随 OBS 录制</div>
      <div class="settings-control">
        <FpSwitch v-model="settings.obsSync" size="sm" />
      </div>
    </div>
    <div v-if="settings.obsSync" class="settings-row">
      <div class="settings-label">WebSocket 端口</div>
      <div class="settings-control">
        <FpInput v-model="settings.obsPort" size="sm" placeholder="4455" />
      </div>
    </div>
    <div v-if="settings.obsSync" class="settings-row">
      <div class="settings-label">WebSocket 密码</div>
      <div class="settings-control">
        <FpInput v-model="settings.obsPassword" size="sm" type="password" show-password placeholder="OBS 里设置的密码" />
      </div>
    </div>
    <div v-if="settings.obsSync" class="settings-row">
      <div class="settings-label">连接测试</div>
      <div class="settings-control">
        <FpButton size="sm" variant="glass" :loading="obsTesting" @click="testObsConnectionClick">
          {{ obsTesting ? '正在连接…' : '测试 OBS 连接' }}
        </FpButton>
      </div>
    </div>
    <FpAlert
      v-if="settings.obsSync && obsTestResult"
      :key="obsTestResult.message"
      class="settings-banner"
      :type="obsTestResult.ok ? 'success' : 'error'"
      :title="obsTestResult.ok ? 'OBS 连接正常' : 'OBS 连接失败'"
    >
      {{ obsTestResult.message }}
    </FpAlert>
    <p v-if="settings.obsSync" class="obs-tip">
      OBS 只负责录画面，音频仍由声笺按人分轨、边录边传。OBS 28 及以上：工具 → WebSocket
      服务器设置 → 启用，端口默认 4455；点录制/暂停/停止会同步到会中录音。
    </p>
  </FpCard>
</template>

<style scoped>
.settings-banner {
  margin-top: 10px;
}
</style>
