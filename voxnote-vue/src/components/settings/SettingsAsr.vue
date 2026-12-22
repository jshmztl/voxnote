<script setup>
import AsrModelSources from '../AsrModelSources.vue'
import { useSettingsContext } from '../../composables/useSettingsContext'

const {
  asrAutoMode,
  captionModelName,
  effectivePostLabel,
  asrModels,
  asrStatus,
  isModelBusy,
  isDownloadingModel,
  modelPercent,
  formatBytes,
  modelProgressText,
  isManualOpen,
  openModelFolder,
  copyModelDir,
  manualScanningId,
  scanManualAsrModel,
  importAsrModel,
  asrModelBusy,
  setCaptionModel,
  setPostModel,
  removeAsrModel,
  downloadAsrModel,
  cancelAsrDownload,
  toggleManualDownload,
  asrModelError,
  clearAsrModelError,
  postPreferenceLabel,
  hasInstalledAsrModel,
  asrStrategy,
  asrStrategyItems,
  changeAsrStrategy
} = useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>语音识别模型</h2>
    </div>
    <p class="obs-tip">
      模型文件不随安装包分发，点击「下载模型」即可由应用自动下载、校验并安装到本地模型目录：
      <strong>Qwen3-ASR-0.6B</strong> 速度快、占用低，适合实时字幕；<strong>Qwen3-ASR-1.7B</strong> 识别更准确，适合会后识别。
      两个模型可同时保留，按需分工。网络不佳时可切换「手动下载」，把文件放进应用本地模型目录后扫描导入。
    </p>
    <div class="settings-row">
      <div class="settings-label">
        模型分工
        <span class="settings-hint">
          {{
            asrAutoMode
              ? '自动策略下由系统按电脑硬件安排，切换「手动选择」后可在下方指定模型分工'
              : '手动选择：可在下方为每个模型指定实时字幕或会后识别'
          }}
        </span>
      </div>
      <div class="settings-control asr-assignment" :class="{ 'is-auto': asrAutoMode }">
        <FpTag type="success" size="sm">实时字幕 · {{ captionModelName }}</FpTag>
        <FpTag type="success" size="sm">会后识别 · {{ effectivePostLabel }}</FpTag>
      </div>
    </div>
    <div class="asr-model-list">
      <div
        v-for="model in asrModels"
        :key="model.id"
        class="asr-model-card"
        :class="{
          active:
            model.id === asrStatus.effectiveCaptionId || model.id === asrStatus.effectivePostId
        }"
      >
        <div class="asr-model-head">
          <div class="asr-model-title">
            <strong>{{ model.displayName }}</strong>
            <FpTag size="sm">{{ model.badge }}</FpTag>
            <FpTag
              size="sm"
              :type="model.installed ? 'success' : isModelBusy(model) ? 'warning' : undefined"
            >
              {{
                model.installed
                  ? '已安装'
                  : isDownloadingModel(model)
                    ? `下载中 ${modelPercent(model).toFixed(0)}%`
                    : isModelBusy(model)
                      ? `安装中 ${modelPercent(model).toFixed(0)}%`
                      : '未安装'
              }}
            </FpTag>
          </div>
          <span class="asr-model-size">约 {{ formatBytes(model.sizeBytes) }} · {{ model.fileName }}</span>
        </div>
        <p class="asr-model-desc">{{ model.description }}</p>
        <div class="asr-model-roles">
          <span v-if="model.id === asrStatus.effectiveCaptionId" class="asr-role-tag">
            {{ model.installed ? '实时字幕使用中' : '实时字幕待安装' }}
          </span>
          <span v-if="model.id === asrStatus.postModelId" class="asr-role-tag">会后识别指定使用</span>
          <span
            v-if="asrStatus.postModelId === 'auto' && model.id === asrStatus.effectivePostId"
            class="asr-role-tag"
          >
            会后识别自动选用
          </span>
        </div>
        <div v-if="isModelBusy(model)" class="update-progress">
          <div class="update-progress-track">
            <div class="update-progress-bar" :style="{ width: `${modelPercent(model)}%` }" />
          </div>
          <div class="update-progress-text">{{ modelProgressText(model) }}</div>
        </div>

        <div v-if="!model.installed && isManualOpen(model)" class="asr-manual">
          <FpAlert type="info" title="手动下载兜底">
            网络不稳定时，可先用下方地址在浏览器下载模型，再把下载好的 .gguf 或整包 .zip 放到应用的本地模型目录，点击「扫描并导入」。
            该目录位于应用数据目录下，清理浏览器下载目录不会影响已放入的模型。
          </FpAlert>
          <div class="asr-manual-path">
            <div class="asr-manual-path-copy">
              <span>应用本地模型目录</span>
              <code>{{ model.manualDir || asrStatus.manualDir || '正在读取路径…' }}</code>
            </div>
            <div class="asr-manual-path-actions">
              <FpButton size="sm" variant="glass" @click="openModelFolder">
                <Icon name="folder" :size="14" />打开目录
              </FpButton>
              <FpButton size="sm" variant="glass" @click="copyModelDir(model)">
                <Icon name="copy" :size="14" />复制路径
              </FpButton>
            </div>
          </div>
          <AsrModelSources :sources="model.sources || []" />
          <div class="asr-manual-foot">
            <span class="asr-manual-tip">把文件放进上面的目录后扫描导入，或从其他位置选择文件</span>
            <div class="asr-manual-foot-actions">
              <FpButton
                size="sm"
                variant="primary"
                :loading="manualScanningId === model.id"
                :disabled="isModelBusy(model) || Boolean(manualScanningId)"
                @click="scanManualAsrModel(model)"
              >
                <Icon v-if="manualScanningId !== model.id" name="search" :size="14" />扫描并导入
              </FpButton>
              <FpButton
                size="sm"
                variant="ghost"
                :disabled="isModelBusy(model) || Boolean(manualScanningId)"
                @click="importAsrModel(model)"
              >
                <Icon name="upload" :size="14" />选择其他位置文件
              </FpButton>
            </div>
          </div>
        </div>

        <div class="asr-model-actions">
          <template v-if="model.installed">
            <FpButton
              size="sm"
              variant="glass"
              :disabled="asrAutoMode || model.id === asrStatus.captionModelId || asrModelBusy === 'select'"
              :title="asrAutoMode ? '自动策略下模型分工已锁定，请先切换为「手动选择」' : ''"
              @click="setCaptionModel(model)"
            >
              {{ model.id === asrStatus.captionModelId ? '当前实时字幕模型' : '用于实时字幕' }}
            </FpButton>
            <FpButton
              size="sm"
              variant="glass"
              :disabled="asrAutoMode || model.id === asrStatus.postModelId || asrModelBusy === 'select'"
              :title="asrAutoMode ? '自动策略下模型分工已锁定，请先切换为「手动选择」' : ''"
              @click="setPostModel(model)"
            >
              {{ model.id === asrStatus.postModelId ? '当前会后识别模型' : '用于会后识别' }}
            </FpButton>
            <FpButton
              size="sm"
              variant="ghost"
              :loading="asrModelBusy === model.id"
              @click="removeAsrModel(model)"
            >
              删除模型
            </FpButton>
          </template>
          <template v-else>
            <FpButton
              size="sm"
              variant="primary"
              :loading="asrModelBusy === model.id || isDownloadingModel(model) || isModelBusy(model)"
              :disabled="asrModelBusy === 'select' || (Boolean(asrModelBusy) && asrModelBusy !== model.id) || Boolean(manualScanningId)"
              @click="downloadAsrModel(model)"
            >
              <Icon
                v-if="!isDownloadingModel(model) && !isModelBusy(model) && asrModelBusy !== model.id"
                name="download"
                :size="14"
              />{{ isDownloadingModel(model) ? `下载中 ${modelPercent(model).toFixed(0)}%` : isModelBusy(model) || asrModelBusy === model.id ? '正在校验并安装…' : '下载模型' }}
            </FpButton>
            <FpButton
              v-if="isDownloadingModel(model)"
              size="sm"
              variant="ghost"
              @click="cancelAsrDownload(model)"
            >
              <Icon name="x" :size="14" />取消下载
            </FpButton>
            <FpButton
              v-else-if="!isModelBusy(model) && asrModelBusy !== model.id"
              size="sm"
              variant="glass"
              :disabled="Boolean(manualScanningId)"
              @click="toggleManualDownload(model)"
            >
              <Icon name="folder" :size="14" />{{ isManualOpen(model) ? '收起手动下载' : '手动下载' }}
            </FpButton>
          </template>
        </div>
      </div>
    </div>
    <FpAlert
      v-if="asrModelError"
      :key="asrModelError"
      class="settings-banner"
      type="error"
      title="模型操作失败"
      closable
      @close="clearAsrModelError"
    >
      {{ asrModelError }}
    </FpAlert>
    <div class="settings-row">
      <div class="settings-label">
        会后识别模型策略
        <span class="settings-hint">
          {{ postPreferenceLabel }}
          <template v-if="!hasInstalledAsrModel">；请先下载至少一个模型后再切换「手动选择」</template>
        </span>
      </div>
      <div class="settings-control">
        <FpSegmented
          :model-value="asrStrategy"
          :items="asrStrategyItems"
          size="sm"
          :disabled="asrModelBusy === 'select'"
          @update:model-value="changeAsrStrategy"
        />
      </div>
    </div>
    <p class="obs-tip">
      实时字幕与会后识别都在主持人电脑本机运行。实时字幕需要低延迟，建议使用 0.6B；会后识别不要求实时，
      自动策略会按电脑硬件调整：检测到可用 GPU 且内存不低于 8 GB 时优先已安装的 1.7B，否则优先 0.6B。
      自动策略下上方模型分工由系统安排、不可点击；切换为「手动选择」后才可以指定模型分工。切换实时字幕模型会中断正在运行的实时字幕，需要重新开启。
    </p>
  </FpCard>
