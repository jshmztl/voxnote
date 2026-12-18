import qrcode from 'qrcode-generator'

/* 邀请二维码：直接生成 SVG，不依赖 canvas，网页版、桌面端、打印都清晰。
 * 纠错级别 M 在体积和容错之间平衡，链接被遮挡一点也能扫出来 */
export function qrSvg(text, { cellSize = 4, margin = 2 } = {}) {
  const value = String(text || '').trim()
  if (!value) return ''
  try {
    const qr = qrcode(0, 'M')
    qr.addData(value)
    qr.make()
    return qr.createSvgTag({ cellSize, margin, scalable: true, alt: '邀请二维码' })
  } catch (e) {
    return ''
  }
}
