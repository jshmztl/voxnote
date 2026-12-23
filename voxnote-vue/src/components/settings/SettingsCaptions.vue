<script setup>
import { useSettingsContext } from '../../composables/useSettingsContext'

const { settings, denoiseItems, positionItems, sizeTooltip, bubbleGroups, activeBubbleLabel } =
  useSettingsContext()
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <h2>字幕与音频</h2>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        默认降噪档位
        <span class="settings-hint">关闭=无软件降噪；标准=浏览器轻量稳态降噪；增强=本地 DeepFilterNet3 AI 降噪（全带宽保留人声，异常时自动回退标准降噪）</span>
      </div>
      <div class="settings-control">
        <FpSegmented v-model="settings.denoiseMode" :items="denoiseItems" size="sm" />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">字幕字号</div>
      <div class="settings-control">
        <FpSlider
          v-model="settings.captionSize"
          :min="12"
          :max="20"
          :step="1"
          :format-tooltip="sizeTooltip"
          aria-label="字幕字号"
        />
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">字幕位置</div>
      <div class="settings-control">
        <FpSegmented v-model="settings.captionPosition" :items="positionItems" size="sm" />
      </div>
    </div>

    <div class="bubble-section">
      <div class="bubble-head">
        <div class="settings-label">
          字幕气泡
          <span class="settings-hint">会中实时字幕的气泡样式，选中后立即生效，可随时切换</span>
        </div>
        <span class="bubble-current">{{ activeBubbleLabel }}</span>
      </div>
      <div v-for="group in bubbleGroups" :key="group.id" class="bubble-group">
        <div class="bubble-group-head">
          <span class="bubble-group-title">{{ group.label }}</span>
          <span class="bubble-group-hint">{{ group.hint }}</span>
        </div>
        <div class="bubble-grid" role="radiogroup" :aria-label="`字幕气泡样式 · ${group.label}`">
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            class="bubble-option"
            :class="{ active: settings.captionBubble === item.id }"
            role="radio"
            :aria-checked="settings.captionBubble === item.id"
            :aria-label="`${item.label}：${item.desc}`"
            @click="settings.captionBubble = item.id"
          >
            <span class="bubble-preview" :data-bubble-style="item.id" aria-hidden="true">
              <span class="sub-row">
                <span class="sub-body">
                  <span class="sub-meta"><strong>林岸</strong></span>
                  <span class="sub-bubble"><span class="sub-bubble-text">先同步一下这周的进度</span></span>
                </span>
              </span>
              <span class="sub-row self">
                <span class="sub-body">
                  <span class="sub-bubble"><span class="sub-bubble-text">好的，我来整理</span></span>
                </span>
              </span>
            </span>
            <span class="bubble-copy">
              <strong>{{ item.label }}</strong>
              <small>{{ item.desc }}</small>
            </span>
            <span v-if="settings.captionBubble === item.id" class="bubble-check">
              <Icon name="check" :size="12" />
            </span>
          </button>
        </div>
      </div>
    </div>

    <div class="settings-row">
      <div class="settings-label">提示音</div>
      <div class="settings-control">
        <FpSwitch v-model="settings.sounds" size="sm" />
      </div>
    </div>
  </FpCard>
</template>

<style scoped>
/* ---------- 字幕气泡皮肤选择 ----------
 * 预览直接复用会中的 .sub-row / .sub-bubble 结构，套上 [data-bubble-style] 即可
 * 显示真实皮肤效果，不需要为每套皮肤单独写预览样式 */
.bubble-section {
  margin-top: 14px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.bubble-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.bubble-current {
  flex: none;
  padding: 3px 9px;
  border-radius: var(--r-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  transition: color 260ms ease, background-color 260ms ease;
}
.bubble-group { margin-top: 14px; }
.bubble-group:first-of-type { margin-top: 0; }
.bubble-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 9px;
}
.bubble-group-title {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}
.bubble-group-hint {
  font-size: var(--text-2xs);
  color: var(--color-text-tertiary);
}
.bubble-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.bubble-option {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px 10px;
  border-radius: 14px;
  border: 1px solid var(--color-border);
  background: var(--glass-bg-input);
  color: var(--color-text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 220ms var(--motion-spring) var(--ease-snap), border-color 200ms ease,
    background-color 200ms ease, box-shadow 220ms ease;
}
.bubble-option:hover {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
  transform: translateY(-1px);
}
.bubble-option:active {
  transform: scale(0.98);
}
.bubble-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 4px 14px var(--accent-glow, rgba(0, 122, 255, 0.24));
}
.bubble-option:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.bubble-preview {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
  min-height: 82px;
  padding: 9px 12px;
  border-radius: 11px;
  background: var(--surface-3);
  font-size: var(--text-xs);
  overflow: hidden;
}
/* 预览是静态示意：不做入场动画，也不让草稿虚线等会中状态混进来 */
.bubble-preview .sub-row {
  animation: none;
  gap: 6px;
}
.bubble-preview .sub-meta {
  margin-bottom: 3px;
  padding: 0;
}
.bubble-preview .sub-meta strong {
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--color-text-tertiary);
}
.bubble-preview .sub-bubble {
  padding: 6px 9px;
}
.bubble-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.bubble-copy strong {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.3;
}
.bubble-option.active .bubble-copy strong {
  color: var(--color-accent);
}
.bubble-copy small {
  font-size: var(--text-2xs);
  line-height: 1.35;
  color: var(--color-text-tertiary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.bubble-check {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--color-on-accent, #fff);
  background: var(--color-accent);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
  animation: accent-check-pop 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes accent-check-pop {
  from { transform: scale(0.4); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.settings-page.is-embedded .bubble-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

@media (max-width: 720px) {
  .bubble-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bubble-copy small {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bubble-option,
  .bubble-check {
    animation: none;
    transition: none;
  }
}
</style>
