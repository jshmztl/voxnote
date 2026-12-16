/* 复制文本：桌面端直接走系统剪贴板；浏览器里退到 Clipboard API，再退到选区方案 */
export async function copyText(text) {
  const value = String(text || '')
  if (!value) return false

  if (window.voxnote && window.voxnote.clipboard) {
    try {
      return await window.voxnote.clipboard.write(value)
    } catch (e) {
      /* 继续走浏览器方案 */
    }
  }

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch (e) {
    /* 继续走兜底方案 */
  }

  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch (e) {
    return false
  }
}
