/* 启动桌面工程里的兼容性诊断页（app:// + TRTC UMD 直载）。
 * 用法：npm run poc（无声卡环境加 VOXNOTE_POC_FAKE_MIC=1 使用 Chromium 假麦克风）
 * 额外参数会原样透传给 Electron，例如 --no-sandbox / --disable-gpu。
 */
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const passThrough = process.argv.slice(2)

const child = spawn(electronPath, [...passThrough, '.'], {
  cwd: ROOT,
  stdio: 'inherit',
  env: Object.assign({}, process.env, { VOXNOTE_POC: '1' })
})

child.on('exit', (code) => process.exit(code === null ? 0 : code))
