/* 检查更新：并发读取腾讯 CNB Release、GitHub Releases、Cloudflare 下载代理（dl.jshmztl.de5.net）与自建接口服务的 update.json，
 * 取版本号最高者（相同版本优先 CNB 国内 CDN，其次 GitHub）。
 * 下载走多源择优：CNB 探测成功时优先（302 到 asset.cnb.cool，Range 可用）；否则按测速选 GitHub 原地址 / GitHub 规范地址 / Cloudflare 代理
 *（不再使用 ECS 做安装包镜像）。
 * 下载安装前仍由主进程按 update.json 里的 sha256 校验安装包，这里只负责找到「最新且可信的元数据」。 */
export const UPDATE_REPO = 'jshmztl/voxnote'
/* 腾讯 CNB 公开仓库（附件直链 https://cnb.cool/<repo>/-/releases/download/<tag|latest>/<文件>），可用 VOXNOTE_UPDATE_CNB 覆盖 */
export const UPDATE_CNB_REPO = 'jshmztl/voxnote'
export const UPDATE_CNB_HOST = 'cnb.cool'
/* Cloudflare Worker 下载代理（代码见 cloudflare/voxnote-cdn），可用 VOXNOTE_UPDATE_CDN 覆盖 */
export const UPDATE_CDN_BASE = 'https://dl.jshmztl.de5.net'

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/

/* CNB 仓库的 Release 下载入口：https://cnb.cool/<repo>/-/releases/download（后面接 /<tag|latest>/<文件>） */
function cnbDownloadBase(cnbRepo) {
  return `https://${UPDATE_CNB_HOST}/${cnbRepo}/-/releases/download`
}

/* 语义化版本比较：a>b 返回正数，相等返回 0 */
export function compareVersions(a, b) {
  const left = String(a || '').split('.').map((n) => Number(n) || 0)
  const right = String(b || '').split('.').map((n) => Number(n) || 0)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0)
    if (diff) return diff
  }
  return 0
}

/* 单个来源的 update.json → 统一结构；缺版本号或安装包地址时抛错 */
function parseUpdateInfo(info, source, base) {
  const version = String((info && info.version) || '').trim()
  if (!version) throw new Error('更新信息缺少版本号')
  const rawUrl = String((info && info.url) || '').trim()
  if (!rawUrl) throw new Error('更新信息缺少安装包地址')
  const url = /^https?:/i.test(rawUrl) ? rawUrl : `${base}/${rawUrl.replace(/^\//, '')}`
  const rawSha = String((info && info.sha256) || '').trim().toLowerCase()
  const sha256 = /^[0-9a-f]{64}$/.test(rawSha) ? rawSha : ''
  return { version, url, sha256, notes: String((info && info.notes) || ''), source }
}

/* 候选下载地址：主地址 + CNB 规范地址（按版本拼）+ GitHub 规范地址（按版本拼）+ Cloudflare 代理
 * （${cdnBase}/${repo}/releases/download/v${version}/<文件>，由 Worker 透传到 GitHub）。
 * 即使 update.json 来自 GitHub / Cloudflare / 自建服务，也会补上 CNB 地址，保证能走国内 CDN。
 * 下载端择优并最终按 update.json 的 sha256 校验，镜像只影响速度、不影响完整性。 */
export function buildDownloadCandidates({ url, version, repo = UPDATE_REPO, cdnBase = '', cnbRepo = UPDATE_CNB_REPO }) {
  const list = []
  const push = (value) => {
    if (value && !list.includes(value)) list.push(value)
  }
  push(url)
  let fileName = ''
  try {
    fileName = decodeURIComponent(new URL(url).pathname.split('/').pop() || '')
  } catch {
    /* 地址异常时只保留主地址 */
  }
  if (!fileName) return list
  const repoOk = REPO_PATTERN.test(String(repo || ''))
  const cnbOk = REPO_PATTERN.test(String(cnbRepo || ''))
  if (version && cnbOk) {
    push(`${cnbDownloadBase(cnbRepo)}/v${version}/${encodeURIComponent(fileName)}`)
  }
  if (version && repoOk) {
    push(`https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(fileName)}`)
  }
  const cdn = String(cdnBase || '').replace(/\/$/, '')
  if (cdn && version && repoOk) {
    push(`${cdn}/${repo}/releases/download/v${version}/${encodeURIComponent(fileName)}`)
  }
  return list
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/* 多源择优：对每个候选发一个小 Range 请求（默认 256 KB）比较吞吐。
 * CNB（preferredHosts，默认 cnb.cool）探测成功时直接排在最前（多个 CNB 候选之间仍按速度）；
 * 其余候选按速度从高到低，探测失败的排在最后（按已收到字节数、原顺序回退），保证总有源可试；下载结果仍以 sha256 为准。 */
export async function rankDownloadCandidates(
  candidates,
  { fetchImpl = fetch, probeBytes = 256 * 1024, timeoutMs = 3500, preferredHosts = [UPDATE_CNB_HOST] } = {}
) {
  const results = await Promise.all(
    candidates.map(async (url, index) => {
      const started = Date.now()
      let bytes = 0
      try {
        const res = await fetchImpl(url, {
          redirect: 'follow',
          headers: { Range: `bytes=0-${probeBytes - 1}` },
          signal: AbortSignal.timeout(timeoutMs)
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader()
          while (bytes < probeBytes) {
            const { done, value } = await reader.read()
            if (done) break
            bytes += value ? value.length : 0
          }
          try { await reader.cancel() } catch { /* 忽略取消异常 */ }
        }
        const speed = bytes / Math.max(1, Date.now() - started)
        return { url, index, ok: bytes > 0, speed, bytes }
      } catch {
        return { url, index, ok: false, speed: -1, bytes }
      }
    })
  )
  const sorted = results.sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1
    if (a.ok) return b.speed - a.speed || a.index - b.index
    return b.bytes - a.bytes || a.index - b.index
  })
  const preferred = new Set((preferredHosts || []).map((host) => String(host || '').toLowerCase()).filter(Boolean))
  const isPreferred = (item) => item.ok && preferred.has(hostOf(item.url))
  const first = sorted.filter(isPreferred)
  if (!first.length) return sorted.map((item) => item.url)
  return [...first, ...sorted.filter((item) => !isPreferred(item))].map((item) => item.url)
}

