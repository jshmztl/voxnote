<script setup>
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { authToken } from '../data/http'
import { activeMeeting } from '../data/session'

/* 邀请链接落地页：/j/:code
 * 未登录先把邀请码存起来，登录后由登录页直接入会；已登录则立刻入会并跳到会前预览 */
const route = useRoute()
const router = useRouter()
const state = ref('正在打开邀请…')

onMounted(async () => {
  const code = String(route.params.code || '').trim()
  if (!code) {
    router.replace('/')
    return
  }
  if (!authToken()) {
    sessionStorage.setItem('voxnote-invite-code', code)
    router.replace('/login')
    return
  }
  try {
    const data = await API.joinMeeting(code)
    const meeting = data && data.meeting
    if (!meeting || !meeting.id) {
      throw new Error('邀请码无效')
    }
    activeMeeting.set(meeting.id)
    router.replace(`/prejoin/${meeting.id}`)
  } catch (e) {
    state.value = e.message || '邀请码无效'
    showToast({ message: state.value, tone: 'error' })
    setTimeout(() => router.replace('/'), 1200)
  }
})
</script>

<template>
  <div class="state-panel">
    <span class="spinner" />
    <span>{{ state }}</span>
  </div>
</template>
