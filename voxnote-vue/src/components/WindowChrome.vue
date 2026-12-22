<script setup>
/* 桌面端窗口外框：自绘标题栏（与整体玻璃 UI 一致的最小化 / 最大化 / 关闭）
 * 以及关闭确认弹窗（最小化到托盘 / 退出程序 / 取消，可记住选择）。
 * 仅桌面端主窗口渲染；悬浮窗（#/float）用独立轻量外框，不显示标题栏。 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { showToast } from 'fluidpill'
import { loadSettings, saveSettings } from '../data/settings'
import logoUrl from '../assets/logo-64.webp'

const route = useRoute()
const desktop =
  typeof window !== 'undefined' &&
  Boolean(window.voxnote && window.voxnote.window && window.voxnote.window.onCloseRequest)
const isFloat = computed(() => route.name === 'float')
const showBar = computed(() => desktop && !isFloat.value)
const inMeeting = computed(() => route.name === 'room')

const maximized = ref(false)
const closeOpen = ref(false)
const closeRemember = ref(false)
let offMaximize = null
let offCloseRequest = null

function syncTitlebarClass() {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('has-titlebar', showBar.value)
}

async function minimize() {
  const result = await window.voxnote.window.minimize().catch((e) => ({ ok: false, error: (e && e.message) || String(e) }))
  if (result && result.ok === false) {
    showToast({ message: result.error || '系统托盘不可用，已最小化到任务栏', tone: 'warning' })
  }
}

function toggleMaximize() {
  window.voxnote.window.toggleMaximize()
}

/* 关闭按钮 / Alt+F4 / 任务栏关闭都会先到主进程，由主进程发 window:close-requested 回到这里 */
function requestClose() {
  window.voxnote.window.close()
}

function onCloseRequested() {
  const action = loadSettings().closeAction
  /* 记住过“最小化到托盘”直接生效；记住过“直接退出”但会议进行中时仍弹确认，避免误关会议 */
  if (action === 'tray' || (action === 'quit' && !inMeeting.value)) {
    window.voxnote.window.resolveClose(action)
    return
  }
  closeRemember.value = false
  closeOpen.value = true
}

async function finishClose(action) {
  closeOpen.value = false
  if (!action) return
  if (closeRemember.value) saveSettings({ closeAction: action })
  const result = await window.voxnote.window.resolveClose(action).catch((e) => ({ ok: false, error: (e && e.message) || String(e) }))
  if (result && result.ok === false) {
    showToast({ message: result.error || '操作失败', tone: 'warning' })
  }
}

onMounted(async () => {
  if (!desktop) return
  syncTitlebarClass()
  offMaximize = window.voxnote.window.onMaximizeChange((value) => {
    maximized.value = Boolean(value)
  })
  offCloseRequest = window.voxnote.window.onCloseRequest(onCloseRequested)
  try {
    maximized.value = await window.voxnote.window.isMaximized()
  } catch (e) {
    /* 查询失败按未最大化处理 */
  }
})

watch(showBar, syncTitlebarClass)

onBeforeUnmount(() => {
  if (offMaximize) offMaximize()
  if (offCloseRequest) offCloseRequest()
  offMaximize = null
  offCloseRequest = null
  if (typeof document !== 'undefined') document.documentElement.classList.remove('has-titlebar')
})
</script>

<template>
  <template v-if="desktop && !isFloat">
    <header v-if="showBar" class="win-titlebar" @dblclick="toggleMaximize">
      <div class="win-title-left">
        <img :src="logoUrl" class="win-logo" alt="" />
        <span class="win-title-text">声笺<span>VOXNOTE</span></span>
      </div>
      <div class="win-controls">
        <button type="button" class="win-ctrl" title="最小化" aria-label="最小化" @click.stop="minimize">
          <Icon name="minus" :size="15" />
        </button>
        <button
          type="button"
          class="win-ctrl"
          :title="maximized ? '向下还原' : '最大化'"
          :aria-label="maximized ? '向下还原' : '最大化'"
          @click.stop="toggleMaximize"
        >
          <Icon :name="maximized ? 'restore' : 'square'" :size="13" />
        </button>
        <button type="button" class="win-ctrl close" title="关闭" aria-label="关闭" @click.stop="requestClose">
          <Icon name="x" :size="16" />
        </button>
      </div>
    </header>

    <FpModal v-model:visible="closeOpen" title="关闭声笺">
      <template #header>
        <h3 class="modal-title">关闭声笺？</h3>
      </template>
      <p class="modal-note">
        {{ inMeeting
          ? '会议正在进行中：最小化到托盘后，会议、录音与字幕会在后台继续运行，不会中断；退出程序会结束本次会议并中断录音与字幕。'
          : '可以最小化到托盘继续在后台运行，也可以直接退出程序。' }}
      </p>
      <label class="win-close-remember">
        <input v-model="closeRemember" type="checkbox" />
        <span>记住我的选择（可在「设置 → 桌面端 → 关闭主窗口时」修改）</span>
      </label>
      <template #footer>
        <FpButton variant="ghost" @click="closeOpen = false">取消</FpButton>
        <FpButton :variant="inMeeting ? 'primary' : 'glass'" @click="finishClose('tray')">
          <Icon name="picture-in-picture" :size="15" />最小化到托盘
        </FpButton>
        <FpButton variant="danger" @click="finishClose('quit')">退出程序</FpButton>
      </template>
    </FpModal>
  </template>
</template>