/* 同时请求 CNB / GitHub / Cloudflare 代理 / 自建服务四个来源，取版本号最高者（版本相同优先 CNB，其次 GitHub）。
 * fetchImpl / timeoutMs 可注入，便于不启动 Electron 做单元验证。 */
export async function resolveUpdate({
  current,
  baseUrl = '',
  repo = UPDATE_REPO,
  cdnBase = UPDATE_CDN_BASE,
  cnbRepo = UPDATE_CNB_REPO,
  fetchImpl = fetch,
  timeoutMs = 8000,
  onProgress = null
}) {
  const base = String(baseUrl || '').replace(/\/$/, '')
  const cdn = String(cdnBase || '').replace(/\/$/, '')
  const cnb = String(cnbRepo || '').replace(/^\/+|\/+$/g, '')
  const sources = []
  /* 来源顺序即同版本时的优先级：CNB → GitHub → Cloudflare 代理 → 自建服务 */
  if (REPO_PATTERN.test(cnb)) {
    sources.push({
      name: 'cnb',
      updateUrl: `${cnbDownloadBase(cnb)}/latest/update.json`,
      base: `${cnbDownloadBase(cnb)}/latest`
    })
  }
  if (REPO_PATTERN.test(String(repo || ''))) {
    sources.push({
      name: 'github',
      updateUrl: `https://github.com/${repo}/releases/latest/download/update.json`,
      base: `https://github.com/${repo}/releases/latest/download`
    })
  }
  if (/^https?:\/\//i.test(cdn)) {
    sources.push({ name: 'cdn', updateUrl: `${cdn}/update.json`, base: cdn })
  }
  if (base) sources.push({ name: 'server', updateUrl: `${base}/update.json`, base })
  if (!sources.length) throw new Error('缺少更新服务地址')

  let doneCount = 0
  const settled = await Promise.all(
    sources.map(async (source) => {
      let item
      try {
        const res = await fetchImpl(`${source.updateUrl}?t=${Date.now()}`, {
          redirect: 'follow',
          headers: { Accept: 'application/json, text/plain, */*' },
          signal: AbortSignal.timeout(timeoutMs)
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const info = await res.json()
        item = parseUpdateInfo(info, source.name, source.base)
      } catch (e) {
        item = { error: `${source.name}: ${(e && e.message) || e}` }
      }
      doneCount += 1
      if (typeof onProgress === 'function') {
        try {
          onProgress({ source: source.name, ok: !item.error, done: doneCount, total: sources.length })
        } catch {
          /* 进度回调异常不影响检查结果 */
        }
      }
      return item
    })
  )

  const candidates = settled.filter((item) => !item.error)
  if (!candidates.length) {
    throw new Error(`更新信息读取失败（${settled.map((item) => item.error).join('；')}）`)
  }
  /* 取版本号最高者；sort 稳定，版本相同时保持 sources 顺序（CNB 在前） */
  candidates.sort((a, b) => compareVersions(b.version, a.version))
  const best = candidates[0]
  return {
    current,
    version: best.version,
    url: best.url,
    sha256: best.sha256,
    notes: best.notes,
    source: best.source,
    /* 安装包的多源候选（主地址 / CNB 规范地址 / GitHub 规范地址 / Cloudflare 代理），由 update:install 择优 */
    mirrors: buildDownloadCandidates({ url: best.url, version: best.version, repo, cdnBase: cdn, cnbRepo: cnb }),
    available: compareVersions(best.version, current) > 0
  }
}
