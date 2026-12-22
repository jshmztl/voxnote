<script setup>
/* 会中设置抽屉：会议进行中点侧边栏「设置」时在会议页上方打开，
 * 不跳路由、不卸载会议页，改设置不会打断会议；离开房间后自动收起。 */
import { defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import Icon from './Icon.vue'
/* 会中设置抽屉按需加载完整设置页，避免设置页代码进入应用首屏主包 */
const SettingsView = defineAsyncComponent(() => import('../views/SettingsView.vue'))

const props = defineProps({
  visible: { type: Boolean, default: false }
})
const emit = defineEmits(['update:visible'])

const panelRef = ref(null)
let lastFocus = null
let prevHtmlOverflow = ''

function close() {
  emit('update:visible', false)
}

function onKeydownCapture(e) {
  if (!props.visible) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
    return
  }
  /* 抽屉里的输入框 / 开关正常操作；其它按键拦在抽屉内，避免触发底层会议页快捷键 */
  const target = e.target
  const tag = target && target.tagName
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target && target.isContentEditable)
  if (typing) return
  const panel = panelRef.value
  const inside = panel && target && panel.contains(target)
  if (inside && target.closest && target.closest('button, a, input, select, [role="switch"]')) return
  e.stopPropagation()
}

watch(
  () => props.visible,
  (open) => {
    if (typeof document === 'undefined') return
    if (open) {
      lastFocus = document.activeElement
      prevHtmlOverflow = document.documentElement.style.overflow
      document.documentElement.style.overflow = 'hidden'
      document.addEventListener('keydown', onKeydownCapture, true)
      requestAnimationFrame(() => {
        if (panelRef.value) panelRef.value.focus({ preventScroll: true })
      })
    } else {
      document.documentElement.style.overflow = prevHtmlOverflow
      document.removeEventListener('keydown', onKeydownCapture, true)
      if (lastFocus && typeof lastFocus.focus === 'function') {
        try {
          lastFocus.focus({ preventScroll: true })
        } catch (e) {
          /* 焦点恢复失败忽略 */
        }
      }
      lastFocus = null
    }
  }
)

onBeforeUnmount(() => {
  if (typeof document === 'undefined') return
  document.documentElement.style.overflow = prevHtmlOverflow
  document.removeEventListener('keydown', onKeydownCapture, true)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="settings-drawer">
      <div v-if="visible" class="settings-overlay" @click.self="close">
        <aside
          ref="panelRef"
          class="settings-panel"
          role="dialog"
          aria-modal="true"
          aria-label="设置"
          tabindex="-1"
        >
          <header class="settings-head">
            <div class="settings-title">
              <span class="settings-mark"><Icon name="settings" :size="18" /></span>
              <div>
                <h2>设置</h2>
                <p>会议进行中 · 修改立即生效，不会打断会议</p>
              </div>
            </div>
            <button type="button" class="settings-close" title="关闭（Esc）" aria-label="关闭" @click="close">
              <Icon name="x" :size="15" />
            </button>
          </header>
          <div class="settings-scroll">
            <SettingsView embedded />
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.settings-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-drawer);
  display: flex;
  justify-content: flex-end;
  padding: 14px;
  background: var(--scrim-soft);
  -webkit-backdrop-filter: blur(3px) saturate(120%);
  backdrop-filter: blur(3px) saturate(120%);
}

.settings-panel {
  width: min(600px, 100%);
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--r-2xl);
  border: 1px solid var(--tier-overlay-border);
  background-color: var(--tier-overlay-bg);
  background-image: var(--tier-overlay-sheen);
  box-shadow: var(--tier-overlay-shadow);
  -webkit-backdrop-filter: blur(var(--tier-overlay-blur)) saturate(180%);
  backdrop-filter: blur(var(--tier-overlay-blur)) saturate(180%);
  color: var(--color-text-primary);
  outline: none;
}

.settings-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 12px;
}
.settings-title { display: flex; align-items: center; gap: 11px; min-width: 0; }
.settings-mark {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 11px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.settings-title h2 { margin: 0; font-size: var(--text-base); font-weight: 700; letter-spacing: -0.01em; }
.settings-title p { margin: 2px 0 0; font-size: var(--text-xs); color: var(--color-text-tertiary); }
.settings-close {
  flex: none;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  transition: color 0.18s ease, background-color 0.18s ease, border-color 0.18s ease;
}
.settings-close:hover { color: var(--color-text-primary); background: var(--surface-3); border-color: var(--color-border-strong); }

.settings-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 20px 18px;
  /* 抽屉内不显示滚动条，内容仍可滚轮 / 触摸 / 键盘滚动 */
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.settings-scroll::-webkit-scrollbar { width: 0; height: 0; display: none; }

.settings-drawer-enter-active,
.settings-drawer-leave-active { transition: opacity 0.22s ease; }
.settings-drawer-enter-active .settings-panel,
.settings-drawer-leave-active .settings-panel { transition: transform 0.3s var(--ease-snap), opacity 0.22s ease; }
.settings-drawer-enter-from,
.settings-drawer-leave-to { opacity: 0; }
.settings-drawer-enter-from .settings-panel,
.settings-drawer-leave-to .settings-panel { transform: translateX(30px) scale(0.985); opacity: 0; }

@media (max-width: 640px) {
  .settings-overlay { padding: 0; }
  .settings-panel { width: 100%; border-radius: 0; border: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .settings-drawer-enter-active,
  .settings-drawer-leave-active,
  .settings-drawer-enter-active .settings-panel,
  .settings-drawer-leave-active .settings-panel { transition: none; }
}
</style>
