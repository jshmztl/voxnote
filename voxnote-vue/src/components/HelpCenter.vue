<script setup>
/* 帮助中心：从左侧导航「帮助」打开的右侧抽屉。
 * 不跳转路由，会中打开也不会打断会议；内容见 data/help.js。 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Icon from './Icon.vue'
import ChangelogDialog from './ChangelogDialog.vue'
import { HELP_CATEGORIES, HELP_FAQS, HELP_SHORTCUT_GROUPS, HELP_STEPS } from '../data/help'
import { LATEST_CHANGELOG_VERSION } from '../data/changelog'

const props = defineProps({
  visible: { type: Boolean, default: false }
})
const emit = defineEmits(['update:visible'])

/* 桌面端专属内容（托盘、悬浮窗、全局快捷键）只在桌面端展示 */
const desktopShell =
  typeof window !== 'undefined' && Boolean(window.voxnote && window.voxnote.shortcuts)

const query = ref('')
const openFaq = ref('')
const version = ref('')
const changelogOpen = ref(false)
const displayVersion = computed(() => version.value || LATEST_CHANGELOG_VERSION)
const panelRef = ref(null)
let lastFocus = null
let prevHtmlOverflow = ''

const keyword = computed(() => query.value.trim().toLowerCase())
const searching = computed(() => keyword.value.length > 0)

function hit(text) {
  return String(text || '').toLowerCase().includes(keyword.value)
}

const categories = computed(() => {
  const q = keyword.value
  const list = desktopShell ? HELP_CATEGORIES : HELP_CATEGORIES.filter((cat) => cat.id !== 'desktop')
  return list
    .map((cat) => ({
      ...cat,
      features: q
        ? cat.features.filter(
            (item) => hit(item.title) || hit(item.desc) || hit(item.where) || hit(cat.label)
          )
        : cat.features
    }))
    .filter((cat) => cat.features.length > 0)
})

const featureCount = computed(() =>
  categories.value.reduce((total, cat) => total + cat.features.length, 0)
)

const shortcutGroups = computed(() => {
  const q = keyword.value
  return HELP_SHORTCUT_GROUPS.filter((group) => !group.desktopOnly || desktopShell)
    .map((group) => ({
      ...group,
      items: q
        ? group.items.filter(
            (item) => hit(item.label) || hit(group.title) || item.keys.some((key) => hit(key))
          )
        : group.items
    }))
    .filter((group) => group.items.length > 0)
})

const faqs = computed(() =>
  HELP_FAQS.filter((item) => !item.desktopOnly || desktopShell).filter(
    (item) => !searching.value || hit(item.q) || hit(item.a)
  )
)

const hasResult = computed(
  () => categories.value.length > 0 || shortcutGroups.value.length > 0 || faqs.value.length > 0
)

function close() {
  emit('update:visible', false)
}

function toggleFaq(id) {
  openFaq.value = openFaq.value === id ? '' : id
}

/* 捕获阶段处理按键：Esc 关闭；面板打开时屏蔽底层页面的快捷键（如校对页的 J/K/Enter） */
function onKeydownCapture(e) {
  if (!props.visible) return
  /* 更新说明弹窗盖在帮助抽屉上时，把按键交给弹窗自己处理 */
  if (changelogOpen.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
    return
  }
  const target = e.target
  const tag = target && target.tagName
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target && target.isContentEditable)
  if (typing) return
  const panel = panelRef.value
  const inside = panel && target && panel.contains(target)
  if (inside && target.closest && target.closest('button, a, summary')) return
  e.stopPropagation()
}

async function loadVersion() {
  if (!window.voxnote || !window.voxnote.getAppInfo) return
  try {
    const info = await window.voxnote.getAppInfo()
    if (info && info.version) version.value = info.version
  } catch (e) {
    /* 拿不到版本号时不显示 */
  }
}

