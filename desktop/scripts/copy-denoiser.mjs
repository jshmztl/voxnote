/* 把 rtc-ai-denoiser 的模型资源放到渲染层静态目录里
 * 开发态由 vite 直接从 voxnote-vue/public 提供，构建态随 public 一起进 out/renderer；
 * 运行时页面用 denoiser/ 作为 assetsPath，安装包因此不需要联网下载模型。
 */
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = resolve(here, '../../voxnote-vue/node_modules/rtc-ai-denoiser/assets')
const target = resolve(here, '../../voxnote-vue/public/denoiser')

mkdirSync(target, { recursive: true })
readdirSync(source)
  .filter((name) => name.endsWith('.js'))
  .forEach((name) => copyFileSync(join(source, name), join(target, name)))

console.log(`[denoiser] assets -> ${target}`)
