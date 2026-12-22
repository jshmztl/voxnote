<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { auth, changePassword, updateProfile } from '../data/auth'

const router = useRouter()

const initial = ref({ username: '', displayName: '', bio: '', avatar: '' })
const form = reactive({ username: '', displayName: '', bio: '', avatar: '' })

const profileError = ref('')
const savingProfile = ref(false)
const avatarBusy = ref(false)
const dragOver = ref(false)
const removeAvatarOpen = ref(false)
const fileInput = ref(null)

function snapshotFromUser() {
  const user = auth.user || {}
  const username = user.username || ''
  return {
    username,
    displayName: user.displayName || username,
    bio: user.bio || '',
    avatar: user.avatar || ''
  }
}

function loadForm() {
  const data = snapshotFromUser()
  Object.assign(form, data)
  initial.value = { ...data }
}

loadForm()

const profileDirty = computed(() => {
  return (
    form.username.trim() !== initial.value.username ||
    form.displayName.trim() !== initial.value.displayName ||
    form.bio.trim() !== initial.value.bio ||
    form.avatar !== initial.value.avatar
  )
})

/* 后台静默刷新用户资料后，如果本地没有未保存修改，就同步进表单 */
watch(
  () => auth.user,
  () => {
    if (!savingProfile.value && !profileDirty.value) loadForm()
  },
  { deep: true }
)

onMounted(() => {
  if (!profileDirty.value) loadForm()
})

const avatarInitial = computed(() => {
  const name = String(form.displayName || form.username || '声').trim()
  return name.charAt(0).toUpperCase() || '声'
})

const bioCount = computed(() => form.bio.length)

