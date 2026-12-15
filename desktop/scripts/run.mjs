/**
 * POC 运行器：按模式准备静态资源 / 构建 / 起 dev server，然后拉起 Electron 跑一轮诊断。
 *
 *   node scripts/run.mjs --mode=dev|file|file-esm|app|app-dev|app-file|all
 *                          [--perm=handler|none|deny] [--realmic] [--interactive]
 *
 * 每个模式对应一种"页面加载方式 + 权限配置"的组合，结论写入 desktop/reports/。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const REPO_ROOT = path.dirname(ROOT)
const REPORTS = path.join(ROOT, 'reports')

const args = process.argv.slice(2)
const argMap = {}
for (const raw of args) {
  const [key, value] = raw.replace(/^--/, '').split('=')
  argMap[key] = value === undefined ? true : value
}

const MODE = String(argMap.mode || 'dev')
const PERM = String(argMap.perm || 'handler')
const REAL_MIC = argMap.realmic === true
const INTERACTIVE = argMap.interactive === true
const DEV_PORT = Number(process.env.POC_DEV_PORT || 5180)
const APP_DEV_PORT = Number(process.env.POC_APP_DEV_PORT || 5180)

const servers = []
let shuttingDown = false

function log (tag, message) {
  const text = String(message || '').trimEnd()
  if (!text) return
  for (const line of text.split('\n')) console.log(`[${tag}] ${line}`)
}

function waitPort (port, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ port, host: '127.0.0.1' })
      socket.once('connect', () => { socket.destroy(); resolve() })
      socket.once('error', () => {
        socket.destroy()
        if (Date.now() > deadline) reject(new Error(`等待端口 ${port} 超时`))
        else setTimeout(attempt, 250)
      })
    }
    attempt()
  })
}

function runProcess (command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: options.cwd || ROOT,
      env: Object.assign({}, process.env, options.env || {}),
      stdio: options.stdio || 'inherit'
    })
    child.on('error', reject)
    child.on('exit', (code) => resolve(code))
  })
}

async function startServer ({ tag, cwd, bin, binArgs, port }) {
  const child = spawn(process.execPath, [bin, ...binArgs], {
    cwd,
    env: Object.assign({}, process.env, { FORCE_COLOR: '0' }),
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout.on('data', (chunk) => log(tag, chunk.toString()))
  child.stderr.on('data', (chunk) => log(tag, chunk.toString()))
  const record = { tag, child }
  servers.push(record)
  await waitPort(port)
  log(tag, `已就绪 http://127.0.0.1:${port}/`)
  return record
}

let pocServer = null
let appServer = null
let apiServer = null

async function ensureStatic () {
  // 每次都重新生成，避免 renderer/public 改过之后 static/ 还是旧副本
  log('prep', '生成 static/（UMD 包 + 静态页）')
  await runProcess(process.execPath, [path.join(ROOT, 'scripts', 'prepare-static.mjs')])
}

async function ensurePocBuild () {
  const marker = path.join(ROOT, 'dist', 'index.html')
  if (fs.existsSync(marker)) return
  log('build', '构建 POC ESM 产物（vite build）')
  const bin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  await runProcess(process.execPath, [bin, 'build'], { cwd: ROOT })
}

async function ensureAppBuild () {
  const appRoot = path.join(REPO_ROOT, 'voxnote-vue')
  const distIndex = path.join(appRoot, 'dist', 'index.html')
  if (fs.existsSync(distIndex)) return
  if (!fs.existsSync(path.join(appRoot, 'node_modules'))) {
    log('app', '安装 voxnote-vue 依赖')
    await runProcess('npm', ['install', '--no-audit', '--no-fund'], { cwd: appRoot })
  }
  log('app', '构建 voxnote-vue 产物')
  await runProcess('npm', ['run', 'build'], { cwd: appRoot })
}

async function ensurePocDevServer () {
  if (!pocServer) {
    pocServer = await startServer({
      tag: 'poc-dev',
      cwd: ROOT,
      bin: path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
      binArgs: ['--host', '0.0.0.0', '--port', String(DEV_PORT), '--strictPort'],
      port: DEV_PORT
    })
  }
  return pocServer
}

function lanAddress () {
  const nets = os.networkInterfaces()
  for (const name of Object.keys(nets)) {
    for (const info of nets[name] || []) {
      if (info.family === 'IPv4' && !info.internal) return info.address
    }
  }
  return '127.0.0.1'
}

async function ensureApiServer () {
  if (apiServer) return apiServer
  apiServer = await startServer({
    tag: 'api',
    cwd: path.join(REPO_ROOT, 'server'),
    bin: path.join(REPO_ROOT, 'server', 'index.js'),
    binArgs: [],
    port: Number(process.env.PORT || 8787)
  }).catch((err) => {
    log('api', `接口服务启动失败（不影响 POC 结论）：${err.message}`)
    return null
  })
  return apiServer
}

async function ensureAppDevServer () {
  if (!appServer) {
    const appRoot = path.join(REPO_ROOT, 'voxnote-vue')
    if (!fs.existsSync(path.join(appRoot, 'node_modules'))) {
      log('app', '安装 voxnote-vue 依赖')
      await runProcess('npm', ['install', '--no-audit', '--no-fund'], { cwd: appRoot })
    }
    if (pocServer) {
      await stopServer(pocServer)
      pocServer = null
    }
    appServer = await startServer({
      tag: 'app-dev',
      cwd: appRoot,
      bin: path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
      binArgs: ['--host', '127.0.0.1', '--port', String(APP_DEV_PORT), '--strictPort'],
      port: APP_DEV_PORT
    })
    await ensureApiServer()
  }
  return appServer
}

function denoiserAssetsFor (mode) {
  // 只在 POC 自己的页面里测插件资源；真实应用页由业务侧统一部署 assets，POC 不代劳
  if (mode === 'dev') return `http://localhost:${DEV_PORT}/trtc-assets`
  if (mode === 'file') return pathToFileURL(path.join(ROOT, 'static', 'trtc-assets')).toString()
  if (mode === 'app') return 'app://voxnote-poc/trtc-assets'
  return null
}

async function runMode (mode, options = {}) {
  const perm = options.perm || PERM
  const fakeMic = options.fakeMic !== undefined ? options.fakeMic : !REAL_MIC
  const label = `${mode}-${perm}${fakeMic ? '' : '-realmic'}`

  if (mode === 'dev' || mode === 'dev-lan') await ensurePocDevServer()
  if (mode === 'app-dev') await ensureAppDevServer()
  if (mode === 'app-file') await ensureApiServer()
  if (mode === 'file' || mode === 'file-esm' || mode === 'app') await ensureStatic()
  if (mode === 'file-esm' || mode === 'app') await ensurePocBuild()
  if (mode === 'app-file') await ensureAppBuild()

  const fakeAudioFile = path.join(ROOT, 'assets', 'fake-mic-440hz.wav')
  if (fakeMic) {
    if (!fs.existsSync(fakeAudioFile)) {
      await runProcess(process.execPath, [path.join(ROOT, 'scripts', 'make-fake-audio.mjs')])
    }
  }

  const electronEntry = await resolveElectronBinary()
  const env = {
    POC_LOAD: mode,
    POC_PERM: perm,
    POC_LABEL: label,
    POC_AUTO: INTERACTIVE ? '0' : '1',
    POC_FAKE_MIC: fakeMic ? '1' : '0',
    POC_FAKE_AUDIO_FILE: fakeMic ? fakeAudioFile : '',
    POC_DEV_PORT: String(DEV_PORT),
    POC_APP_DEV_PORT: String(APP_DEV_PORT),
    POC_NO_GPU: process.env.POC_NO_GPU || '1',
    POC_REPORT_TIMEOUT: process.env.POC_REPORT_TIMEOUT || '120000',
    POC_DENOISER_ASSETS: denoiserAssetsFor(mode) || '',
    POC_TARGET_URL: mode === 'dev-lan' ? `http://${lanAddress()}:${DEV_PORT}/` : ''
  }

  console.log('\n──────────────────────────────────────────────')
  console.log(`运行 POC：mode=${mode} perm=${perm} fakeMic=${fakeMic} label=${label}`)
  console.log('──────────────────────────────────────────────')
  const code = await runProcess(electronEntry, ['.'], { cwd: ROOT, env })
  return { label, code }
}

async function resolveElectronBinary () {
  const electronModule = await import('electron')
  const candidate = electronModule.default
  if (typeof candidate === 'string' && fs.existsSync(candidate)) return candidate
  const local = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron')
  if (fs.existsSync(local)) return local
  throw new Error('找不到 Electron 可执行文件，请先 npm install')
}

async function stopServer (record) {
  if (!record || !record.child || record.child.exitCode !== null) return
  record.child.kill('SIGTERM')
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (record.child.exitCode === null) record.child.kill('SIGKILL')
      resolve()
    }, 3000)
    record.child.once('exit', () => { clearTimeout(timer); resolve() })
  })
}

async function cleanup () {
  if (shuttingDown) return
  shuttingDown = true
  for (const record of servers) await stopServer(record)
}

const MATRIX = [
  { mode: 'dev', perm: 'handler' },
  { mode: 'dev-lan', perm: 'handler' },
  { mode: 'dev', perm: 'none' },
  { mode: 'dev', perm: 'deny' },
  { mode: 'dev', perm: 'handler', fakeMic: false },
  { mode: 'file', perm: 'handler' },
  { mode: 'file-esm', perm: 'handler' },
  { mode: 'app', perm: 'handler' },
  { mode: 'app-dev', perm: 'handler' },
  { mode: 'app-file', perm: 'handler' }
]

try {
  if (MODE === 'all') {
    for (const entry of MATRIX) {
      const result = await runMode(entry.mode, { perm: entry.perm, fakeMic: entry.fakeMic })
      console.log(`→ ${result.label} 退出码 ${result.code}`)
    }
  } else {
    const result = await runMode(MODE)
    console.log(`→ ${result.label} 退出码 ${result.code}`)
  }
  if (fs.existsSync(REPORTS)) {
    console.log('\n已生成的报告：')
    for (const name of fs.readdirSync(REPORTS).filter((n) => n.startsWith('latest-')).sort()) {
      console.log('  reports/' + name)
    }
  }
} finally {
  await cleanup()
}
