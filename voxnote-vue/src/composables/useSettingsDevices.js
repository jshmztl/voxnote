import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { listAudioInputs, deviceLabel } from '../utils/audio'

/* 设备与入会：麦克风列表、入会预览与设备检测入口 */
export function useSettingsDevices(settings) {
  const router = useRouter()

  const micOptions = ref([{ label: '系统默认麦克风', value: 'default' }])
  const micTitle = computed(() => {
    const item = micOptions.value.find((entry) => entry.value === settings.mic)
    return item ? item.label : ''
  })

  onMounted(async () => {
    try {
      const inputs = await listAudioInputs()
      if (inputs.length) {
        micOptions.value = inputs.map((device) => ({
          label: deviceLabel(device),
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

  function openDeviceCheck() {
    router.push('/device')
  }

  return { micOptions, micTitle, openDeviceCheck }
}
