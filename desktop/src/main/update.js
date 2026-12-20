/* 检查更新：优先 GitHub Releases（公开仓库无需 API 鉴权，直接读最新 Release 的 update.json 资产），
 * GitHub 不可达或版本更旧时回退到自建接口服务的 /update.json。
 * 下载安装前仍由主进程按 update.json 里的 sha256 校验安装包，这里只负责找到「最新且可信的元数据」。 */
export const UPDATE_REPO = 'jshmztl/voxnote'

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

/* 同时请求 GitHub 与自建服务两个来源，取版本号最高者（版本相同优先 GitHub）。
 * fetchImpl / timeoutMs 可注入，便于不启动 Electron 做单元验证。 */
export async function resolveUpdate({ current, baseUrl = '', repo = UPDATE_REPO, fetchImpl = fetch, timeoutMs = 8000 }) {
  const base = String(baseUrl || '').replace(/\/$/, '')
  const sources = []
  if (/^[\w.-]+\/[\w.-]+$/.test(String(repo || ''))) {
    sources.push({
      name: 'github',
      updateUrl: `https://github.com/${repo}/releases/latest/download/update.json`,
      base: `https://github.com/${repo}/releases/latest/download`
    })
  }
  if (base) sources.push({ name: 'server', updateUrl: `${base}/update.json`, base })
  if (!sources.length) throw new Error('缺少更新服务地址')

  const settled = await Promise.all(
    sources.map(async (source) => {
      try {
        const res = await fetchImpl(`${source.updateUrl}?t=${Date.now()}`, {
          redirect: 'follow',
          headers: { Accept: 'application/json, text/plain, */*' },
          signal: AbortSignal.timeout(timeoutMs)
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const info = await res.json()
        return parseUpdateInfo(info, source.name, source.base)
      } catch (e) {
        return { error: `${source.name}: ${(e && e.message) || e}` }
      }
    })
  )

  const candidates = settled.filter((item) => !item.error)
  if (!candidates.length) {
    throw new Error(`更新信息读取失败（${settled.map((item) => item.error).join('；')}）`)
  }
  /* 取版本号最高者；sort 稳定，版本相同时保持 GitHub 在前 */
  candidates.sort((a, b) => compareVersions(b.version, a.version))
  const best = candidates[0]
  return {
    current,
    version: best.version,
    url: best.url,
    sha256: best.sha256,
    notes: best.notes,
    source: best.source,
    available: compareVersions(best.version, current) > 0
  }
}
