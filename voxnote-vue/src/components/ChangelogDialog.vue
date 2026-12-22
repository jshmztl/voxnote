<script setup>
/* 版本更新说明弹窗：展示最近 5 个版本，当前版本高亮。
 * 供「更新后首次启动自动弹出」「设置 → 关于」「帮助中心底部」复用。 */
import { computed } from 'vue'
import { CHANGELOG, findChangelog } from '../data/changelog'

const props = defineProps({
  visible: { type: Boolean, default: false },
  currentVersion: { type: String, default: '' }
})
const emit = defineEmits(['update:visible'])

const entries = computed(() => CHANGELOG.slice(0, 5))
const currentVersionText = computed(() => {
  const entry = findChangelog(props.currentVersion)
  if (entry) return entry.version
  return String(props.currentVersion || '').replace(/^v/i, '')
})

function close() {
  emit('update:visible', false)
}
</script>

<template>
  <FpModal :visible="visible" title="版本更新说明" @update:visible="emit('update:visible', $event)">
    <template #header>
      <h3 class="modal-title">版本更新说明</h3>
    </template>

    <div class="changelog-scroll">
      <p class="changelog-note">这里保留最近 5 个版本的更新内容，方便更新后快速了解变化。</p>
      <section
        v-for="(entry, index) in entries"
        :key="entry.version"
        class="changelog-entry"
        :class="{ current: entry.version === currentVersionText, latest: index === 0 }"
      >
        <header class="changelog-head">
          <div class="changelog-version">
            <strong class="mono">v{{ entry.version }}</strong>
            <span v-if="entry.version === currentVersionText" class="changelog-badge current">当前版本</span>
            <span v-else-if="index === 0" class="changelog-badge latest">最新</span>
          </div>
          <span class="changelog-date">{{ entry.date }}</span>
        </header>
        <p class="changelog-title">{{ entry.title }}</p>
        <div v-for="group in entry.groups" :key="group.label" class="changelog-group">
          <span class="changelog-label" :class="group.tone || 'improve'">{{ group.label }}</span>
          <ul class="changelog-items">
            <li v-for="item in group.items" :key="item">{{ item }}</li>
          </ul>
        </div>
      </section>
    </div>

    <template #footer>
      <FpButton variant="primary" @click="close">知道了</FpButton>
    </template>
  </FpModal>
</template>

<style scoped>
.changelog-scroll {
  max-height: min(56vh, 480px);
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 4px;
  margin: 2px 0;
}
.changelog-note {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--color-text-tertiary);
}
.changelog-entry {
  padding: 12px 13px;
  border-radius: var(--r-lg, 14px);
  border: 1px solid var(--color-border);
  background: var(--surface-3);
}
.changelog-entry.current {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.changelog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.changelog-version {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.changelog-version strong {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--color-text-primary);
}
.changelog-badge {
  font-size: var(--text-2xs);
  font-weight: 650;
  padding: 1px 7px;
  border-radius: var(--r-pill, 999px);
  line-height: var(--leading-relaxed);
}
.changelog-badge.current {
  color: #fff;
  background: var(--color-accent);
}
.changelog-badge.latest {
  color: var(--color-accent);
  background: var(--color-accent-soft);
  border: 1px solid var(--color-accent);
}
.changelog-date {
  flex: none;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.changelog-title {
  margin: 5px 0 8px;
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: var(--leading-normal);
  color: var(--color-text-primary);
}
.changelog-group {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 6px;
}
.changelog-label {
  flex: none;
  margin-top: 1px;
  padding: 0 6px;
  border-radius: 6px;
  font-size: var(--text-2xs);
  font-weight: 650;
  line-height: var(--leading-loose);
}
.changelog-label.new {
  color: #1b8a4b;
  background: rgba(52, 199, 89, 0.14);
}
.changelog-label.improve {
  color: var(--color-accent, #0a74d8);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.13));
}
.changelog-label.fix {
  color: #b86a00;
  background: rgba(255, 149, 0, 0.15);
}
.changelog-items {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.changelog-items li {
  position: relative;
  padding-left: 11px;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--color-text-secondary);
  word-break: break-word;
}
.changelog-items li::before {
  content: "";
  position: absolute;
  left: 1px;
  top: 0.62em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
  opacity: 0.7;
}
.changelog-scroll::-webkit-scrollbar { width: 4px; }
.changelog-scroll::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--color-border-strong, rgba(127, 127, 127, 0.35));
}
</style>
