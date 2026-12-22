<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const { settings, retentionOptions, exportRetentionOptions, cacheText, cacheBusy, clearCache } =
  useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>数据与存储</h2>
    </div>
    <div class="settings-row">
      <div class="settings-label">录音与原文保留</div>
      <div class="settings-control">
        <FpSelect v-model="settings.retention" :options="retentionOptions" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">导出文件保留</div>
      <div class="settings-control">
        <FpSelect v-model="settings.exportRetention" :options="exportRetentionOptions" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        本地缓存
        <span class="settings-hint">
          {{ cacheText }}。清理网页缓存与历史更新安装包，不会影响账号登录、设置和已下载的语音识别模型。
        </span>
      </div>
      <div class="settings-control">
        <FpButton size="sm" variant="glass" :loading="cacheBusy" @click="clearCache">清理</FpButton>
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        自动检查更新
        <span class="settings-hint">启动后自动检查，之后每 4 小时检查一次；发现新版本弹窗提示，可立即更新、稍后或忽略此版本</span>
      </div>
      <div class="settings-control">
        <FpSwitch v-model="settings.autoUpdate" size="sm" />
      </div>
    </div>
  </FpCard>
</template>
