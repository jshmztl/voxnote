<script setup>
import { computed, onBeforeUnmount, provide, ref, watch } from 'vue'
import PageHeader from '../components/PageHeader.vue'
import ChangelogDialog from '../components/ChangelogDialog.vue'
import SettingsAppearance from '../components/settings/SettingsAppearance.vue'
import SettingsDevices from '../components/settings/SettingsDevices.vue'
import SettingsMeeting from '../components/settings/SettingsMeeting.vue'
import SettingsCaptions from '../components/settings/SettingsCaptions.vue'
import SettingsDesktop from '../components/settings/SettingsDesktop.vue'
import SettingsObs from '../components/settings/SettingsObs.vue'
import SettingsAsr from '../components/settings/SettingsAsr.vue'
import SettingsStorage from '../components/settings/SettingsStorage.vue'
import SettingsAbout from '../components/settings/SettingsAbout.vue'
import { useSettingsCore } from '../composables/useSettingsCore'
import { useSettingsDevices } from '../composables/useSettingsDevices'
import { useSettingsCaptions } from '../composables/useSettingsCaptions'
import { useSettingsDesktop } from '../composables/useSettingsDesktop'
import { useSettingsObs } from '../composables/useSettingsObs'
import { useSettingsStorage } from '../composables/useSettingsStorage'
import { useSettingsAsr } from '../composables/useSettingsAsr'
import { useSettingsUpdate } from '../composables/useSettingsUpdate'
import { SETTINGS_CONTEXT_KEY } from '../composables/useSettingsContext'

/* embedded = 在会中设置抽屉里渲染：不显示整页页头，内容随抽屉宽度单列排布 */
defineProps({
  embedded: { type: Boolean, default: false }
})

/* 编排层：各领域状态与逻辑由 composables 提供，通过 provide 交给分区子组件 */
const core = useSettingsCore()
const { settings, desktopShell, resetSettings: resetSettingsCore, openPolicy } = core
const devices = useSettingsDevices(settings)
const captions = useSettingsCaptions(settings)
const desktop = useSettingsDesktop(settings, desktopShell)
const obs = useSettingsObs(settings)
const storage = useSettingsStorage(settings)
const asr = useSettingsAsr()
const update = useSettingsUpdate()
const { displayVersion } = update

const resetOpen = ref(false)
const changelogOpen = ref(false)

function resetSettings() {
  resetSettingsCore()
  resetOpen.value = false
}

function openChangelog() {
  changelogOpen.value = true
}

provide(SETTINGS_CONTEXT_KEY, {
  settings,
  desktopShell,
  openPolicy,
  openChangelog,
  ...devices,
  ...captions,
  ...desktop,
  ...obs,
  ...storage,
  ...asr,
  ...update
})

