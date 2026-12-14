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
