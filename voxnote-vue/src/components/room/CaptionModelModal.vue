<script setup>
import { inject } from 'vue'
import { ROOM_CONTEXT } from './roomContext'
import AsrModelSources from '../AsrModelSources.vue'

const ctx = inject(ROOM_CONTEXT)
const {
  captionModelOpen,
  handleCaptionModalBeforeClose,
  captionModels,
  captionPickModel,
  captionModelImporting,
  captionModelBusy,
  chooseCaptionModel,
  formatModelSize,
  captionModelPercent,
  captionModelStatusText,
  captionModelError,
  captionModelProgress,
  dismissCaptionModelError,
  captionManualOpen,
  captionModel,
  openCaptionModelFolder,
  copyCaptionModelDir,
  scanCaptionManual,
  importCaptionModel,
  captionModelDownloading,
  cancelCaptionDownload,
  downloadCaptionModel
} = ctx
</script>

<template>
  <FpModal
    v-model:visible="captionModelOpen"
    :before-close="handleCaptionModalBeforeClose"
    title="下载语音识别模型"
  >
    <template #header>
      <h3 class="modal-title">开启实时字幕前选择语音识别模型</h3>
    </template>
    <p class="modal-note">
      实时字幕由主持人电脑上的本地模型识别，所有参会者都能实时看到带发言人头像与姓名的气泡字幕。
      请在下方选择会议中要使用的模型：0.6B 响应更快、适合实时字幕；1.7B 识别更准、占用更高。
      点击主按钮后，应用会自动下载到本地模型目录、校验大小与 SHA-256 并安装，完成后自动加载模型并开启字幕；
      网络不稳定时，可展开「手动下载」，把下载好的文件放到应用本地模型目录后扫描导入。
    </p>
    <div class="caption-model-choice">
      <div class="caption-model-choice-label">会议中 · 实时字幕模型</div>
      <div class="caption-model-options">
        <button
          v-for="model in captionModels"
          :key="`caption-pick-${model.id}`"
          type="button"
          class="caption-model-option"
          :class="{ active: captionPickModel.id === model.id }"
          :disabled="captionModelImporting || captionModelBusy"
          @click="chooseCaptionModel(model.id)"
        >
          <span class="caption-model-radio" aria-hidden="true" />
          <span class="caption-model-option-main">
            <span class="caption-model-option-title">
              <strong>{{ model.displayName }}</strong>
              <FpTag v-if="model.id === 'qwen3-asr-0.6b'" size="sm" type="primary">推荐实时字幕</FpTag>
              <FpTag size="sm" :type="model.installed ? 'success' : 'warning'">
                {{ model.installed ? '已安装' : `约 ${formatModelSize(model.sizeBytes)}` }}
              </FpTag>
            </span>
            <span class="caption-model-option-desc">
              {{ model.id.includes('1.7') ? '识别更准确，占用内存 / 显存更高' : '响应更快、占用更低' }}
            </span>
          </span>
        </button>
      </div>
      <div class="caption-model-choice-hint">
        {{ captionPickModel.displayName }} · 约 {{ formatModelSize(captionPickModel.sizeBytes || 850423456) }}
        （{{ captionPickModel.fileName || 'Qwen3-ASR-0.6B-Q8_0.gguf' }}）
        <template v-if="captionPickModel.installed"> · 已安装，点击下方按钮直接启用</template>
      </div>
    </div>
    <div v-if="captionModelImporting" class="caption-model-progress">
      <div class="update-progress-track">
        <div class="update-progress-bar" :style="{ width: `${captionModelPercent}%` }" />
      </div>
      <div class="update-progress-text">{{ captionModelStatusText }}</div>
    </div>
    <FpAlert
      v-if="captionModelError || (captionModelProgress && captionModelProgress.phase === 'failed')"
      :key="captionModelError || captionModelProgress.message"
      class="caption-model-error-banner"
      type="error"
      title="模型下载失败"
      closable
      @close="dismissCaptionModelError"
    >
      {{ captionModelError || captionModelProgress.message }}
    </FpAlert>

    <div v-if="captionManualOpen" class="caption-model-manual">
      <FpAlert type="info" title="手动下载兜底">
        在下方地址任选一个下载模型，把下载好的 .gguf 或整包 .zip 放到应用的本地模型目录，再点「扫描并导入」。
        该目录位于应用数据目录下，清理浏览器下载目录不会影响它。
      </FpAlert>
      <div class="caption-model-path">
        <div class="caption-model-path-copy">
          <span>应用本地模型目录</span>
          <code>{{ captionPickModel.manualDir || captionModel.manualDir || '正在读取路径…' }}</code>
        </div>
        <div class="caption-model-path-actions">
          <FpButton size="sm" variant="glass" @click="openCaptionModelFolder">
            <Icon name="folder" :size="14" />打开目录
          </FpButton>
          <FpButton size="sm" variant="glass" @click="copyCaptionModelDir">
            <Icon name="copy" :size="14" />复制路径
          </FpButton>
        </div>
      </div>
      <AsrModelSources :sources="captionPickModel.sources || []" />
      <div class="caption-model-manual-actions">
        <FpButton size="sm" variant="primary" :loading="captionModelBusy && !captionModelImporting" :disabled="captionModelImporting" @click="scanCaptionManual">
          <Icon name="search" :size="14" />扫描并导入
        </FpButton>
        <FpButton size="sm" variant="ghost" :disabled="captionModelImporting" @click="importCaptionModel">
          <Icon name="upload" :size="14" />选择其他位置文件
        </FpButton>
      </div>
    </div>
    <button
      v-else
      type="button"
      class="caption-model-manual-toggle"
      @click="captionManualOpen = true"
    >
      <Icon name="folder" :size="13" />网络有问题？切换为手动下载
    </button>

    <template #footer>
      <FpButton
        variant="ghost"
        :disabled="captionModelImporting || captionModelBusy"
        @click="captionModelOpen = false"
      >
        暂不开启
      </FpButton>
      <FpButton v-if="captionModelDownloading" variant="ghost" @click="cancelCaptionDownload">
        <Icon name="x" :size="15" />取消下载
      </FpButton>
      <FpButton
        variant="primary"
        :loading="captionModelImporting || captionModelBusy"
        :disabled="captionModelImporting || captionModelBusy"
        @click="downloadCaptionModel"
      >
        <Icon v-if="!captionModelImporting && !captionModelBusy" name="download" :size="15" />
        {{
          captionModelDownloading
            ? '正在下载模型…'
            : captionModelImporting
              ? '正在校验并安装…'
              : captionPickModel.installed
                ? `使用 ${captionPickModel.displayName} 并开启`
                : '下载模型并开启'
        }}
      </FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.caption-model-progress {
  margin: 12px 0 4px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(127, 127, 127, 0.08);
}
.caption-model-progress .update-progress-track {
  height: 6px;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.2);
  overflow: hidden;
}
.caption-model-progress .update-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--accent-grad, linear-gradient(90deg, #0a84ff, #5ac8fa));
  transition: width 0.2s ease;
}
.caption-model-progress .update-progress-text {
  margin-top: 8px;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary, #666);
  word-break: break-word;
}
.caption-model-error-banner {
  margin: 10px 0 0;
}
.caption-model-choice {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}
.caption-model-choice-label {
  font-size: var(--text-xs);
  font-weight: 650;
  color: var(--color-text-secondary);
}
.caption-model-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.caption-model-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--glass-bg-input);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}
.caption-model-option:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
}
.caption-model-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 0 0 1px var(--color-accent-soft);
}
.caption-model-option:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}
.caption-model-radio {
  flex: none;
  width: 14px;
  height: 14px;
  margin-top: 2px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 50%;
}
.caption-model-option.active .caption-model-radio {
  border-color: var(--color-accent);
}
.caption-model-option.active .caption-model-radio::after {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-accent);
}
.caption-model-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.caption-model-option-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.caption-model-option-title strong {
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
  line-height: var(--leading-snug);
}
.caption-model-option-desc {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-tertiary);
}
.caption-model-choice-hint {
  font-size: var(--text-xs);
  line-height: 1.55;
  color: var(--color-text-tertiary);
  word-break: break-word;
}
.caption-model-manual-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 10px;
  padding: 4px 2px;
  border: 0;
  background: transparent;
  color: var(--color-accent);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  transition: opacity 180ms ease;
}
.caption-model-manual-toggle:hover {
  opacity: 0.78;
}
.caption-model-manual {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 12px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--glass-bg-input);
  max-height: 320px;
  overflow-y: auto;
  animation: caption-manual-in 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes caption-manual-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
.caption-model-manual :deep(.fp-alert) {
  margin: 0;
}
.caption-model-path {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px dashed var(--color-border-strong);
  background: var(--surface-3);
}
.caption-model-path-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.caption-model-path-copy span {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.caption-model-path-copy code {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
  word-break: break-all;
}
.caption-model-path-actions,
.caption-model-manual-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
