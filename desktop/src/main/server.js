/* 主进程 · 账号服务守护
 * 账号与 UserSig 签发在 server/ 里，桌面端启动时确保它能起来：
 * 先探活，探不到再用 Electron 自带的 Node 运行时拉起 server/index.js（后台子进程，退出时关闭）。
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { app } from 'electron'

/* 与渲染层一致：优先用 .env 里配置的接口服务地址（生产与本地开发都指向 ECS），
 * 没配才回落到本机 8787；探测可达就不会再拉起本地 server/index.js */
const BASE = String(
  process.env.VOXNOTE_SERVER_URL ||
    (import.meta.env && import.meta.env.MAIN_VITE_SERVER_URL) ||
    'http://127.0.0.1:8787'
).replace(/\/$/, '')

let child = null

async function healthy(timeout = 800) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(`${BASE}/v1/health`, { signal: controller.signal })
    return res.ok
  } catch (err) {
    return false
  } finally {
    clearTimeout(timer)
  }
}

function spawnServer() {
  const entry = join(app.getAppPath(), '..', 'server', 'index.js')
  child = spawn(process.execPath, [entry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: new URL(BASE).port || '8787' },
    stdio: 'ignore',
    windowsHide: true
  })
  child.on('error', (err) => console.error('[voxnote] 账号服务启动失败', err))
  child.on('exit', (code) => {
    if (code) console.error(`[voxnote] 账号服务退出，code=${code}`)
    child = null
  })
}

export async function ensureServer() {
  if (await healthy()) return true
  spawnServer()
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (await healthy()) {
      console.log(`[voxnote] 账号服务已就绪 ${BASE}`)
      return true
    }
  }
  console.error(`[voxnote] 账号服务未就绪 ${BASE}`)
  return false
}

export function stopServer() {
  if (child && !child.killed) child.kill()
  child = null
}
