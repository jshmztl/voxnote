/* 会议号与入会输入解析：主进程与服务端共用，保证两端规则一致 */

/* 9 位数字会议号：便于口头播报和手动输入 */
export function newMeetingNo(taken = []) {
  const used = new Set(taken.map((value) => String(value || '')))
  let no = ''
  do {
    no = String(Math.floor(100000000 + Math.random() * 900000000))
  } while (used.has(no))
  return no
}

/* 支持：9 位会议号、6 位邀请码、邀请链接、会议 ID */
export function parseJoinCode(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  const tail = text.split(/[?#]/)[0].split('/').filter(Boolean).pop() || text
  if (/^[\d\s-]+$/.test(tail)) return tail.replace(/\D/g, '')
  return tail.replace(/[^0-9A-Za-z]/g, '').toUpperCase()
}
