import { ref, watch } from 'vue'
import { showToast } from 'fluidpill'
import { testObsConnection } from '../data/obsBridge'

/* OBS 联动：用当前表单里的端口与密码做一次真实握手（不依赖「跟随 OBS 录制」开关是否已生效），
 * 成功会显示 OBS WebSocket 版本与当前录制状态，失败给出具体原因（未启用 / 密码错 / 超时）。 */
export function useSettingsObs(settings) {
  const obsTesting = ref(false)
  const obsTestResult = ref(null)

  watch(
    () => [settings.obsPort, settings.obsPassword],
    () => {
      obsTestResult.value = null
    }
  )

  async function testObsConnectionClick() {
    if (obsTesting.value) return
    obsTesting.value = true
    obsTestResult.value = null
    try {
      const result = await testObsConnection({
        port: Number(settings.obsPort) || 4455,
        password: settings.obsPassword || ''
      })
      const version = result.obsVersion ? `（WebSocket ${result.obsVersion}）` : ''
      const record = result.recording.active
        ? result.recording.paused
          ? 'OBS 正在录制（已暂停）'
          : 'OBS 正在录制'
        : 'OBS 当前未录制'
      obsTestResult.value = { ok: true, message: `连接成功${version}，${record}` }
      showToast({ message: 'OBS 连接成功', tone: 'success' })
    } catch (e) {
      obsTestResult.value = { ok: false, message: (e && e.message) || '连接失败' }
      showToast({ message: 'OBS 连接测试失败', tone: 'warning' })
    } finally {
      obsTesting.value = false
    }
  }

  return { obsTesting, obsTestResult, testObsConnectionClick }
}