/* ---------- 设置页布局：分类导航、搜索过滤与滚动定位 ---------- */
const SECTION_DEFS = [
  {
    id: 'appearance',
    label: '外观',
    desc: '主题与主题色',
    icon: 'palette',
    keywords: ['外观', '主题', '主题色', '亮暗', '浅色', '深色', '自动', '跟随系统', '配色', '强调色', '颜色', '蔚蓝', '暮紫', '松绿', '山茶', '琥珀', '石墨']
  },
  {
    id: 'devices',
    label: '设备与入会',
    desc: '麦克风、入会预览与设备检测',
    icon: 'mic',
    keywords: ['设备', '设备与入会', '入会', '麦克风', '默认麦克风', '入会前预览', '预览', '设备检测', '检测', '打开检测']
  },
  {
    id: 'meeting',
    label: '会议默认',
    desc: '录音、字幕与自动静音',
    icon: 'audio-lines',
    keywords: ['会议', '会议默认', '默认开启录音', '录音', '默认开启实时字幕', '实时字幕', '入会时自动静音', '自动静音', '静音']
  },
  {
    id: 'captions',
    label: '字幕与音频',
    desc: '降噪、字幕样式与提示音',
    icon: 'captions',
    keywords: ['字幕', '字幕与音频', '音频', '降噪', '降噪档位', '默认降噪档位', '字幕字号', '字号', '字幕位置', '位置', '字幕气泡', '气泡', '气泡样式', '皮肤', '提示音', '声音']
  },
  {
    id: 'desktop',
    label: '桌面端',
    desc: '关闭行为与全局快捷键',
    icon: 'app-window',
    keywords: ['桌面端', '桌面', '关闭主窗口', '主窗口', '最小化', '托盘', '悬浮窗', '全局快捷键', '快捷键', '快捷键被占用']
  },
  {
    id: 'obs',
    label: 'OBS 联动',
    desc: '跟随录制与连接测试',
    icon: 'video',
    keywords: ['OBS', '联动', 'OBS 联动', '跟随 OBS 录制', '录制', 'WebSocket', '端口', '密码', '连接测试', '测试 OBS 连接', 'OBS 连接']
  },
  {
    id: 'asr',
    label: '语音识别模型',
    desc: '模型下载、导入与分工',
    icon: 'sparkles',
    keywords: ['语音识别', '语音识别模型', '识别模型', '模型', 'Qwen3', 'Qwen3-ASR', 'ASR', '0.6B', '1.7B', '下载模型', '手动下载', '扫描并导入', '导入', '删除模型', '模型分工', '会后识别', '实时字幕', '模型策略', '会后识别模型策略', '手动选择', 'GPU', '本地模型目录']
  },
  {
    id: 'storage',
    label: '数据与存储',
    desc: '保留策略、缓存与自动更新',
    icon: 'folder',
    keywords: ['数据', '数据与存储', '存储', '录音与原文保留', '保留', '录音', '原文', '导出文件保留', '导出文件', '本地缓存', '缓存', '清理', '清理缓存', '自动检查更新', '自动更新']
  },
  {
    id: 'about',
    label: '关于',
    desc: '版本更新、日志与协议',
    icon: 'circle-help',
    keywords: ['关于', '版本', '版本与更新', '检查更新', '下载', '安装', '更新说明', '更新记录', '查看更新记录', '诊断日志', '日志', '导出日志', '协议与条款', '协议', '条款', '服务协议', '隐私政策']
  }
]

const searchQuery = ref('')
const activeSectionId = ref('appearance')
const contentRef = ref(null)
let navScrollLocked = false
let navScrollTimer = null

const visibleSections = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  const tokens = query ? query.split(/\s+/).filter(Boolean) : []
  return SECTION_DEFS.filter((section) => {
    if (section.id === 'desktop' && !desktopShell) return false
    if (!tokens.length) return true
    const haystack = [section.label, section.desc, ...section.keywords].join(' ').toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
})

function isSectionVisible(id) {
  return visibleSections.value.some((section) => section.id === id)
}

function scrollToSection(id) {
  activeSectionId.value = id
  const container = contentRef.value
  if (!container) return
  const target = container.querySelector(`[data-section="${id}"]`)
  if (!target) return
  const top =
    target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
  /* 点击导航后的平滑滚动期间保持点击项高亮，避免滚动位置变化覆盖选中态 */
  navScrollLocked = true
  if (navScrollTimer) clearTimeout(navScrollTimer)
  navScrollTimer = setTimeout(() => {
    navScrollLocked = false
    navScrollTimer = null
  }, 650)
  container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}

function onContentScroll() {
  if (navScrollLocked) return
  const container = contentRef.value
  if (!container) return
  const sections = visibleSections.value
  if (!sections.length) return
  if (container.scrollTop + container.clientHeight >= container.scrollHeight - 2) {
    activeSectionId.value = sections[sections.length - 1].id
    return
  }
  const containerTop = container.getBoundingClientRect().top
  let current = sections[0].id
  for (const section of sections) {
    const node = container.querySelector(`[data-section="${section.id}"]`)
    if (!node) continue
    if (node.getBoundingClientRect().top - containerTop <= 96) current = section.id
  }
  activeSectionId.value = current
}

onBeforeUnmount(() => {
  if (navScrollTimer) clearTimeout(navScrollTimer)
  navScrollTimer = null
})

watch(visibleSections, (list) => {
  if (!list.some((section) => section.id === activeSectionId.value)) {
    activeSectionId.value = list.length ? list[0].id : ''
  }
  if (contentRef.value) contentRef.value.scrollTop = 0
})
</script>

