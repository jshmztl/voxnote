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

/* 下拉框里展示的设备名：去掉系统默认设备的 "Default - " 前缀，避免在窄控件里被截断 */
export function deviceLabel(device) {
  if (!device) return ''
  const name = String(device.name || '').replace(/^Default\s*[-–—]\s*/i, '')
  return device.kind ? `${name} · ${device.kind}` : name
}

export function stopStream(stream) {
  if (!stream) return
  stream.getTracks().forEach((track) => track.stop())
}

/* 把 getUserMedia 的异常翻译成可执行的引导文案：
 * 权限被拒绝 / 设备被占用 / 没有可用设备 / 其他未知错误 */
export function describeMicError(err) {
  const name = (err && err.name) || ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return {
      kind: 'denied',
      label: '权限被拒绝',
      title: '麦克风权限被拒绝',
      message: '请在系统设置或地址栏里允许访问麦克风，然后点击「重新检测」'
    }
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      kind: 'busy',
      label: '设备被占用',
      title: '麦克风被其他程序占用',
      message: '请关闭正在使用麦克风的程序（会议软件、录音工具等）后点击「重新检测」'
    }
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return {
      kind: 'missing',
      label: '未检测到设备',
      title: '没有检测到可用的麦克风',
      message: '请接入麦克风或耳机，并检查系统声音设置里的输入设备，然后点击「重新检测」'
    }
  }
  return {
    kind: 'unknown',
    label: '打开失败',
    title: '无法打开麦克风',
    message: `麦克风打开失败：${(err && err.message) || '未知错误'}`
  }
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
