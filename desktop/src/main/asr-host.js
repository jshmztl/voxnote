/* 主进程 · 本地识别宿主进程（asr-host.exe）管理
 * 负责启动/停止 sidecar：exe 与 transcribe.cpp 运行时 DLL 随安装包分发（resources/asr-runtime），
 * 模型（Qwen3-ASR-0.6B GGUF）由用户导入到 userData/models/asr/qwen3-asr-0.6b；只加载与预热一次，
 * 之后通过 stdin/stdout 的 JSON 行协议发送 PCM、接收文本。stdout 只读协议，stderr 写日志文件。 */
import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export class AsrHost {
  constructor({ runtimeDir, modelPath, modelDir, logPath, device = 'auto' }) {
    this.runtimeDir = runtimeDir
    this.modelPath = modelPath || join(modelDir || '', 'Qwen3-ASR-0.6B-Q8_0.gguf')
    this.modelDir = modelDir || dirname(this.modelPath)
    this.exePath = join(runtimeDir, 'asr-host.exe')
    this.logPath = logPath
    this.device = device
    this.child = null
    this.ready = null
    this.alive = false
    this.buffer = ''
    this.stderrTail = ''
    this.pending = new Map()
    this.nextId = 1
    this.logStream = null
    this.onExit = null
  }

  /* 启动并等待 ready；onWarming 收到 GPU 预热进度 { step, total, seconds } */
  start(onWarming) {
    if (this.alive && this.ready) return Promise.resolve(this.ready)
    mkdirSync(this.modelDir, { recursive: true })
    if (this.logPath) {
      try {
        mkdirSync(join(this.logPath, '..'), { recursive: true })
        this.logStream = createWriteStream(this.logPath, { flags: 'w' })
      } catch {
        this.logStream = null
      }
    }
    this.buffer = ''
    this.stderrTail = ''
    const child = spawn(this.exePath, ['--model', this.modelPath, '--device', this.device], {
      cwd: this.runtimeDir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.child = child

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8')
      this.stderrTail = (this.stderrTail + text).slice(-6000)
      if (this.logStream) {
        try {
          this.logStream.write(text)
        } catch {
          /* 日志写失败不影响识别 */
        }
      }
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      this.buffer += chunk
      let index
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (!line) continue
        let message
        try {
          message = JSON.parse(line)
        } catch {
          continue
        }
        this.handleMessage(message, onWarming)
      }
    })

    return new Promise((resolvePromise, reject) => {
      let settled = false
      const finish = (err, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) {
          this.kill()
          reject(err)
        } else {
          resolvePromise(value)
        }
      }
      const timer = setTimeout(() => {
        finish(new Error(`识别引擎启动超时${this.stderrTail ? `（${this.lastStderrLine()}）` : ''}`))
      }, 180000)
      this._onReady = (info) => finish(null, info)
      this._onFail = (err) => finish(err)
      child.on('error', (err) => {
        this.alive = false
        if (this._onFail) this._onFail(new Error(`识别引擎启动失败：${err.message}`))
        this.rejectPending(new Error(`识别引擎启动失败：${err.message}`))
      })
      child.on('exit', (code) => {
        const wasReady = this.alive
        this.alive = false
        this.child = null
        if (this._onFail) this._onFail(new Error(`识别引擎已退出（${code}）${this.stderrTail ? `：${this.lastStderrLine()}` : ''}`))
        this.rejectPending(new Error('识别引擎已退出'))
        if (this.logStream) {
          try {
            this.logStream.end()
          } catch {
            /* 忽略 */
          }
          this.logStream = null
        }
        if (wasReady && this.onExit) this.onExit(code)
      })
    })
  }

  lastStderrLine() {
    const lines = this.stderrTail.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    return lines.length ? lines[lines.length - 1].slice(0, 200) : ''
  }

  handleMessage(message, onWarming) {
    if (!message || typeof message !== 'object') return
    if (message.type === 'ready') {
      this.alive = Boolean(message.ok)
      this.ready = message
      if (message.ok) {
        if (this._onReady) this._onReady(message)
      } else if (this._onFail) {
        this._onFail(new Error(message.error || '识别引擎初始化失败'))
      }
      this._onReady = null
      this._onFail = null
      return
    }
    if (message.type === 'warming') {
      if (onWarming) onWarming(message)
      return
    }
    if (message.id !== undefined && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id)
      this.pending.delete(message.id)
      entry.resolve(message)
    }
  }

  rejectPending(err) {
    for (const entry of this.pending.values()) entry.resolve({ ok: false, error: err.message })
    this.pending.clear()
  }

  /* 发送一条命令并等待同 id 的响应；sidecar 串行处理，调用方自行控制并发。
   * timeoutMs > 0 时超时返回 { ok:false, error:'识别超时' }，避免长时间卡住会后识别队列 */
  run(payload, { timeoutMs = 0 } = {}) {
    if (!this.alive || !this.child) return Promise.reject(new Error('识别引擎未就绪'))
    const id = this.nextId++
    return new Promise((resolvePromise) => {
      let timer = null
      const entry = {
        resolve: (message) => {
          if (timer) clearTimeout(timer)
          resolvePromise(message)
        }
      }
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (!this.pending.has(id)) return
          this.pending.delete(id)
          resolvePromise({ ok: false, error: '识别超时' })
        }, timeoutMs)
      }
      this.pending.set(id, entry)
      try {
        this.child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`)
      } catch (e) {
        this.pending.delete(id)
        entry.resolve({ ok: false, error: (e && e.message) || '写入识别引擎失败' })
      }
    })
  }

  kill() {
    if (!this.child) return
    const child = this.child
    try {
      child.stdin.write('{"cmd":"shutdown"}\n')
    } catch {
      /* 管道已关闭时忽略 */
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* 已退出 */
      }
    }, 600)
    child.once('exit', () => clearTimeout(timer))
  }

  async stop() {
    const child = this.child
    if (!child) {
      this.alive = false
      return
    }
    this.alive = false
    const exited = new Promise((resolvePromise) => {
      child.once('exit', () => resolvePromise())
    })
    try {
      child.stdin.write('{"cmd":"shutdown"}\n')
    } catch {
      /* 忽略 */
    }
    await Promise.race([exited, new Promise((resolvePromise) => setTimeout(resolvePromise, 700))])
    if (this.child) {
      try {
        this.child.kill()
      } catch {
        /* 已退出 */
      }
    }
    this.child = null
    this.rejectPending(new Error('识别引擎已停止'))
  }
}
