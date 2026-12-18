/* 浏览器真实音频设备枚举（需要已授权才能拿到设备名称） */
function kindOf(label) {
  const text = String(label || '').toLowerCase()
  if (text.includes('bluetooth') || text.includes('airpods') || text.includes('蓝牙')) return '蓝牙'
  if (text.includes('usb') || text.includes('jabra') || text.includes('conference')) return 'USB'
  if (text.includes('headset') || text.includes('耳机')) return '耳机'
  return '内置'
}

export async function listAudioInputs() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((device) => device.kind === 'audioinput')
    .map((device, index) => ({
      id: device.deviceId || `input-${index}`,
      name: device.label || `麦克风 ${index + 1}`,
      kind: kindOf(device.label)
    }))
}

export function stopStream(stream) {
  if (!stream) return
  stream.getTracks().forEach((track) => track.stop())
}

export async function listAudioOutputs() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((device) => device.kind === 'audiooutput')
    .map((device, index) => ({
      id: device.deviceId || `output-${index}`,
      name: device.label || `扬声器 ${index + 1}`,
      kind: kindOf(device.label)
    }))
}

/* 扬声器测试：一段 0.9 秒的扫频，尽量送到指定输出设备。
 * AudioContext.setSinkId 不可用时退回默认输出，返回值告诉界面是哪种情况 */
export async function playTestTone(deviceId) {
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return 'none'
  const ctx = new Ctx()
  try {
    let mode = 'default'
    if (deviceId && typeof ctx.setSinkId === 'function') {
      try {
        await ctx.setSinkId(deviceId)
        mode = 'sink'
      } catch (e) {
        mode = 'default'
      }
    }
    if (ctx.state === 'suspended') await ctx.resume()
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(520, now)
    osc.frequency.linearRampToValueAtTime(880, now + 0.35)
    osc.frequency.linearRampToValueAtTime(520, now + 0.7)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.03)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.95)
    await new Promise((resolve) => setTimeout(resolve, 1100))
    return mode
  } finally {
    ctx.close().catch(() => {})
  }
}
