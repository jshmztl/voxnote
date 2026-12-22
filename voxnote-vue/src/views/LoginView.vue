<script setup>
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { login, register } from '../data/auth'
import { API_BASE } from '../data/http'
import logoUrl from '../assets/logo-128.webp'

const router = useRouter()

const mode = ref('login')
const busy = ref(false)
const error = ref('')
const form = reactive({ username: '', password: '', displayName: '' })

const modeItems = [
  { label: '登录', value: 'login' },
  { label: '注册', value: 'register' }
]

const submitText = computed(() => {
  if (busy.value) return mode.value === 'login' ? '登录中…' : '注册中…'
  return mode.value === 'login' ? '登录' : '注册并登录'
})

function switchMode(value) {
  mode.value = value
  error.value = ''
}

async function submit() {
  if (busy.value) return
  const username = form.username.trim()
  if (!username || !form.password) {
    error.value = '请填写用户名和密码'
    return
  }
  if (mode.value === 'register' && form.password.length < 6) {
    error.value = '密码至少 6 位'
    return
  }

  busy.value = true
  error.value = ''
  try {
    if (mode.value === 'login') {
      await login({ username, password: form.password })
      showToast({ message: '登录成功', tone: 'success' })
    } else {
      await register({ username, password: form.password, displayName: form.displayName.trim() })
      showToast({ message: '账号已创建', tone: 'success' })
    }
    /* 从邀请链接进来时，登录后直接入会，不用再让用户手动输邀请码 */
    const pending = sessionStorage.getItem('voxnote-invite-code')
    if (pending) {
      sessionStorage.removeItem('voxnote-invite-code')
      try {
        const data = await API.joinMeeting(pending)
        const id = data && data.meeting ? data.meeting.id : ''
        if (id) {
          router.replace(`/prejoin/${id}`)
          return
        }
      } catch (e) {
        showToast({ message: '邀请码已失效，可在列表重新输入', tone: 'warning' })
      }
    }
    router.replace('/')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="auth-page">
    <div class="auth-panel">
      <div class="auth-brand">
        <div class="brand-mark"><img :src="logoUrl" alt="声笺" /></div>
        <div>
          <strong>声笺</strong>
        </div>
      </div>

      <h1 class="auth-title">{{ mode === 'login' ? '登录你的工作台' : '创建账号' }}</h1>

      <FpSegmented :model-value="mode" :items="modeItems" size="sm" block @update:model-value="switchMode" />

      <div class="auth-form">
        <FpInput v-model="form.username" label="用户名" placeholder="2-24 个字符，不含空格" />
        <FpInput
          v-model="form.password"
          type="password"
          show-password
          :label="mode === 'login' ? '密码' : '设置密码'"
          placeholder="至少 6 位"
        />
        <FpInput
          v-if="mode === 'register'"
          v-model="form.displayName"
          label="显示名（可选）"
          placeholder="会出现在参会者列表里"
        />

        <p v-if="error" class="auth-error">{{ error }}</p>

        <FpButton variant="primary" class="btn-block" :loading="busy" @click="submit">{{ submitText }}</FpButton>
      </div>

      <div class="auth-foot">
        <span>账号服务 {{ API_BASE }}</span>
        <span class="dot" />
        <span>首次使用请先注册</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.auth-page {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 40px 20px;
}

.auth-panel {
  width: min(420px, 100%);
  padding: 30px 30px 22px;
  border-radius: 20px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.18);
  backdrop-filter: blur(18px);
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 26px;
}

.auth-brand .brand-mark {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  overflow: hidden;
  flex: none;
}

.auth-brand .brand-mark img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.auth-brand strong {
  display: block;
  font-size: var(--text-base);
}

.auth-title {
  margin: 0 0 16px;
  font-size: var(--text-2xl);
  letter-spacing: -0.01em;
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 20px;
}

.auth-error {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-danger);
}

.auth-foot {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.auth-foot .dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
}
</style>