<template>
  <div class="settings-view" :class="{ 'is-embedded': embedded }">
    <PageHeader
      v-if="!embedded"
      eyebrow="PREFERENCES · 设置"
      title="设置"
    >
      <template #actions>
        <FpButton variant="ghost" @click="resetOpen = true">恢复默认</FpButton>
      </template>
    </PageHeader>

    <div class="settings-page" :class="{ 'is-embedded': embedded }">
      <div v-if="!embedded" class="settings-toolbar" role="search">
        <div class="settings-search">
          <Icon name="search" :size="15" class="settings-search-icon" />
          <FpInput
            v-model="searchQuery"
            size="sm"
            placeholder="搜索设置项，例如：主题色、麦克风、字幕、更新"
            aria-label="搜索设置项"
            clearable
          />
        </div>
        <span v-if="searchQuery.trim()" class="settings-search-meta" role="status">
          {{ visibleSections.length ? `找到 ${visibleSections.length} 个相关分区` : '未找到匹配的设置项' }}
        </span>
      </div>

      <div class="settings-body" :class="{ 'is-embedded': embedded }">
        <nav v-if="!embedded" class="settings-nav" aria-label="设置分类">
          <button
            v-for="section in visibleSections"
            :key="section.id"
            type="button"
            class="settings-nav-item"
            :class="{ active: activeSectionId === section.id }"
            :aria-current="activeSectionId === section.id ? 'true' : undefined"
            @click="scrollToSection(section.id)"
          >
            <span class="settings-nav-icon"><Icon :name="section.icon" :size="16" /></span>
            <span class="settings-nav-copy">
              <strong>{{ section.label }}</strong>
              <small>{{ section.desc }}</small>
            </span>
          </button>
        </nav>

        <div ref="contentRef" class="settings-content" @scroll.passive="onContentScroll">
          <div v-if="!visibleSections.length" class="settings-empty" role="status">
            <span class="settings-empty-icon"><Icon name="search" :size="22" /></span>
            <strong>没有找到匹配的设置项</strong>
            <p>试试其他关键词，例如「主题色」「麦克风」「字幕」「OBS」或「更新」。</p>
            <FpButton size="sm" variant="glass" @click="searchQuery = ''">清除搜索</FpButton>
          </div>

          <div v-show="visibleSections.length" class="settings-sections">
            <section v-show="isSectionVisible('appearance')" class="settings-section" data-section="appearance">
              <SettingsAppearance />
            </section>
            <section v-show="isSectionVisible('devices')" class="settings-section" data-section="devices">
              <SettingsDevices />
            </section>
            <section v-show="isSectionVisible('meeting')" class="settings-section" data-section="meeting">
              <SettingsMeeting />
            </section>
            <section v-show="isSectionVisible('captions')" class="settings-section" data-section="captions">
              <SettingsCaptions />
            </section>
            <section v-show="isSectionVisible('desktop')" class="settings-section" data-section="desktop">
              <SettingsDesktop />
            </section>
            <section v-show="isSectionVisible('obs')" class="settings-section" data-section="obs">
              <SettingsObs />
            </section>
            <section v-show="isSectionVisible('asr')" class="settings-section" data-section="asr">
              <SettingsAsr />
            </section>
            <section v-show="isSectionVisible('storage')" class="settings-section" data-section="storage">
              <SettingsStorage />
            </section>
            <section v-show="isSectionVisible('about')" class="settings-section" data-section="about">
              <SettingsAbout />
            </section>
          </div>
        </div>
      </div>
    </div>
  </div>

  <FpModal v-model:visible="resetOpen" title="恢复默认设置">
    <template #header>
      <h3 class="modal-title">恢复默认设置？</h3>
    </template>
    <template #footer>
      <FpButton variant="ghost" @click="resetOpen = false">取消</FpButton>
      <FpButton variant="danger" @click="resetSettings">确认恢复</FpButton>
    </template>
  </FpModal>
  <ChangelogDialog v-model:visible="changelogOpen" :current-version="displayVersion" />
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
}
.settings-view > :deep(.page-head) {
  flex: none;
}
.settings-page.is-embedded {
  max-width: none;
  gap: 12px;
  padding-bottom: 6px;
}
.settings-page.is-embedded .settings-sections {
  gap: 12px;
}

