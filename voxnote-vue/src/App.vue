<script setup>
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppShell from './components/AppShell.vue'
import WindowChrome from './components/WindowChrome.vue'
import UpdateNotifier from './components/UpdateNotifier.vue'
import WhatsNew from './components/WhatsNew.vue'
import { startAsrWorker, stopAsrWorker } from './data/asrWorker'
import { isLoggedIn, refreshUser } from './data/auth'

const route = useRoute()
const bare = computed(() => route.meta.bare === true)
const isFloat = computed(() => route.name === 'float')

/* 悬浮窗是独立透明圆角窗口：给 html 加 is-float 去掉全局背景与标题栏留白 */
function syncFloatClass() {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('is-float', isFloat.value)
}

/* 桌面端登录后自动开始会后识别 worker：空闲时 5 秒问一次任务，浏览器里是空操作。
 * 悬浮窗（#/float）是独立轻量窗口，不能重复启动 worker 去抢会后识别任务 */
function syncWorker() {
  if (isFloat.value) {
    stopAsrWorker()
    return
  }
  startAsrWorker()
}
onMounted(() => {
  syncFloatClass()
  syncWorker()
  /* 登录后静默同步最新资料：换设备改过的头像 / 昵称也能及时生效 */
  if (!isFloat.value && isLoggedIn()) refreshUser().catch(() => {})
})
watch(
  () => route.name,
  () => {
    syncFloatClass()
    syncWorker()
  }
)
</script>

<template>
  <WindowChrome />
  <RouterView v-if="bare" />
  <AppShell v-else />
  <UpdateNotifier />
  <WhatsNew />
  <FpToastHost />
</template>
