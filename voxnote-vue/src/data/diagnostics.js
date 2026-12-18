/* 诊断日志：会中采样 + 设置页一键导出
 * 只记录定位问题需要的信息（版本、设备、网络质量、时间轴事件），
 * 不包含字幕正文、密码与令牌；采样保留最近 60 条，避免长时间会议吃内存。
 */
import { API } from './api'
import { activeMeeting } from './session'
import { loadSettings } from './settings'

const MAX_SAMPLES = 60
const samples = []

/* 会中采样：网络质量、重连、切设备、字幕延迟等 */
export function recordDiagnostic(type, detail = '') {
  samples.push({ t: Date.now(), type: String(type || 'event'), detail: String(detail || '') })
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES)
}

export function listDiagnostics() {
  return samples.slice()
}

function stamp(ms) {
  const date = new Date(ms)
  const p = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
}

async function readAppInfo() {
  if (window.voxnote && window.voxnote.getAppInfo) {
    try {
      return await window.voxnote.getAppInfo()
    } catch (e) {
      return null
    }
  }
  return null
}

async function readDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return []
  try {
    const list = await navigator.mediaDevices.enumerateDevices()
    return list.map((device) => `${device.kind} · ${device.label || '（无权限或未命名）'}`)
  } catch (e) {
    return [`设备枚举失败：${e.message}`]
  }
}

function settingLines() {
  const prefs = { ...loadSettings() }
  delete prefs.obsPassword
  return Object.entries(prefs).map(([key, value]) => `  ${key}: ${String(value)}`)
}

function meetingLines(detail) {
  const meeting = detail.meeting || {}
  const lines = [
    `  标题：${meeting.title || '—'}`,
    `  会议号：${meeting.meetingNo || '—'} · 状态：${meeting.status || '—'}`,
    `  开始：${meeting.startedAt || '—'} · 时长：${meeting.durationSec || 0} 秒`,
    `  音轨资产：${(detail.assets || []).length} 段 · 缺口：${detail.stats ? detail.stats.gaps : 0} 处`,
    `  参会者：${(detail.participants || []).map((item) => item.name).join('、') || '—'}`
  ]
  const events = (detail.events || []).slice(-40)
  if (events.length) {
    lines.push('  事件记录（最近 40 条）：')
    events.forEach((event) => {
      lines.push(`    ${new Date(event.t * 1000).toISOString().slice(11, 19)} ${event.title} ${event.detail || ''}`)
    })
  }
  return lines
}

export async function buildDiagnosticReport() {
  const appInfo = await readAppInfo()
  const lines = [
    '# 声笺诊断日志',
    `导出时间：${stamp(Date.now())}`,
    '',
    '## 运行环境',
    `  客户端：${appInfo ? `桌面端 ${appInfo.version}（Electron ${appInfo.electron}）` : '网页版'}`,
    appInfo ? `  系统：${appInfo.platform} ${appInfo.arch} · Chrome ${appInfo.chrome} · Node ${appInfo.node}` : '',
    `  浏览器 UA：${navigator.userAgent}`,
    `  语言 / 时区：${navigator.language || '—'} / ${Intl.DateTimeFormat().resolvedOptions().timeZone || '—'}`,
    `  屏幕：${window.screen ? `${screen.width}×${screen.height}@${window.devicePixelRatio || 1}x` : '—'}`,
    `  在线：${navigator.onLine ? '是' : '否'}`,
    '',
    '## 本机设置',
    ...settingLines(),
    '',
    '## 媒体设备'
  ]

  const devices = await readDevices()
  if (devices.length) devices.forEach((item) => lines.push(`  ${item}`))
  else lines.push('  未取到设备列表（未授权麦克风时会为空）')

  const meetingId = activeMeeting.get()
  if (meetingId) {
    lines.push('', '## 当前会议')
    try {
      const detail = await API.fetchMeetingDetail(meetingId)
      lines.push(...meetingLines(detail))
    } catch (e) {
      lines.push(`  会议 ${meetingId} 详情读取失败：${e.message}`)
    }
  } else {
    lines.push('', '## 当前会议', '  没有正在查看的会议')
  }

  lines.push('', '## 会中采样（最近 60 条）')
  const list = listDiagnostics()
  if (list.length) {
    list.forEach((item) => lines.push(`  ${stamp(item.t)} ${item.type} ${item.detail}`))
  } else {
    lines.push('  本次没有采样（进入会议后才会记录网络与设备变化）')
  }

  lines.push('', '## 说明', '  日志不含字幕正文、密码与登录令牌，可直接发给技术支持。')
  return lines.filter((line) => line !== '').join('\n')
}

export function saveDiagnosticReport(text, fileName) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  return fileName
}

/* 一键导出：返回落盘文件名，调用方据此提示 */
export async function exportDiagnostics() {
  const text = await buildDiagnosticReport()
  const now = new Date()
  const p = (value) => String(value).padStart(2, '0')
  const fileName = `voxnote-diagnostics-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.txt`
  saveDiagnosticReport(text, fileName)
  return fileName
}
