/* 把 TRTC 官方 UMD 产物复制到 desktop/poc/vendor/，供 app:// 诊断页以 <script> 直载。
 * vendor/ 已 gitignore：构建产物不进仓库，换 SDK 版本后重新执行即可。
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const source = join(ROOT, 'node_modules', 'trtc-sdk-v5', 'trtc.js')
const targetDir = join(ROOT, 'poc', 'vendor')
const target = join(targetDir, 'trtc.js')

if (!existsSync(source)) {
  console.error('[poc] 缺少 trtc-sdk-v5，请先在 desktop/ 执行 npm install')
  process.exit(1)
}

mkdirSync(targetDir, { recursive: true })
copyFileSync(source, target)
console.log(`[poc] 已就绪 ${target}`)