watch(
  () => props.visible,
  async (open) => {
    if (open) {
      lastFocus = typeof document !== 'undefined' ? document.activeElement : null
      query.value = ''
      openFaq.value = ''
      /* 抽屉打开期间锁住底层页面滚动，避免滚轮/键盘带动背后的页面 */
      if (typeof document !== 'undefined') {
        prevHtmlOverflow = document.documentElement.style.overflow
        document.documentElement.style.overflow = 'hidden'
      }
      window.addEventListener('keydown', onKeydownCapture, true)
      loadVersion()
      await nextTick()
      if (panelRef.value) panelRef.value.focus()
    } else {
      window.removeEventListener('keydown', onKeydownCapture, true)
      if (typeof document !== 'undefined') {
        document.documentElement.style.overflow = prevHtmlOverflow
      }
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus()
      lastFocus = null
    }
  }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydownCapture, true)
  if (props.visible && typeof document !== 'undefined') {
    document.documentElement.style.overflow = prevHtmlOverflow
  }
})
</script>

<template>
  <Teleport to="body">
    <Transition name="help-drawer">
      <div v-if="visible" class="help-overlay" @click.self="close">
        <aside
          ref="panelRef"
          class="help-panel"
          role="dialog"
          aria-modal="true"
          aria-label="帮助与特性"
          tabindex="-1"
        >
          <header class="help-head">
            <div class="help-title">
              <span class="help-mark"><Icon name="circle-help" :size="18" /></span>
              <div>
                <h2>帮助与特性</h2>
                <p>快速了解声笺的每一项能力</p>
              </div>
            </div>
            <button type="button" class="help-close" title="关闭（Esc）" aria-label="关闭" @click="close">
              <Icon name="x" :size="15" />
            </button>
          </header>

          <div class="help-search">
            <span class="ico-slot"><Icon name="search" :size="14" /></span>
            <FpInput
              v-model="query"
              size="sm"
              clearable
              placeholder="搜索特性、快捷键或问题…"
              aria-label="搜索帮助内容"
            />
          </div>

          <div class="help-scroll">
            <section v-if="!searching" class="help-section">
              <h3 class="help-sec-title">使用流程</h3>
              <ol class="help-steps">
                <li v-for="item in HELP_STEPS" :key="item.step" class="help-step">
                  <span class="help-step-no mono">{{ item.step }}</span>
                  <strong>{{ item.title }}</strong>
                  <span>{{ item.desc }}</span>
                </li>
              </ol>
            </section>

            <section v-if="categories.length" class="help-section">
              <h3 class="help-sec-title">
                特性导览
                <span v-if="searching" class="help-hit">{{ featureCount }} 项</span>
              </h3>
              <div v-for="cat in categories" :key="cat.id" class="help-cat">
                <div class="help-cat-head">
                  <span class="help-cat-ico"><Icon :name="cat.icon" :size="12" /></span>
                  <span>{{ cat.label }}</span>
                  <i class="help-cat-line" />
                </div>
                <ul class="help-features">
                  <li v-for="feature in cat.features" :key="feature.title" class="help-feature">
                    <span class="help-feature-ico"><Icon :name="feature.icon" :size="16" /></span>
                    <div class="help-feature-main">
                      <div class="help-feature-head">
                        <strong>{{ feature.title }}</strong>
                        <span v-if="feature.where" class="help-where">{{ feature.where }}</span>
                      </div>
                      <p>{{ feature.desc }}</p>
                    </div>
                  </li>
                </ul>
              </div>
            </section>

            <section v-if="shortcutGroups.length" class="help-section">
              <h3 class="help-sec-title">快捷键</h3>
              <div
                v-for="group in shortcutGroups"
                :key="group.id"
                class="help-shortcut-group"
                :class="{ 'is-single': group.single }"
              >
                <div class="help-shortcut-head">
                  <strong>{{ group.title }}</strong>
                  <span>{{ group.note }}</span>
                </div>
                <div class="help-shortcut-list">
                  <div
                    v-for="item in group.items"
                    :key="`${group.id}-${item.label}-${item.keys.join('+')}`"
                    class="help-shortcut-row"
                  >
                    <span class="help-keys">
                      <kbd v-for="key in item.keys" :key="key">{{ key }}</kbd>
                      <template v-if="item.alt">
                        <em>或</em>
                        <kbd>{{ item.alt }}</kbd>
                      </template>
                    </span>
                    <span>{{ item.label }}</span>
                  </div>
                </div>
              </div>
            </section>

            <section v-if="faqs.length" class="help-section">
              <h3 class="help-sec-title">常见问题</h3>
              <div class="help-faq-list">
                <div
                  v-for="item in faqs"
                  :key="item.id"
                  class="help-faq"
                  :class="{ open: openFaq === item.id }"
                >
                  <button
                    type="button"
                    class="help-faq-q"
                    :aria-expanded="openFaq === item.id || searching"
                    @click="toggleFaq(item.id)"
                  >
                    <span>{{ item.q }}</span>
                    <Icon name="chevron-down" :size="14" />
                  </button>
                  <p v-if="openFaq === item.id || searching" class="help-faq-a">{{ item.a }}</p>
                </div>
              </div>
            </section>

            <div v-if="searching && !hasResult" class="help-empty">
              <Icon name="search" :size="22" />
              <strong>没有找到「{{ query.trim() }}」相关的内容</strong>
              <span>换个关键词试试，或清空搜索查看全部特性。</span>
              <FpButton size="sm" variant="glass" @click="query = ''">清空搜索</FpButton>
            </div>
          </div>

          <footer class="help-foot">
            <span>声笺 VoxNote</span>
            <div class="help-foot-right">
              <button type="button" class="help-changelog" @click="changelogOpen = true">
                更新说明
              </button>
              <span class="mono">v{{ displayVersion }}</span>
            </div>
          </footer>
        </aside>
      </div>
    </Transition>
  </Teleport>
  <ChangelogDialog v-model:visible="changelogOpen" :current-version="displayVersion" />
