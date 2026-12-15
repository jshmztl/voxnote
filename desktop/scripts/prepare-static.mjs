/**
 * 把 POC 渲染层准备成"file:// 可直接打开"的静态目录：
 *   static/static.html          —— 普通脚本版页面
 *   static/*.js|css             —— 从 renderer/public 复制
 *   static/vendor/trtc.js       —— 官方 UMD 包（未打包）
 *   static/trtc-assets/         —— AI 降噪插件需要的 wasm 资源
 * 同时把 vendor / trtc-assets 同步到 renderer/public，便于 dev 与 app:// 复用同一路径。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const RENDERER = path.join(ROOT, 'renderer')
const PUBLIC = path.join(RENDERER, 'public')
const STATIC = path.join(ROOT, 'static')
const SDK_DIR = path.join(ROOT, 'node_modules', 'trtc-sdk-v5')

const DENOISER_ASSETS = ['denoiser-wasm.js', 'denoiser-wasm-nosimd.js', 'audioProcessor-wasm.js']

function copyDir (from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isDirectory()) copyDir(src, dst)
    else fs.copyFileSync(src, dst)
  }
}

if (!fs.existsSync(path.join(SDK_DIR, 'trtc.js'))) {
  console.error('[prepare-static] 找不到 node_modules/trtc-sdk-v5/trtc.js，请先 npm install')
  process.exit(1)
}

fs.rmSync(STATIC, { recursive: true, force: true })
copyDir(PUBLIC, STATIC)
fs.copyFileSync(path.join(RENDERER, 'static.html'), path.join(STATIC, 'static.html'))

fs.mkdirSync(path.join(STATIC, 'vendor'), { recursive: true })
fs.copyFileSync(path.join(SDK_DIR, 'trtc.js'), path.join(STATIC, 'vendor', 'trtc.js'))
fs.mkdirSync(path.join(PUBLIC, 'vendor'), { recursive: true })
fs.copyFileSync(path.join(SDK_DIR, 'trtc.js'), path.join(PUBLIC, 'vendor', 'trtc.js'))

/* AI 降噪资源：正式接入时要随安装包分发（Electron extraResources），这里先验证路径可用性 */
const assetsFrom = path.join(SDK_DIR, 'assets')
if (fs.existsSync(assetsFrom)) {
  for (const target of [path.join(STATIC, 'trtc-assets'), path.join(PUBLIC, 'trtc-assets')]) {
    fs.mkdirSync(target, { recursive: true })
    for (const name of DENOISER_ASSETS) {
      const src = path.join(assetsFrom, name)
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(target, name))
    }
  }
}

console.log(`[prepare-static] 已生成 ${path.relative(ROOT, STATIC)}/（含 vendor/trtc.js 与 trtc-assets）`)
