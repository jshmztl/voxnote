<script setup>
import { themeModel, themeItems } from '../../composables/useAppTheme'
import { accentItems, accentModel, activeAccent } from '../../composables/useAppAccent'

function selectAccent(item) {
  accentModel.value = item.id
}
</script>

<template>
  <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
    <div class="card-head">
      <div class="card-head-title">
        <span class="section-icon"><Icon name="palette" :size="17" /></span>
        <div>
          <h2>外观</h2>
          <p>选择亮暗模式与主题色，实时应用并自动保存</p>
        </div>
      </div>
    </div>
    <div class="settings-row">
      <div class="settings-label">
        主题
        <span class="settings-hint">自动模式会跟随系统外观在浅色与深色之间切换</span>
      </div>
      <div class="settings-control">
        <FpSegmented v-model="themeModel" :items="themeItems" size="sm" />
      </div>
    </div>

    <div class="accent-section">
      <div class="accent-head">
        <div class="settings-label">
          主题色
          <span class="settings-hint">用于强调按钮、选中态、头像与背景氛围，亮暗模式各有适配</span>
        </div>
        <span class="accent-current">
          <span class="accent-current-dot" :style="{ background: activeAccent.mode.grad }" />
          {{ activeAccent.label }}
        </span>
      </div>

      <div class="accent-grid" role="radiogroup" aria-label="主题色">
        <button
          v-for="item in accentItems"
          :key="item.id"
          type="button"
          class="accent-option"
          :class="{ active: accentModel === item.id }"
          role="radio"
          :aria-checked="accentModel === item.id"
          :title="`${item.label} · ${item.desc}`"
          @click="selectAccent(item)"
        >
          <span
            class="accent-swatch"
            :style="{ '--sw-a': item.swatch[0], '--sw-b': item.swatch[1] }"
          >
            <Icon v-if="accentModel === item.id" name="check" :size="14" />
          </span>
          <span class="accent-copy">
            <strong>{{ item.label }}</strong>
            <small>{{ item.desc }}</small>
          </span>
        </button>
      </div>

      <div
        class="accent-preview"
        :style="{ '--pv-grad': activeAccent.mode.grad, '--pv-glow': activeAccent.mode.glow }"
      >
        <div class="accent-preview-bar">
          <span class="accent-preview-logo"><Icon name="audio-lines" :size="15" /></span>
          <div class="accent-preview-copy">
            <strong>声笺 · {{ activeAccent.label }}</strong>
            <span>当前主题色已应用到按钮与高亮元素</span>
          </div>
          <span class="accent-preview-btn">开始会议</span>
        </div>
        <div class="accent-preview-tags">
          <span class="accent-preview-soft">实时字幕</span>
          <span class="accent-preview-soft">录制中</span>
          <span class="accent-preview-dot"><i />会话顺畅</span>
        </div>
      </div>
    </div>
  </FpCard>
</template>

<style scoped>
.card-head-title {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.card-head-title .section-icon {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.card-head-title p {
  margin: 2px 0 0;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.accent-section {
  margin-top: 14px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.accent-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.accent-current {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
  border-radius: var(--r-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  flex: none;
  transition: color 260ms ease, background-color 260ms ease;
}
.accent-current-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.22);
  transition: background 260ms ease;
}
.accent-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.accent-option {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 10px;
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
.accent-option:hover {
  border-color: var(--color-border-strong);
  background: var(--surface-3);
  transform: translateY(-1px);
}
.accent-option:active {
  transform: scale(0.98);
}
.accent-option.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: 0 4px 14px var(--accent-glow, rgba(0, 122, 255, 0.24));
}
.accent-option:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.accent-swatch {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex: none;
  color: #fff;
  background: linear-gradient(140deg, var(--sw-a), var(--sw-b));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 2px 6px rgba(0, 0, 0, 0.12);
  transition: transform 220ms var(--motion-spring) var(--ease-snap);
}
.accent-option.active .accent-swatch {
  transform: scale(1.06);
}
.accent-swatch .ico {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.28));
  animation: accent-check-pop 240ms var(--motion-spring) var(--ease-snap) both;
}
@keyframes accent-check-pop {
  from { transform: scale(0.4); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
.accent-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.accent-copy strong {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.3;
}
.accent-option.active .accent-copy strong {
  color: var(--color-accent);
}
.accent-copy small {
  font-size: var(--text-2xs);
  line-height: 1.35;
  color: var(--color-text-tertiary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.accent-preview {
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid var(--color-border);
  background:
    linear-gradient(135deg, var(--color-accent-soft), transparent 62%),
    var(--glass-bg-input);
  transition: background 300ms ease, border-color 300ms ease;
}
.accent-preview-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}
.accent-preview-logo {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--color-on-accent, #fff);
  background: var(--pv-grad);
  box-shadow: 0 6px 16px var(--pv-glow);
  transition: background 300ms ease, box-shadow 300ms ease;
}
.accent-preview-copy {
  min-width: 0;
  flex: 1;
}
.accent-preview-copy strong {
  display: block;
  font-size: var(--text-sm);
  font-weight: 650;
}
.accent-preview-copy span {
  display: block;
  margin-top: 1px;
  font-size: var(--text-2xs);
  color: var(--color-text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.accent-preview-btn {
  flex: none;
  padding: 6px 12px;
  border-radius: var(--r-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-on-accent, #fff);
  background: var(--pv-grad);
  box-shadow: 0 4px 12px var(--pv-glow);
  transition: background 300ms ease, box-shadow 300ms ease;
}
.accent-preview-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--color-border);
}
.accent-preview-soft {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: var(--r-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-accent);
  background: var(--color-accent-soft);
}
.accent-preview-dot {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}
.accent-preview-dot i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-accent-soft);
  animation: accent-dot-pulse 2s ease-in-out infinite;
}
@keyframes accent-dot-pulse {
  0%, 100% { box-shadow: 0 0 0 2px var(--color-accent-soft); }
  50% { box-shadow: 0 0 0 5px transparent; }
}

.settings-page.is-embedded .accent-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.settings-page.is-embedded .accent-copy small {
  display: none;
}
.settings-page.is-embedded .accent-preview {
  display: none;
}

@media (max-width: 720px) {
  .accent-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .accent-copy small {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .accent-option,
  .accent-swatch,
  .accent-preview-dot i,
  .accent-swatch .ico {
    animation: none;
    transition: none;
  }
}
</style>
