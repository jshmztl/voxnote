<script setup>
import { ref, reactive, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { showToast } from 'fluidpill'
import PageHeader from '../components/PageHeader.vue'
import { themeModel, themeItems } from '../composables/useAppTheme'
import { listAudioInputs } from '../utils/audio'
import { displayName } from '../data/auth'
import { SETTINGS_DEFAULTS, loadSettings, saveSettings } from '../data/settings'

const router = useRouter()
const defaults = SETTINGS_DEFAULTS

const settings = reactive(loadSettings())
const resetOpen = ref(false)

watch(
  settings,
  () => {
    saveSettings(settings)
  },
  { deep: true }
)

const micOptions = ref([{ label: '系统默认麦克风', value: 'default' }])

onMounted(async () => {
  try {
    const inputs = await listAudioInputs()
    if (inputs.length) {
      micOptions.value = inputs.map((device) => ({
        label: `${device.name} · ${device.kind}`,
        value: device.id
      }))
    }
  } catch (e) {
    /* 无权限时退回默认设备 */
  }
  if (!micOptions.value.some((item) => item.value === settings.mic)) {
    settings.mic = micOptions.value[0].value
  }
})

const retentionOptions = [
  { label: '30 天', value: '30' },
  { label: '90 天（默认）', value: '90' },
  { label: '180 天', value: '180' },
  { label: '永久保留', value: 'forever' }
]

const exportRetentionOptions = [
  { label: '7 天（默认）', value: '7' },
  { label: '30 天', value: '30' }
]

const positionItems = [
  { label: '顶部', value: 'top' },
  { label: '底部', value: 'bottom' }
]

const sizeTooltip = (value) => `${value} px`

function resetSettings() {
  Object.assign(settings, defaults)
  themeModel.value = 'auto'
  resetOpen.value = false
  showToast({ message: '已恢复默认设置，主题回到跟随系统', tone: 'success' })
}

function clearCache() {
  showToast({ message: '已清理 128 MB 本地缓存', tone: 'success' })
}

function checkUpdate() {
  showToast({ message: '当前已是最新版本 0.1.0', tone: 'info' })
}

function exportDiagnostics() {
  showToast({ message: '诊断日志已导出到下载目录', tone: 'success' })
}

function openPolicy(name) {
  showToast({ message: `${name}将在正式版本开放`, tone: 'info' })
}
</script>

<template>
  <PageHeader
    eyebrow="PREFERENCES · 设置"
    title="设置"
  >
    <template #actions>
      <FpButton variant="ghost" @click="resetOpen = true">恢复默认</FpButton>
    </template>
  </PageHeader>

  <div class="settings-grid">
    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>外观</h2>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">主题</div>
        </div>
        <div class="settings-control">
          <FpSegmented v-model="themeModel" :items="themeItems" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>设备与入会</h2>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">默认麦克风</div>
        </div>
        <div class="settings-control wide">
          <FpSelect v-model="settings.mic" :options="micOptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">入会前预览</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.prejoinPreview" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">设备检测</div>
        </div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="router.push('/device')">打开检测</FpButton>
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>会议默认</h2>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">默认开启录音</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.defaultRecording" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">默认开启实时字幕</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.defaultCaptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">入会时自动静音</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.autoMute" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>字幕与音频</h2>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">默认开启增强降噪</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.enhanceDenoise" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">字幕字号</div>
        </div>
        <div class="settings-control wide">
          <FpSlider
            v-model="settings.captionSize"
            :min="12"
            :max="20"
            :step="1"
            :format-tooltip="sizeTooltip"
            aria-label="字幕字号"
          />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">字幕位置</div>
        </div>
        <div class="settings-control">
          <FpSegmented v-model="settings.captionPosition" :items="positionItems" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">提示音</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.sounds" size="sm" />
        </div>
      </div>
      <div class="caption-preview" :style="{ fontSize: `${settings.captionSize}px` }">
        <span class="who">{{ displayName() }}</span>时间轴一定要能看出来是谁在说。
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>数据与存储</h2>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">录音与原文保留</div>
        </div>
        <div class="settings-control wide">
          <FpSelect v-model="settings.retention" :options="retentionOptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">导出文件保留</div>
        </div>
        <div class="settings-control wide">
          <FpSelect v-model="settings.exportRetention" :options="exportRetentionOptions" size="sm" />
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">本地缓存</div>
        </div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="clearCache">清理</FpButton>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">自动更新</div>
        </div>
        <div class="settings-control">
          <FpSwitch v-model="settings.autoUpdate" size="sm" />
        </div>
      </div>
    </FpCard>

    <FpCard class="glass-card settings-card span-2 reveal" :bordered="false" shadow="never">
      <div class="card-head">
        <div>
          <h2>关于</h2>
        </div>
        <span class="badge neutral mono">v0.1.0</span>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">版本与更新</div>
        </div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="checkUpdate">检查更新</FpButton>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">诊断日志</div>
        </div>
        <div class="settings-control">
          <FpButton size="sm" variant="glass" @click="exportDiagnostics">导出日志</FpButton>
        </div>
      </div>
      <div class="settings-row">
        <div>
          <div class="settings-label">协议与条款</div>
        </div>
        <div class="settings-control about-links">
          <button type="button" class="link-btn" @click="openPolicy('服务协议')">服务协议</button>
          <button type="button" class="link-btn" @click="openPolicy('隐私政策')">隐私政策</button>
        </div>
      </div>
    </FpCard>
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
</template>
