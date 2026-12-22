<script setup>
/* 语音识别模型下载地址列表：展示给用户复制/在浏览器打开（应用内不再下载模型）。
 * 点击复制写入系统剪贴板，点击打开用系统默认浏览器访问（Electron 下走 shell.openExternal）。 */
import { showToast } from 'fluidpill'
import Icon from './Icon.vue'

defineProps({
  sources: { type: Array, default: () => [] }
})

async function copy(url) {
  try {
    if (window.voxnote && window.voxnote.clipboard && window.voxnote.clipboard.write) {
      await window.voxnote.clipboard.write(url)
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url)
    }
    showToast({ message: '下载地址已复制，粘贴到浏览器即可下载', tone: 'success' })
  } catch (e) {
    showToast({ message: '复制失败，请手动选择地址复制', tone: 'error' })
  }
}

function open(url) {
  if (window.voxnote && window.voxnote.openExternal) {
    window.voxnote.openExternal(url).catch(() => {})
    return
  }
  window.open(url, '_blank', 'noopener')
}
</script>

<template>
  <div class="asr-sources">
    <div v-for="(source, index) in sources" :key="source.id || index" class="asr-source" :class="{ primary: index === 0 }">
      <div class="asr-source-meta">
        <strong>{{ source.label }}</strong>
        <span class="asr-source-url" :title="source.url">{{ source.url }}</span>
      </div>
      <div class="asr-source-actions">
        <button type="button" class="asr-source-btn" title="复制下载地址" aria-label="复制下载地址" @click="copy(source.url)">
          <Icon name="copy" :size="14" />
        </button>
        <button type="button" class="asr-source-btn go" title="在浏览器中打开下载" aria-label="在浏览器中打开下载" @click="open(source.url)">
          <Icon name="external-link" :size="14" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.asr-sources {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}
.asr-source {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px 7px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--r-md, 12px);
  background: var(--surface-3, rgba(127, 127, 127, 0.1));
}
.asr-source.primary {
  border-color: var(--color-accent-soft, rgba(10, 132, 255, 0.3));
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.08));
}
.asr-source-meta {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.asr-source-meta strong {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text-primary);
  line-height: 1.35;
}
.asr-source-url {
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  line-height: var(--leading-snug);
  color: var(--color-text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: text;
}
.asr-source-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}
.asr-source-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--glass-bg-strong, rgba(255, 255, 255, 0.6));
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: color 0.16s ease, border-color 0.16s ease, background-color 0.16s ease;
}
.asr-source-btn:hover {
  color: var(--color-text-primary);
  border-color: var(--color-border-strong, var(--color-border));
}
.asr-source-btn.go {
  color: var(--color-accent);
  border-color: var(--color-accent-soft, rgba(10, 132, 255, 0.3));
}
.asr-source-btn.go:hover {
  color: var(--color-accent);
  background: var(--color-accent-soft, rgba(10, 132, 255, 0.12));
}
</style>
