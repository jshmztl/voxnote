import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

/* 客户端诊断日志：写到用户数据目录 logs/client.log，最多保留 5MB + 1 个轮转文件。
 * 只记录时间、事件、会议 ID、耗时、错误原因等排障字段，不记录 token、密码、字幕正文与录音内容。 */
const MAX_BYTES = 5 * 1024 * 1024
let logDir = ''

function resolveLogDir() {
  if (!logDir) {
    logDir = join(app.getPath('userData'), 'logs')
    try {
      mkdirSync(logDir, { recursive: true })
    } catch (e) {
      /* 目录创建失败时静默，不阻塞主流程 */
    }
  }
  return logDir
}

export function clientLogPath() {
  return join(resolveLogDir(), 'client.log')
}

export function clientLog(event, fields = {}) {
  try {
    const file = clientLogPath()
    try {
      if (statSync(file).size >= MAX_BYTES) {
        const backup = `${file}.1`
        if (existsSync(backup)) rmSync(backup, { force: true })
        renameSync(file, backup)
      }
    } catch (e) {
      /* 文件不存在或轮转失败时继续追加 */
    }
    const entry = {
      ts: new Date().toISOString(),
      event: String(event || ''),
      ...(fields && typeof fields === 'object' ? fields : {})
    }
    appendFileSync(file, `${JSON.stringify(entry)}\n`)
  } catch (e) {
    /* 日志失败不影响会议功能 */
  }
}