</template>

<style scoped>
.settings-banner {
  margin-top: 10px;
}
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
.update-progress-text {
  margin-top: 8px;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--fp-text-2, #666);
  word-break: break-word;
}
.asr-assignment {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}
.asr-assignment.is-auto {
  opacity: 0.5;
  filter: grayscale(0.45);
  pointer-events: none;
}
.asr-model-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}
.asr-model-card {
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--surface-3, rgba(127, 127, 127, 0.06));
}
.asr-model-card.active {
  border-color: var(--color-accent-soft, rgba(10, 132, 255, 0.35));
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.06));
}
.asr-model-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.asr-model-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.asr-model-title strong {
  font-size: var(--text-md);
  font-weight: 600;
}
.asr-model-size {
  font-family: var(--font-mono, monospace);
  font-size: var(--text-2xs);
  color: var(--color-text-tertiary, #888);
  line-height: var(--leading-normal);
  word-break: break-all;
}
.asr-model-desc {
  margin: 6px 0 0;
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--color-text-secondary, #666);
}
.asr-model-roles {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.asr-role-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
  color: var(--color-accent, #0a84ff);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}
.asr-manual {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--glass-bg-input);
  animation: asr-manual-in 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes asr-manual-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
.asr-manual :deep(.fp-alert) {
  margin: 0;
}
.asr-manual-path {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px dashed var(--color-border-strong);
  background: var(--surface-3, rgba(127, 127, 127, 0.06));
}
.asr-manual-path-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.asr-manual-path-copy span {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary, #888);
}
.asr-manual-path-copy code {
  font-family: var(--font-mono, monospace);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary, #666);
  word-break: break-all;
}
.asr-manual-path-actions,
.asr-manual-foot-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.asr-manual-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
.asr-manual-tip {
  flex: 1;
  min-width: 180px;
  font-size: var(--text-xs);
  line-height: 1.55;
  color: var(--color-text-tertiary, #888);
}
.asr-model-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
</style>
