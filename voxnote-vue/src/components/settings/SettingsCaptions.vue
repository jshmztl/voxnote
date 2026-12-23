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
        <span class="bubble-current"><Icon name="check" :size="13" />正在使用：{{ activeBubbleLabel }}</span>
      </div>
      <div v-for="group in bubbleGroups" :key="group.id" class="bubble-group">
        <div class="bubble-group-head">
          <span class="bubble-group-title">{{ group.label }}</span>
          <span class="bubble-group-hint">{{ group.hint }}</span>
          <span class="bubble-group-count">{{ group.items.length }} 款</span>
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
              <span class="bubble-preview-top">
                <span class="bubble-preview-live"><i />实时字幕</span>
                <span class="bubble-preview-wave"><i /><i /><i /><i /><i /></span>
                <time class="mono">00:12</time>
              </span>
              <span class="sub-row">
                <span class="bubble-preview-avatar peer">林</span>
                <span class="sub-body">
                  <span class="sub-meta"><strong>林岸</strong><time>09:41</time></span>
                  <span class="sub-bubble"><span class="sub-bubble-text">先同步一下这周的进度</span></span>
                </span>
              </span>
              <span class="sub-row self">
                <span class="sub-body">
                  <span class="sub-meta"><strong>我</strong><time>09:42</time></span>
                  <span class="sub-bubble"><span class="sub-bubble-text">好的，我来整理</span></span>
                </span>
                <span class="bubble-preview-avatar mine">我</span>
              </span>
            </span>
            <span class="bubble-copy">
              <span class="bubble-title-line">
                <strong>{{ item.label }}</strong>
                <span v-if="settings.captionBubble === item.id" class="bubble-check">
                  <Icon name="check" :size="11" />当前
                </span>
              </span>
              <small>{{ item.desc }}</small>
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
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: color-mix(in srgb, var(--color-bg-surface) 68%, transparent);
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
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: var(--r-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  transition: color 260ms ease, background-color 260ms ease;
}
.bubble-group { margin-top: 16px; }
.bubble-head + .bubble-group { margin-top: 0; }
.bubble-group + .bubble-group {
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}
.bubble-group-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 10px;
}
.bubble-group-title {
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-primary);
}
.bubble-group-hint {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.bubble-group-count {
  margin-left: auto;
  color: var(--color-text-tertiary);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.bubble-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.bubble-option {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 10px;
  border-radius: 15px;
  border: 1px solid var(--color-border);
  background: var(--tier-content-bg);
  color: var(--color-text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 220ms var(--motion-spring) var(--ease-snap), border-color 200ms ease,
    background-color 200ms ease, box-shadow 220ms ease;
}
.bubble-option:hover {
  border-color: var(--color-border-strong);
  background: var(--color-bg-elevated);
  transform: translateY(-1px);
}
.bubble-option:active {
  transform: scale(0.98);
}
.bubble-option.active {
  border-color: var(--color-accent);
  background: color-mix(in srgb, var(--color-accent-soft) 42%, var(--tier-content-bg));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-accent) 10%, transparent),
    0 8px 20px color-mix(in srgb, var(--color-accent) 11%, transparent);
}
.bubble-option:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.bubble-preview {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 7px;
  min-height: 132px;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: linear-gradient(145deg, var(--color-bg-surface), var(--color-bg-elevated));
  font-size: var(--text-sm);
  overflow: hidden;
}
.bubble-preview-top {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 18px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--color-border);
}
.bubble-preview-live {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-secondary);
  font-size: var(--text-2xs);
  font-weight: 600;
  white-space: nowrap;
}
.bubble-preview-live i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-danger);
  box-shadow: 0 0 0 3px var(--color-danger-soft);
}
.bubble-preview-wave { display: inline-flex; align-items: center; gap: 2px; height: 13px; margin-left: auto; }
.bubble-preview-wave i { width: 2px; height: 5px; border-radius: 2px; background: var(--color-accent); opacity: 0.72; }
.bubble-preview-wave i:nth-child(2), .bubble-preview-wave i:nth-child(4) { height: 9px; }
.bubble-preview-wave i:nth-child(3) { height: 12px; }
.bubble-preview-top time { color: var(--color-text-tertiary); font-size: var(--text-2xs); }
/* 预览是静态示意：不做入场动画，也不让草稿虚线等会中状态混进来 */
.bubble-preview .sub-row {
  animation: none;
  align-items: flex-end;
  gap: 6px;
  min-width: 0;
}
.bubble-preview .sub-meta {
  align-items: center;
  margin-bottom: 2px;
  padding: 0;
}
.bubble-preview .sub-meta strong {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-tertiary);
}
.bubble-preview .sub-meta time { font-size: var(--text-2xs); }
.bubble-preview .sub-row.self .sub-meta strong { color: var(--color-accent); }
.bubble-preview .sub-bubble {
  padding: 6px 9px;
  font-size: var(--text-xs);
  line-height: 1.35;
}
/* terminal 皮肤左侧有信号条，预览里保留与真实气泡一致的左侧留白 */
.bubble-preview[data-bubble-style='terminal'] .sub-bubble {
  padding-left: 14px;
}
.bubble-preview-avatar {
  display: grid;
  place-items: center;
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  margin-bottom: 2px;
  border-radius: 8px;
  font-size: var(--text-2xs);
  font-weight: 700;
}
.bubble-preview-avatar.peer { color: var(--color-text-secondary); background: var(--surface-3); }
.bubble-preview-avatar.mine { color: var(--color-accent); background: var(--color-accent-soft); }
.bubble-preview .sub-row.self .sub-body { align-items: flex-end; }
.bubble-preview .sub-row.self .sub-meta { justify-content: flex-end; }
.bubble-preview .sub-bubble-text {
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  white-space: normal;
}
.bubble-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.bubble-title-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.bubble-copy strong {
  min-width: 0;
  flex: 1;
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
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
  min-height: 20px;
  padding: 0 6px;
  border-radius: var(--r-pill);
  color: var(--color-on-accent, #fff);
  background: var(--color-accent);
  font-size: var(--text-2xs);
  font-weight: 600;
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
  .bubble-section { padding: 12px; }
  .bubble-preview { min-height: 118px; padding: 8px; }
  .bubble-preview-avatar { display: none; }
  .bubble-preview .sub-row { gap: 0; }
  .bubble-preview .sub-body { max-width: 100%; }
}

@media (prefers-reduced-motion: reduce) {
  .bubble-option,
  .bubble-check {
    animation: none;
    transition: none;
  }
}
</style>
