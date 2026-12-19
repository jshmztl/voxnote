<script setup>
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppShell from './components/AppShell.vue'
import { startAsrWorker, stopAsrWorker } from './data/asrWorker'

const route = useRoute()
const bare = computed(() => route.meta.bare === true)

/* 桌面端登录后自动开始会后识别 worker：空闲时 5 秒问一次任务，浏览器里是空操作。
 * 悬浮窗（#/float）是独立轻量窗口，不能重复启动 worker 去抢会后识别任务 */
function syncWorker() {
  if (route.name === 'float') {
    stopAsrWorker()
    return
  }
  startAsrWorker()
}
onMounted(syncWorker)
watch(() => route.name, syncWorker)
</script>

<template>
  <RouterView v-if="bare" />
  <AppShell v-else />
  <FpToastHost />
</template>