/* ---------- 顶部搜索 ---------- */
.settings-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  min-width: 0;
}
.settings-search {
  position: relative;
  flex: 1 1 240px;
  max-width: 380px;
  min-width: 0;
}
.settings-search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-text-tertiary);
  pointer-events: none;
  z-index: 1;
}
.settings-search :deep(.fp-input__field) {
  padding-left: 34px;
}
.settings-search-meta {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

/* ---------- 分区容器 ---------- */
.settings-body {
  display: block;
  min-width: 0;
}
.settings-content {
  min-width: 0;
}
/* 非抽屉模式：整页高度贴合视口，内容在容器内滚动，左侧导航保持固定 */
.settings-view:not(.is-embedded) {
  height: calc(100vh - var(--titlebar-h, 0px) - var(--page-pad-y) - var(--page-pad-bottom));
}
.settings-view:not(.is-embedded) .settings-toolbar {
  flex: none;
}
.settings-view:not(.is-embedded) .settings-page {
  flex: 1;
  min-height: 0;
  gap: 16px;
}
.settings-view:not(.is-embedded) .settings-body {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: stretch;
  gap: 22px;
}
.settings-view:not(.is-embedded) .settings-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: 0 -6px;
  padding: 2px 6px 12px;
}
.settings-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.settings-section {
  min-width: 0;
}
/* 保留原卡片入场节奏（外观 / 设备与入会 / 会议默认 / 字幕与音频） */
.settings-section:nth-child(2) :deep(.reveal) { animation-delay: 0.06s; }
.settings-section:nth-child(3) :deep(.reveal) { animation-delay: 0.12s; }
.settings-section:nth-child(4) :deep(.reveal) { animation-delay: 0.18s; }

/* ---------- 分类导航（宽屏显示） ---------- */
.settings-nav {
  display: none;
}
.settings-nav-item {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 10px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease,
    transform 0.2s var(--ease-snap);
}
.settings-nav-item:hover {
  background: var(--surface-3);
  color: var(--color-text-primary);
}
.settings-nav-item:active {
  transform: scale(0.985);
}
.settings-nav-item.active {
  background: var(--color-accent-soft);
  color: var(--color-accent);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28);
}
.settings-nav-item:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.settings-nav-icon {
  flex: none;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: var(--glass-bg-input);
  color: inherit;
  transition: background-color 0.18s ease;
}
.settings-nav-item.active .settings-nav-icon {
  background: var(--color-accent-soft);
}
.settings-nav-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.settings-nav-copy strong {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.settings-nav-copy small {
  font-size: var(--text-2xs);
  line-height: 1.35;
  color: var(--color-text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.settings-nav-item.active .settings-nav-copy small {
  color: var(--color-accent);
  opacity: 0.78;
}

/* ---------- 无搜索结果提示 ---------- */
.settings-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 48px 20px;
  border-radius: var(--radius-card);
  border: 1px dashed var(--color-border-strong);
  background: var(--glass-bg-input);
  text-align: center;
  color: var(--color-text-secondary);
}
.settings-empty-icon {
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border-radius: 14px;
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.settings-empty strong {
  font-size: var(--text-md);
  color: var(--color-text-primary);
}
.settings-empty p {
  margin: 0 0 6px;
  font-size: var(--text-xs);
  line-height: 1.6;
  color: var(--color-text-tertiary);
}

/* 跟随 .main 在不同断点下的上下内边距，保持容器高度贴合视口 */
@media (max-width: 1080px) {
  .settings-view:not(.is-embedded) {
    height: calc(100vh - var(--titlebar-h, 0px) - 26px - 48px);
  }
}
@media (max-width: 900px) {
  .settings-view:not(.is-embedded) {
    height: calc(100vh - var(--titlebar-h, 0px) - 22px - 40px);
  }
}

/* ---------- 宽屏两栏布局：左侧分类导航 + 右侧内容容器内滚动 ---------- */
@media (min-width: 1360px) {
  .settings-view:not(.is-embedded) .settings-page {
    max-width: 1240px;
  }
  .settings-view:not(.is-embedded) .settings-nav {
    display: flex;
    flex: 0 0 204px;
    flex-direction: column;
    gap: 4px;
    align-self: stretch;
    min-width: 0;
    padding: 10px;
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: var(--radius-panel);
    border: 1px solid var(--tier-content-border);
    background-color: var(--tier-content-bg);
    background-image: var(--tier-content-sheen);
    box-shadow: var(--tier-content-shadow);
    -webkit-backdrop-filter: blur(var(--tier-content-blur)) saturate(170%);
    backdrop-filter: blur(var(--tier-content-blur)) saturate(170%);
  }
}
</style>