</template>

<style scoped>
.help-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-help);
  display: flex;
  justify-content: flex-end;
  padding: 14px;
  background: var(--scrim);
  -webkit-backdrop-filter: blur(4px) saturate(120%);
  backdrop-filter: blur(4px) saturate(120%);
}

/* 帮助内容是长时间阅读的文本：用不透明实底，避免壁纸 / 背景透上来影响可读性 */
.help-panel {
  width: min(600px, 100%);
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--r-2xl);
  border: 1px solid var(--panel-solid-border, var(--color-border));
  background-color: var(--panel-solid, var(--color-bg-elevated));
  background-image: none;
  box-shadow: var(--panel-solid-shadow, var(--glass-shadow));
  color: var(--color-text-primary);
}

.help-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 12px;
}
.help-title { display: flex; align-items: center; gap: 11px; min-width: 0; }
.help-mark {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 11px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.help-title h2 { margin: 0; font-size: var(--text-base); font-weight: 700; letter-spacing: -0.01em; }
.help-title p { margin: 2px 0 0; font-size: var(--text-xs); color: var(--color-text-tertiary); }
.help-close {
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
.help-close:hover { color: var(--color-text-primary); background: var(--surface-3); border-color: var(--color-border-strong); }

.help-search { position: relative; flex: none; margin: 0 20px 12px; }
.help-search .ico-slot {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  color: var(--color-text-tertiary);
  pointer-events: none;
}
.help-search :deep(.fp-input__field) {
  height: 36px;
  padding-left: 32px;
  border-radius: var(--r-pill);
  font-size: var(--text-sm);
}

.help-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 20px 18px;
  /* 抽屉内不显示滚动条（macOS 风格），内容仍可滚轮 / 触摸板 / 键盘滚动 */
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.help-scroll::-webkit-scrollbar { width: 0; height: 0; display: none; }

.help-section { margin-bottom: 4px; }
.help-sec-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 14px 0 9px;
  font-size: var(--text-xs);
  font-weight: 650;
  letter-spacing: 0.02em;
  color: var(--color-text-secondary);
}
.help-sec-title::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--color-border);
}
.help-hit {
  order: 3;
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--color-accent);
  padding: 1px 7px;
  border-radius: var(--r-pill);
  background: var(--color-accent-soft);
}
.help-hit::after { content: none; }

/* 使用流程 */
.help-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.help-step {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 11px;
  border-radius: var(--r-lg);
  background: var(--surface-3);
  border: 1px solid var(--color-border);
}
.help-step-no { font-size: var(--text-2xs); font-weight: 600; color: var(--color-accent); letter-spacing: 0.06em; }
.help-step strong { font-size: var(--text-sm); font-weight: 650; }
.help-step span:last-child { font-size: var(--text-xs); line-height: 1.55; color: var(--color-text-tertiary); }