const joinedText = computed(() => {
  const raw = auth.user && auth.user.createdAt
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日加入`
})

const accountId = computed(() => (auth.user && auth.user.id) || '')

async function copyAccountId() {
  if (!accountId.value) return
  try {
    await navigator.clipboard.writeText(accountId.value)
    showToast({ message: '账号 ID 已复制', tone: 'success' })
  } catch (e) {
    showToast({ message: '复制失败，请手动选择账号 ID', tone: 'warning' })
  }
}

async function saveProfile({ silent = false } = {}) {
  if (savingProfile.value) return false
  profileError.value = ''
  const username = form.username.trim()
  const displayName = form.displayName.trim()
  const bio = form.bio.trim()

  if (!displayName) {
    profileError.value = '显示名称不能为空'
    return false
  }
  if (displayName.length > 24) {
    profileError.value = '显示名称不能超过 24 个字符'
    return false
  }
  if (username.length < 2 || username.length > 24) {
    profileError.value = '用户名需 2-24 个字符'
    return false
  }
  if (/\s/.test(username)) {
    profileError.value = '用户名不能包含空格'
    return false
  }
  if (bio.length > 120) {
    profileError.value = '个人简介不能超过 120 个字符'
    return false
  }

  const payload = {}
  if (username !== initial.value.username) payload.username = username
  if (displayName !== initial.value.displayName) payload.displayName = displayName
  if (bio !== initial.value.bio) payload.bio = bio
  if (form.avatar !== initial.value.avatar) payload.avatar = form.avatar

  if (!Object.keys(payload).length) {
    loadForm()
    if (!silent) showToast({ message: '个人资料没有变化', tone: 'info' })
    return true
  }

  savingProfile.value = true
  try {
    await updateProfile(payload)
    loadForm()
    if (!silent) showToast({ message: '个人资料已保存', tone: 'success' })
    return true
  } catch (e) {
    profileError.value = (e && e.message) || '保存失败，请稍后重试'
    return false
  } finally {
    savingProfile.value = false
  }
}

function resetForm() {
  if (!profileDirty.value) return
  loadForm()
  profileError.value = ''
  showToast({ message: '已撤销未保存的修改', tone: 'info' })
}

/* 头像：选图后在本地裁成方形并压缩成 192px JPEG，控制上传体积与接口大小 */
function triggerPick() {
  if (avatarBusy.value) return
  if (fileInput.value) fileInput.value.click()
}

function onFileChange(event) {
  const file = event.target && event.target.files && event.target.files[0]
  handleAvatarFile(file)
}

function onDrop(event) {
  dragOver.value = false
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]
  if (file) handleAvatarFile(file)
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法读取这张图片，请换一张试试'))
    image.src = src
  })
}

async function compressAvatar(file) {
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const width = image.naturalWidth || image.width
    const height = image.naturalHeight || image.height
    const side = Math.min(width, height)
    if (!side) throw new Error('图片尺寸无效')
    const out = 192
    const canvas = document.createElement('canvas')
    canvas.width = out
    canvas.height = out
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('当前环境不支持图片处理')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, out, out)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, out, out)
    let quality = 0.86
    let data = canvas.toDataURL('image/jpeg', quality)
    while (data.length > 140 * 1024 && quality > 0.45) {
      quality -= 0.1
      data = canvas.toDataURL('image/jpeg', quality)
    }
    if (data.length > 160 * 1024) throw new Error('图片压缩后仍然过大，请换一张更小的图片')
    return data
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function handleAvatarFile(file) {
  if (!file || avatarBusy.value) return
  profileError.value = ''
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
    profileError.value = '请选择 PNG、JPG 或 WebP 格式的图片'
    return
  }
  if (file.size > 8 * 1024 * 1024) {
    profileError.value = '图片不能超过 8 MB，请先压缩后再上传'
    return
  }
  avatarBusy.value = true
  try {
    const data = await compressAvatar(file)
    form.avatar = data
    showToast({ message: '已选择新头像，保存后生效', tone: 'info' })
  } catch (e) {
    profileError.value = (e && e.message) || '图片处理失败'
  } finally {
    avatarBusy.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

async function confirmRemoveAvatar() {
  removeAvatarOpen.value = false
  const previous = form.avatar
  if (!previous) return
  form.avatar = ''
  const ok = await saveProfile({ silent: true })
  if (ok) showToast({ message: '头像已移除', tone: 'success' })
  else form.avatar = previous
}

/* 密码修改 */
const passwordForm = reactive({ current: '', next: '', confirm: '' })
const passwordError = ref('')
const passwordBusy = ref(false)

const passwordDirty = computed(() => Boolean(passwordForm.current || passwordForm.next || passwordForm.confirm))

const passwordStrength = computed(() => {
  const value = passwordForm.next
  if (!value) return 0
  let score = 1
  if (value.length >= 10) score += 1
  if (/[A-Za-z]/.test(value) && /\d/.test(value)) score += 1
  if (/[^A-Za-z0-9]/.test(value) && value.length >= 8) score += 1
  return Math.min(3, score)
})

const passwordStrengthLabel = computed(() => ['', '偏弱', '一般', '较强'][passwordStrength.value] || '')

function clearPasswordForm() {
  passwordForm.current = ''
  passwordForm.next = ''
  passwordForm.confirm = ''
  passwordError.value = ''
}

async function submitPassword() {
  if (passwordBusy.value) return
  passwordError.value = ''
  if (!passwordForm.current) {
    passwordError.value = '请输入当前密码'
    return
  }
  if (passwordForm.next.length < 6) {
    passwordError.value = '新密码至少需要 6 位'
    return
  }
  if (passwordForm.next.length > 128) {
    passwordError.value = '新密码不能超过 128 位'
    return
  }
  if (passwordForm.next === passwordForm.current) {
    passwordError.value = '新密码不能与当前密码相同'
    return
  }
  if (passwordForm.confirm !== passwordForm.next) {
    passwordError.value = '两次输入的新密码不一致'
    return
  }
  passwordBusy.value = true
  try {
    await changePassword({ currentPassword: passwordForm.current, newPassword: passwordForm.next })
    clearPasswordForm()
    showToast({ message: '密码已更新，其它设备需重新登录', tone: 'success' })
  } catch (e) {
    passwordError.value = (e && e.message) || '密码修改失败，请稍后重试'
  } finally {
    passwordBusy.value = false
  }
}

function goBack() {
  if (window.history.length > 1) router.back()
  else router.push('/')
}
</script>

<template>
  <PageHeader eyebrow="PROFILE · 个人资料" title="个人资料" sub="管理头像、公开资料与登录密码">
    <template #actions>
      <FpButton variant="ghost" size="sm" @click="goBack">
        <Icon name="chevron-left" :size="15" />返回
      </FpButton>
    </template>
  </PageHeader>

  <div class="profile-page">
    <FpCard
      class="glass-card profile-aside reveal"
      :bordered="false"
      shadow="never"
      :class="{ 'is-dragging': dragOver }"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <div class="profile-cover">
        <span class="cover-orb orb-a" />
        <span class="cover-orb orb-b" />
      </div>
      <div class="profile-aside-body">
        <div class="avatar-wrap">
          <FpAvatar class="profile-avatar" size="lg" :src="form.avatar" :text="avatarInitial" />
          <button
            type="button"
            class="avatar-edit-btn"
            title="更换头像"
            aria-label="更换头像"
            :disabled="avatarBusy"
            @click="triggerPick"
          >
            <Icon v-if="!avatarBusy" name="camera" :size="14" />
            <span v-else class="avatar-spinner" />
          </button>
        </div>

        <h2 class="profile-name">{{ form.displayName || form.username || '未命名用户' }}</h2>
        <p class="profile-handle">@{{ form.username || '—' }}</p>
        <p class="profile-bio" :class="{ empty: !form.bio.trim() }">
          {{ form.bio.trim() || '还没有填写个人简介，介绍一下你自己吧。' }}
        </p>

        <div class="profile-tags">
          <FpTag type="primary">声笺成员</FpTag>
          <FpTag v-if="joinedText" effect="plain">{{ joinedText }}</FpTag>
        </div>

        <div class="profile-actions">
          <FpButton variant="glass" size="sm" :disabled="avatarBusy" @click="triggerPick">
            <Icon name="upload" :size="14" />更换头像
          </FpButton>
          <FpButton
            v-if="form.avatar"
            variant="ghost"
            size="sm"
            title="移除当前头像"
            @click="removeAvatarOpen = true"
          >
            <Icon name="trash" :size="14" />移除
          </FpButton>
        </div>

        <div class="profile-drop-hint">
          <Icon name="camera" :size="13" />点击头像或把图片拖到这里上传
        </div>

        <div v-if="accountId" class="profile-id">
          <span>账号 ID</span>
          <button type="button" class="profile-id-copy" :title="accountId" @click="copyAccountId">
            <code>{{ accountId.slice(0, 8) }}…</code>
            <Icon name="copy" :size="13" />
          </button>
        </div>
      </div>
    </FpCard>

    <div class="profile-main">
      <FpCard class="glass-card profile-card reveal" :bordered="false" shadow="never">
        <div class="profile-section-head">
          <div class="profile-section-title">
            <span class="section-icon"><Icon name="user" :size="18" /></span>
            <div>
              <h2>基本信息</h2>
              <p>这些信息会显示在参会者列表与账号资料中</p>
            </div>
          </div>
          <FpTag v-if="profileDirty" type="warning">有未保存修改</FpTag>
        </div>

        <FpAlert
          v-if="profileError"
          :key="profileError"
          class="profile-banner"
          type="error"
          title="资料未能保存"
          closable
          @close="profileError = ''"
        >
          {{ profileError }}
        </FpAlert>

        <form class="profile-fields" @submit.prevent="saveProfile()">
          <div class="field-grid">
            <FpInput
              v-model="form.displayName"
              label="显示名称"
              placeholder="会出现在参会者列表中"
              :maxlength="24"
              autocomplete="name"
            />
            <FpInput
              v-model="form.username"
              label="用户名"
              placeholder="2-24 个字符，不含空格"
              :maxlength="24"
              autocomplete="username"
            />
          </div>

          <div class="bio-field">
            <div class="field-label-row">
              <span class="field-label">个人简介</span>
              <span class="field-count" :class="{ over: bioCount > 120 }">{{ bioCount }} / 120</span>
            </div>
            <FpTextarea
              v-model="form.bio"
              :rows="3"
              :maxlength="120"
              placeholder="写一句简介，让同事更快认识你（可选）"
            />
          </div>

          <div class="profile-foot">
            <FpButton
              variant="primary"
              :loading="savingProfile"
              :disabled="!profileDirty || savingProfile"
              @click="saveProfile()"
            >
              <Icon v-if="!savingProfile" name="check" :size="15" />保存修改
            </FpButton>
            <FpButton variant="ghost" :disabled="!profileDirty || savingProfile" @click="resetForm">
              撤销更改
            </FpButton>
            <span class="profile-foot-hint">
              <Icon name="shield-check" :size="13" />修改用户名后，下次登录请使用新用户名
            </span>
          </div>
        </form>
      </FpCard>

      <FpCard class="glass-card profile-card reveal" :bordered="false" shadow="never">
        <div class="profile-section-head">
          <div class="profile-section-title">
            <span class="section-icon"><Icon name="key" :size="18" /></span>
            <div>
              <h2>登录密码</h2>
              <p>定期更换密码，保护会议录音与字幕安全</p>
            </div>
          </div>
        </div>

        <FpAlert class="profile-banner" tone="info" title="修改后会发生什么">
          本设备会自动保持登录，其它设备上的登录会立即失效，需要使用新密码重新登录。
        </FpAlert>

        <FpAlert
          v-if="passwordError"
          :key="passwordError"
          class="profile-banner"
          type="error"
          title="密码未能修改"
          closable
          @close="passwordError = ''"
        >
          {{ passwordError }}
        </FpAlert>

        <form class="profile-fields" @submit.prevent="submitPassword">
          <FpInput
            v-model="passwordForm.current"
            type="password"
            show-password
            label="当前密码"
            placeholder="请输入正在使用的密码"
            autocomplete="current-password"
          />
          <div class="field-grid">
            <FpInput
              v-model="passwordForm.next"
              type="password"
              show-password
              label="新密码"
              placeholder="至少 6 位"
              autocomplete="new-password"
            />
            <FpInput
              v-model="passwordForm.confirm"
              type="password"
              show-password
              label="确认新密码"
              placeholder="再次输入新密码"
              autocomplete="new-password"
            />
          </div>

          <div v-if="passwordForm.next" class="strength-row" :class="`level-${passwordStrength}`">
            <div class="strength-bars">
              <span v-for="n in 3" :key="n" :class="{ on: n <= passwordStrength }" />
            </div>
            <span class="strength-text">密码强度：{{ passwordStrengthLabel }}</span>
          </div>

          <div class="profile-foot">
            <FpButton
              variant="primary"
              :loading="passwordBusy"
              :disabled="!passwordDirty || passwordBusy"
              @click="submitPassword"
            >
              <Icon v-if="!passwordBusy" name="lock" :size="15" />更新密码
            </FpButton>
            <FpButton variant="ghost" :disabled="!passwordDirty || passwordBusy" @click="clearPasswordForm">
              清空
            </FpButton>
          </div>
        </form>
      </FpCard>
    </div>

    <input
      ref="fileInput"
      type="file"
      accept="image/png,image/jpeg,image/webp"
      class="avatar-input"
      @change="onFileChange"
    />

    <FpModal v-model:visible="removeAvatarOpen" title="移除头像">
      <template #header>
        <h3 class="modal-title">移除当前头像？</h3>
      </template>
      <p class="modal-note">移除后将恢复为昵称首字母头像，保存后立即生效，且无法撤销。</p>
      <template #footer>
        <FpButton variant="ghost" @click="removeAvatarOpen = false">取消</FpButton>
        <FpButton variant="danger" @click="confirmRemoveAvatar">移除头像</FpButton>
      </template>
    </FpModal>
  </div>
</template>

<style scoped>
.profile-page {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
  width: 100%;
  max-width: 1040px;
  margin: 0 auto;
}

.profile-aside {
  position: sticky;
  top: 18px;
  overflow: hidden;
  transition: box-shadow 280ms var(--ease-out-quint), transform 280ms var(--ease-out-quint),
    border-color 220ms ease;
}
.profile-aside:hover {
  transform: translateY(-2px);
}
.profile-aside.is-dragging {
  box-shadow: 0 0 0 2px var(--color-accent), 0 18px 44px var(--accent-glow), var(--glass-inset);
  transform: translateY(-2px) scale(1.006);
}
.profile-aside :deep(.fp-card__body) {
  padding: 0;
}

.profile-cover {
  position: relative;
  height: 104px;
  overflow: hidden;
  background: var(--accent-grad, linear-gradient(150deg, #4da6ff, #007aff 62%, #0062cc));
}
.profile-cover::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0) 62%);
}
.cover-orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(2px);
  opacity: 0.34;
  background: rgba(255, 255, 255, 0.7);
  animation: orb-float 7s ease-in-out infinite alternate;
}
.orb-a {
  width: 96px;
  height: 96px;
  top: -36px;
  right: -18px;
}
.orb-b {
  width: 58px;
  height: 58px;
  bottom: -22px;
  left: 22px;
  animation-delay: -2.5s;
}
@keyframes orb-float {
  from { transform: translate3d(0, 0, 0) scale(1); }
  to { transform: translate3d(-8px, 6px, 0) scale(1.08); }
}

.profile-aside-body {
  position: relative;
  z-index: 1;
  margin-top: -42px;
  padding: 0 20px 20px;
  text-align: center;
}

.avatar-wrap {
  position: relative;
  display: inline-flex;
}
.profile-avatar.fp-avatar {
  width: 88px;
  height: 88px;
  font-size: var(--text-4xl);
  font-weight: 700;
  border: 3px solid var(--panel-solid, #fff);
  background: var(--accent-grad, linear-gradient(150deg, #4da6ff, #007aff 62%, #0062cc)) !important;
  color: var(--color-on-accent, #fff);
  box-shadow: 0 12px 28px var(--accent-glow, rgba(0, 122, 255, 0.3));
  transition: transform 300ms var(--motion-spring, cubic-bezier(0.22, 1, 0.36, 1)) ease;
}
.profile-aside:hover .profile-avatar.fp-avatar {
  transform: scale(1.03);
}
.avatar-edit-btn {
  position: absolute;
  right: -2px;
  bottom: 2px;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 2px solid var(--panel-solid, #fff);
  background: var(--color-accent);
  color: var(--color-on-accent, #fff);
  cursor: pointer;
  box-shadow: 0 6px 14px var(--accent-glow, rgba(0, 122, 255, 0.32));
  transition: transform 200ms var(--motion-spring, cubic-bezier(0.22, 1, 0.36, 1)) ease,
    filter 180ms ease;
}
.avatar-edit-btn:hover {
  transform: scale(1.1) rotate(-4deg);
  filter: brightness(1.06);
}
.avatar-edit-btn:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
.avatar-edit-btn:disabled {
  opacity: 0.7;
  cursor: wait;
}
.avatar-spinner {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.4);
  border-top-color: currentColor;
  animation: avatar-spin 0.7s linear infinite;
}
@keyframes avatar-spin {
  to { transform: rotate(360deg); }
}

.profile-name {
  margin: 12px 0 2px;
  font-size: var(--text-xl);
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--color-text-primary);
  overflow-wrap: anywhere;
}
.profile-handle {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
}
.profile-bio {
  margin: 12px 0 0;
  font-size: var(--text-sm);
  line-height: var(--leading-loose);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}
.profile-bio.empty {
  color: var(--color-text-tertiary);
  font-style: italic;
}
.profile-tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 14px;
}
.profile-actions {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
}
.profile-drop-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 12px;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.profile-id {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
  padding-top: 13px;
  border-top: 1px solid var(--color-border);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.profile-id-copy {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: var(--r-pill);
  border: 1px solid var(--color-border);
  background: var(--glass-bg-input);
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
  transition: color 180ms ease, border-color 180ms ease, background-color 180ms ease,
    transform 200ms var(--motion-spring, cubic-bezier(0.22, 1, 0.36, 1)) ease;
}
.profile-id-copy code {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}
.profile-id-copy:hover {
  color: var(--color-accent);
  border-color: var(--color-accent-soft);
  background: var(--color-accent-soft);
}
.profile-id-copy:active {
  transform: scale(0.96);
}

.profile-main {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}
.profile-card :deep(.fp-card__body) {
  padding: 22px 24px;
}
.profile-section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}
.profile-section-title {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.section-icon {
  width: 36px;
  height: 36px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.profile-section-title h2 {
  margin: 0;
  font-size: var(--text-base);
  font-weight: 650;
  letter-spacing: -0.01em;
}
.profile-section-title p {
  margin: 3px 0 0;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.profile-banner {
  margin-bottom: 14px;
}

.profile-fields {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
}
.field-label {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text-secondary);
}
.field-count {
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
}
.field-count.over {
  color: var(--color-danger);
}
.bio-field :deep(.fp-textarea) {
  width: 100%;
}

.strength-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: -4px;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}
.strength-bars {
  display: flex;
  gap: 4px;
}
.strength-bars span {
  width: 28px;
  height: 4px;
  border-radius: var(--r-pill);
  background: var(--color-border);
  transition: background-color 240ms ease, transform 240ms var(--motion-spring, cubic-bezier(0.22, 1, 0.36, 1)) ease;
}
.strength-row.level-1 .strength-bars span.on { background: var(--color-danger); }
.strength-row.level-2 .strength-bars span.on { background: var(--color-warning); }
.strength-row.level-3 .strength-bars span.on { background: var(--color-success); }
.strength-row.level-1 .strength-text { color: var(--color-danger); }
.strength-row.level-2 .strength-text { color: var(--color-warning); }
.strength-row.level-3 .strength-text { color: var(--color-success); }

.profile-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
  padding-top: 16px;
  border-top: 1px solid var(--color-border);
}
.profile-foot-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.avatar-input {
  display: none;
}

/* 进入动效：两张卡片轻微错峰升起 */
.profile-aside.reveal { animation-delay: 0.02s; }
.profile-card.reveal:first-child { animation-delay: 0.06s; }
.profile-card.reveal:nth-child(2) { animation-delay: 0.12s; }

@media (max-width: 980px) {
  .profile-page {
    grid-template-columns: 1fr;
  }
  .profile-aside {
    position: relative;
    top: 0;
  }
  .profile-card :deep(.fp-card__body) {
    padding: 18px;
  }
  .field-grid {
    grid-template-columns: 1fr;
  }
  .profile-foot-hint {
    margin-left: 0;
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cover-orb,
  .avatar-spinner {
    animation: none;
  }
  .profile-aside,
  .profile-avatar.fp-avatar,
  .avatar-edit-btn {
    transition: none;
  }
}
</style>
