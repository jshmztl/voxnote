/* 声笺 · 服务端数据落盘
 * 不再内置示例数据：所有会议、字幕、账号都来自真实操作。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { newMeetingNo } from './meetingNo.js'

export const DATA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data.json')

function emptyData() {
  return {
    users: [],
    participants: [],
    meetings: [],
    segments: [],
    subtitles: [],
    exports: [],
    exportFiles: {},
    currentMeeting: { id: '', durationSec: 0 }
  }
}

/* 临时文件 + rename，避免写入过程中崩溃留下半截 JSON */
export function write(data) {
  const tmp = `${DATA_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, DATA_FILE)
}

export function read() {
  if (!fs.existsSync(DATA_FILE)) {
    write(emptyData())
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
  if (!data.exportFiles) data.exportFiles = {}
  if (!Array.isArray(data.users)) data.users = []
  if (!Array.isArray(data.meetings)) data.meetings = []
  /* 老数据没有会议号，读入时补齐，下次写入即落盘 */
  data.meetings.forEach((meeting) => {
    if (meeting.meetingNo) return
    meeting.meetingNo = newMeetingNo(data.meetings.map((item) => item.meetingNo))
  })
  return data
}

/* 首次启动即落地 data.json */
read()
