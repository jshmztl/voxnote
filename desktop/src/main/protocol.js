/* 主进程 · app:// 自定义协议
 * 打包后用 app:// 而不是 file:// 加载渲染层：file:// 在 Chromium 里属于非安全上下文，
 * getUserMedia / WebRTC / AudioWorklet 都会被禁用，TRTC 这类 RTC SDK 无法工作；
 * app:// 注册为 standard + secure 后是安全上下文，同时保留本地读取、无 CORS 限制。
 */
import { app, net, protocol } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const APP_SCHEME = 'app'
export const APP_ORIGIN = 'app://voxnote'

/* 必须在 app ready 之前调用 */
export function registerAppScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

function forbidden() {
  return new Response('forbidden', { status: 403 })
}

function notFound(pathname) {
  return new Response(`not found: ${pathname}`, { status: 404 })
}

function within(root, target) {
  return target === root || target.startsWith(root + (process.platform === 'win32' ? '\\' : '/'))
}

/* app://voxnote/<path> → out/renderer；
 * app://voxnote/poc/<path> → 仓库内 desktop/poc（仅开发态兼容性诊断页，不随包分发）。 */
export function serveAppProtocol() {
  const rendererDir = join(__dirname, '../renderer')
  const pocDir = join(app.getAppPath(), 'poc')

  protocol.handle(APP_SCHEME, (request) => {
    const url = new URL(request.url)
    let pathname = decodeURIComponent(url.pathname || '/')
    if (!pathname || pathname === '/') pathname = '/index.html'

    const isPoc = pathname === '/poc' || pathname.startsWith('/poc/')
    const root = isPoc ? pocDir : rendererDir
    const relative = isPoc ? pathname.replace(/^\/poc/, '') || '/index.html' : pathname
    const filePath = join(root, relative)

    if (!within(root, filePath)) return forbidden()
    if (!existsSync(filePath)) return notFound(pathname)

    return net.fetch(pathToFileURL(filePath).toString())
  })
}
