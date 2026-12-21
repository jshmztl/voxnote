/* 语音识别模型引导标记：首次打开软件、首次参加会议各提醒一次（本地持久化，不上传） */
const STARTUP_PROMPT_KEY = 'voxnote:asr-startup-prompt-v1'
const MEETING_PROMPT_KEY = 'voxnote:asr-meeting-prompt-v1'

function readFlag(key) {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1'
  } catch (e) {
    return false
  }
}

function writeFlag(key) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, '1')
  } catch (e) {
    /* 隐私模式或存储不可用时忽略 */
  }
}

export function hasSeenStartupAsrPrompt() {
  return readFlag(STARTUP_PROMPT_KEY)
}

export function markStartupAsrPrompt() {
  writeFlag(STARTUP_PROMPT_KEY)
}

export function hasSeenMeetingAsrPrompt() {
  return readFlag(MEETING_PROMPT_KEY)
}

export function markMeetingAsrPrompt() {
  writeFlag(MEETING_PROMPT_KEY)
}

export function installedAsrModels(status) {
  const list = status && Array.isArray(status.models) ? status.models : []
  return list.filter((item) => item && item.installed)
}

export function hasInstalledAsrModel(status) {
  return installedAsrModels(status).length > 0
}
