<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const {
  displayVersion,
  updateChecking,
  installing,
  updateInfo,
  updatePercent,
  updateCheckStatusText,
  updateProgress,
  updateStatusText,
  checkUpdate,
  installUpdate,
  exportDiagnostics,
  openPolicy,
  openChangelog
} = useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>关于</h2>
      <span class="badge neutral mono">v{{ displayVersion }}</span>
    </div>
    <div class="settings-row">
      <div class="settings-label">版本与更新</div>
      <div class="settings-control">
        <FpButton
          size="sm"
          variant="glass"
          :loading="updateChecking"
          :disabled="updateChecking || installing"
          @click="checkUpdate"
        >
          {{ updateChecking ? '检查中…' : '检查更新' }}
        </FpButton>
        <FpButton
          v-if="updateInfo"
          size="sm"
          variant="primary"
          :loading="installing"
          :disabled="installing"
          @click="installUpdate"
        >
          {{ installing ? (updatePercent > 0 ? `下载中 ${updatePercent.toFixed(0)}%` : '准备下载…') : `下载 ${updateInfo.version}` }}
        </FpButton>
      </div>
    </div>
    <div v-if="updateChecking" class="update-progress">
      <div class="update-progress-track is-checking">
        <div class="update-progress-bar"></div>
      </div>
      <div class="update-progress-text">{{ updateCheckStatusText }}</div>
    </div>
    <div v-if="installing && updateProgress" class="update-progress">
      <div class="update-progress-track">
        <div class="update-progress-bar" :style="{ width: `${updatePercent}%` }"></div>
      </div>
      <div class="update-progress-text">{{ updateStatusText }}</div>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        更新说明
        <span class="settings-hint">查看当前版本与历史版本的更新内容（保留最近 5 个版本）</span>
      </div>
      <div class="settings-control">
        <FpButton size="sm" variant="glass" @click="openChangelog">查看更新记录</FpButton>
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">诊断日志</div>
      <div class="settings-control">
        <FpButton size="sm" variant="glass" @click="exportDiagnostics">导出日志</FpButton>
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">协议与条款</div>
      <div class="settings-control">
        <button type="button" class="link-btn" @click="openPolicy('服务协议')">服务协议</button>
        <button type="button" class="link-btn" @click="openPolicy('隐私政策')">隐私政策</button>
      </div>
    </div>
  </FpCard>
</template>

<style scoped>
.update-progress {
  margin: 4px 0 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(127, 127, 127, 0.08);
}
.update-progress-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.2);
  overflow: hidden;
}
.update-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--accent-grad, linear-gradient(90deg, #0a84ff, #5ac8fa));
  transition: width 0.2s ease;
}
.update-progress-track.is-checking .update-progress-bar {
  width: 36%;
  transition: none;
  animation: update-check-slide 1.15s ease-in-out infinite;
}
@keyframes update-check-slide {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(300%); }
}
.update-progress-text {
  margin-top: 8px;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--fp-text-2, #666);
  word-break: break-word;
}
</style>
