/* 声笺 VoxNote · 下载代理 Worker（Cloudflare）
 * 目的：国内直连 GitHub Release 很慢时，走 Cloudflare 边缘节点代理下载安装包。
 * 只代理本仓库的 Release 下载路径，不做开放代理：
 *   GET/HEAD /update.json
 *     读取 GitHub 最新 Release 的 update.json，并把 url 改写成经本代理的地址
 *   GET/HEAD /jshmztl/voxnote/releases/download/<tag>/<file>
 *     透传 Range / If-Range / If-None-Match 到 GitHub，返回 200/206/304/416 与流式响应体
 * 安全：安装包实际内容仍由桌面端按 update.json 里的 sha256 校验，代理只影响下载速度。
 */
const REPO = 'jshmztl/voxnote'
const REPO_PREFIX = `/${REPO}/releases/`
const PASS_THROUGH_REQUEST = ['range', 'if-range', 'if-none-match', 'if-modified-since']
const PASS_THROUGH_RESPONSE = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']

function jsonResponse(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      ...extra
    }
  })
}

async function handleUpdateJson(request, origin) {
  const upstream = await fetch(`https://github.com/${REPO}/releases/latest/download/update.json?t=${Date.now()}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'voxnote-cdn' }
  })
  if (!upstream.ok) return jsonResponse({ error: `upstream HTTP ${upstream.status}` }, upstream.status === 404 ? 404 : 502)
  let info
  try {
    info = await upstream.json()
  } catch {
    return jsonResponse({ error: 'invalid upstream update.json' }, 502)
  }
  const version = String(info.version || '')
  if (!version) return jsonResponse({ error: 'upstream update.json missing version' }, 502)
  const fileName = `VoxNote-${version}-x64-setup.exe`
  const proxied = { ...info, url: `${origin}/${REPO}/releases/download/v${version}/${fileName}` }
  return jsonResponse(proxied, 200, { 'x-voxnote-proxy': '1' })
}

export default {
  async fetch(request) {
    try {
      const url = new URL(request.url)
      if (url.pathname === '/update.json') {
        if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 })
        return await handleUpdateJson(request, url.origin)
      }
      /* 只放行本仓库的 Release 下载路径（含 latest 别名） */
      if (!url.pathname.startsWith(REPO_PREFIX) || !url.pathname.includes('/releases/')) {
        return new Response('Not Found', { status: 404 })
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 })

      const headers = new Headers({ 'User-Agent': 'voxnote-cdn' })
      for (const name of PASS_THROUGH_REQUEST) {
        const value = request.headers.get(name)
        if (value) headers.set(name, value)
      }
      const upstream = await fetch(`https://github.com${url.pathname}${url.search}`, {
        method: request.method,
        headers,
        redirect: 'follow'
      })

      const out = new Headers({ 'x-voxnote-proxy': '1', 'Access-Control-Allow-Origin': '*' })
      for (const name of PASS_THROUGH_RESPONSE) {
        const value = upstream.headers.get(name)
        if (value) out.set(name, value)
      }
      if (upstream.ok || upstream.status === 304 || upstream.status === 416) {
        out.set('Cache-Control', 'public, max-age=3600')
      }
      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        headers: out
      })
    } catch (e) {
      return new Response(`voxnote-cdn error: ${(e && e.message) || e}`, { status: 502 })
    }
  }
}
