<script setup>
import { computed, ref, watch } from 'vue'

/* 通用用户头像：有自定义头像（data URL）就显示图片，加载失败或未设置时回退为首字母 + 用户名配色 */
const props = defineProps({
  name: { type: String, default: '' },
  src: { type: String, default: '' },
  color: { type: String, default: '' },
  size: { type: String, default: '' }
})

const failed = ref(false)
watch(
  () => props.src,
  () => {
    failed.value = false
  }
)

const initial = computed(() => String(props.name || '').trim().charAt(0).toUpperCase() || '?')
const showImage = computed(() => Boolean(props.src) && !failed.value)
</script>

<template>
  <span class="avatar user-avatar" :class="size" :style="{ '--c': color || undefined }">
    <img
      v-if="showImage"
      class="avatar-img"
      :src="src"
      alt=""
      draggable="false"
      @error="failed = true"
    />
    <template v-else>{{ initial }}</template>
  </span>
</template>