/* 特性导览 */
.help-cat + .help-cat { margin-top: 10px; }
.help-cat-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 4px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-tertiary);
}
.help-cat-ico {
  width: 20px;
  height: 20px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 7px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.help-cat-line { flex: 1; height: 1px; background: var(--color-border); }
.help-features { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.help-feature {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 9px 10px;
  border-radius: var(--r-lg);
  transition: background-color 0.18s ease;
}
.help-feature:hover { background: var(--surface-3); }
.help-feature-ico {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  margin-top: 1px;
  border-radius: 10px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.help-feature-main { min-width: 0; flex: 1; }
.help-feature-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.help-feature-head strong { font-size: var(--text-sm); font-weight: 650; }
.help-where {
  font-size: var(--text-2xs);
  line-height: var(--leading-relaxed);
  color: var(--color-text-tertiary);
  padding: 1px 7px;
  border-radius: var(--r-pill);
  background: var(--surface-3);
  border: 1px solid var(--color-border);
  white-space: nowrap;
}
.help-feature p { margin: 3px 0 0; font-size: var(--text-sm); line-height: var(--leading-relaxed); color: var(--color-text-secondary); }

/* 快捷键 */
.help-shortcut-group + .help-shortcut-group { margin-top: 12px; }
.help-shortcut-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; flex-wrap: wrap; }
.help-shortcut-head strong { font-size: var(--text-sm); font-weight: 650; }
.help-shortcut-head span { font-size: var(--text-xs); color: var(--color-text-tertiary); }
.help-shortcut-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px 16px;
  padding: 10px 12px;
  border-radius: var(--r-lg);
  background: var(--surface-3);
  border: 1px solid var(--color-border);
}
.help-shortcut-group.is-single .help-shortcut-list { grid-template-columns: minmax(0, 1fr); }
.help-shortcut-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 26px;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}
.help-keys { display: inline-flex; align-items: center; gap: 3px; flex: none; }
.help-keys kbd { min-width: 22px; text-align: center; }
.help-keys em { font-style: normal; font-size: var(--text-2xs); color: var(--color-text-tertiary); margin: 0 2px; }

/* 常见问题 */
.help-faq-list { display: flex; flex-direction: column; gap: 6px; }
.help-faq { border-radius: 13px; background: var(--surface-3); border: 1px solid var(--color-border); overflow: hidden; }
.help-faq-q {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 550;
  text-align: left;
  cursor: pointer;
  transition: color 0.18s ease;
}
.help-faq-q:hover { color: var(--color-accent); }
.help-faq-q .ico { flex: none; color: var(--color-text-tertiary); transition: transform 0.2s ease; }
.help-faq.open .help-faq-q .ico { transform: rotate(180deg); }
.help-faq-a { margin: 0; padding: 0 12px 11px; font-size: var(--text-sm); line-height: var(--leading-loose); color: var(--color-text-secondary); }

.help-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 44px 16px 36px;
  text-align: center;
  color: var(--color-text-tertiary);
}
.help-empty strong { font-size: var(--text-md); font-weight: 600; color: var(--color-text-secondary); }
.help-empty span { font-size: var(--text-sm); }
.help-empty .fp-btn { margin-top: 4px; }

.help-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 20px;
  border-top: 1px solid var(--color-border);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.help-foot-right {
  display: flex;
  align-items: center;
  gap: 10px;
}
.help-changelog {
  padding: 0;
  border: 0;
  background: transparent;
  font-size: var(--text-xs);
  color: var(--color-accent);
  cursor: pointer;
  transition: opacity 0.18s ease;
}
.help-changelog:hover { opacity: 0.75; text-decoration: underline; }

/* 抽屉动画 */
.help-drawer-enter-active,
.help-drawer-leave-active { transition: opacity 0.22s ease; }
.help-drawer-enter-active .help-panel,
.help-drawer-leave-active .help-panel { transition: transform 0.3s var(--ease-snap), opacity 0.22s ease; }
.help-drawer-enter-from,
.help-drawer-leave-to { opacity: 0; }
.help-drawer-enter-from .help-panel,
.help-drawer-leave-to .help-panel { transform: translateX(30px) scale(0.985); opacity: 0; }

@media (max-width: 640px) {
  .help-overlay { padding: 0; }
  .help-panel { width: 100%; border-radius: 0; border: 0; }
  .help-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .help-shortcut-list { grid-template-columns: minmax(0, 1fr); }
}

@media (prefers-reduced-motion: reduce) {
  .help-drawer-enter-active,
  .help-drawer-leave-active,
  .help-drawer-enter-active .help-panel,
  .help-drawer-leave-active .help-panel { transition: none; }
}
</style>
