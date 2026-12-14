import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { seed } from './seed.js'

export const DATA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data.json')

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/* 临时文件 + rename，避免写入过程中崩溃留下半截 JSON */
export function write(data) {
  const tmp = `${DATA_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, DATA_FILE)
}

export function read() {
  if (!fs.existsSync(DATA_FILE)) {
    write({ ...clone(seed), exportFiles: {} })
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
  if (!data.exportFiles) data.exportFiles = {}
  return data
}

/* 首次启动即落地 data.json */
read()
