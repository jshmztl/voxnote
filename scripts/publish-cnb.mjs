/* 把安装包与 update.json 发布到腾讯 CNB 的公开仓库 Release（国内 CDN 直链）：
 *   https://cnb.cool/<repo>/-/releases/download/<tag>/<文件名>
 * 走 CNB OpenAPI 两阶段上传：POST asset-upload-url → PUT 预签名地址 → POST verify_url 确认。
 * 网络层用 node:https / node:http 而不是 fetch：上传 120MB+ 安装包时不受 undici 默认 5 分钟响应头超时限制，
 * 并且实时打印上传进度与速度，便于在 CI 日志里观察。
 *
 * 环境变量：
 *   CNB_TOKEN     必填，CNB 访问令牌（Authorization: Bearer）
 *   CNB_REPO      默认 jshmztl/voxnote（组织/仓库，公开仓库）
 *   TAG           必填，如 v0.1.11
 *   VERSION       如 0.1.11（缺省由 TAG 去掉 v 前缀）
 *   EXE           安装包路径（默认 desktop/release/VoxNote-<version>-x64-setup.exe）
 *   UPDATE_JSON   update.json 路径（默认 update.json）
 *   NOTES_FILE    可选，Release 正文文件；缺省用 update.json 里的 notes
 *   CNB_API_BASE  可选，默认 https://api.cnb.cool
 * 幂等：Release 已存在则 PATCH 标题/说明并置为最新；附件已存在且大小一致时跳过，否则 overwrite=true 覆盖同名文件
 *（FORCE_UPLOAD=1 可强制重传）。
 * 另外维护一个 tag 为 latest 的 Release（只放 update.json，约 1KB）：CNB 没有 GitHub 那种 latest 别名，
 * 客户端固定读 https://cnb.cool/<repo>/-/releases/download/latest/update.json 就能拿到最新版元数据。 */
import http from 'node:http'
import https from 'node:https'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'

const API = String(process.env.CNB_API_BASE || 'https://api.cnb.cool').replace(/\/+$/, '')
const token = String(process.env.CNB_TOKEN || '').trim()
const repo = String(process.env.CNB_REPO || 'jshmztl/voxnote').replace(/^\/+|\/+$/g, '')
const tag = String(process.env.TAG || '').trim()
const version = String(process.env.VERSION || tag.replace(/^v/, '')).trim()
if (!token) throw new Error('缺少环境变量 CNB_TOKEN')
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`CNB_REPO 格式应为「组织/仓库」：${repo}`)
if (!tag) throw new Error('缺少环境变量 TAG（如 v0.1.11）')
const updateJsonPath = String(process.env.UPDATE_JSON || 'update.json')
const exePath = String(process.env.EXE || `desktop/release/VoxNote-${version}-x64-setup.exe`)
for (const file of [exePath, updateJsonPath]) {
  if (!file || !existsSync(file)) throw new Error(`找不到要上传的文件：${file}`)
}

const baseHeaders = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.cnb.api+json',
  'User-Agent': 'voxnote-publish'
}

function rawRequest(method, url, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const mod = target.protocol === 'http:' ? http : https
    const req = mod.request(target, { method, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(0)
    if (body !== null) req.end(body)
    else req.end()
  })
}

async function request(method, pathOrUrl, body) {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${API}${pathOrUrl}`
  const headers = { ...baseHeaders }
  let payload = null
  if (body !== undefined) {
    payload = Buffer.from(JSON.stringify(body), 'utf8')
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = String(payload.length)
  }
  const res = await rawRequest(method, url, { headers, body: payload })
  const text = res.body.toString('utf8')
  if (res.status < 200 || res.status >= 300) throw new Error(`${method} ${url.startsWith(API) ? url.slice(API.length) : url.split('?')[0]} -> HTTP ${res.status} ${text.slice(0, 300)}`)
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function ensureRelease() {
  let release = null
  try {
    release = await request('GET', `/${repo}/-/releases/tags/${encodeURIComponent(tag)}`)
  } catch (err) {
    if (!/HTTP 404/.test(err.message)) throw err
  }
  const meta = JSON.parse(readFileSync(updateJsonPath, 'utf8'))
  let notes = String(process.env.RELEASE_NOTES || '').trim()
  if (!notes && process.env.NOTES_FILE && existsSync(process.env.NOTES_FILE)) notes = readFileSync(process.env.NOTES_FILE, 'utf8').trim()
  if (!notes) notes = String(meta.notes || '').trim()
  const title = `声笺 VoxNote ${tag}`
  if (release && release.id) {
    console.log(`CNB Release 已存在（${tag}，id=${release.id}），更新标题/说明并设为最新`)
    try {
      await request('PATCH', `/${repo}/-/releases/${encodeURIComponent(release.id)}`, { name: title, body: notes, make_latest: 'true' })
    } catch (err) {
      console.warn(`更新 CNB Release 信息失败（继续上传附件）：${err.message}`)
    }
    return release
  }
  console.log(`创建 CNB Release：${tag}`)
  release = await request('POST', `/${repo}/-/releases`, {
    tag_name: tag,
    name: title,
    body: notes,
    draft: false,
    prerelease: false,
    make_latest: 'true',
    target_commitish: tag
  })
  if (!release || !release.id) throw new Error('CNB 创建 Release 未返回 id')
  return release
}

/* 把本地文件流式 PUT 到预签名上传地址（不能带 CNB 的 Authorization 头），每 10 秒打印一次进度 */
function putFile(uploadUrl, filePath, size) {
  return new Promise((resolve, reject) => {
    const target = new URL(uploadUrl)
    const mod = target.protocol === 'http:' ? http : https
    const req = mod.request(target, { method: 'PUT', headers: { 'Content-Length': String(size), 'User-Agent': 'voxnote-publish' } }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        if ((res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300) resolve()
        else reject(new Error(`上传 ${basename(filePath)} 失败：HTTP ${res.statusCode} ${text.slice(0, 200)}`))
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(0)
    let sent = 0
    let lastAt = Date.now()
    let lastSent = 0
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => {
      sent += chunk.length
      const now = Date.now()
      if (now - lastAt >= 10000) {
        const speed = (sent - lastSent) / 1024 / ((now - lastAt) / 1000)
        console.log(`  ${basename(filePath)}：${(sent / 1048576).toFixed(1)} / ${(size / 1048576).toFixed(1)} MB（${speed.toFixed(0)} KB/s）`)
        lastAt = now
        lastSent = sent
      }
    })
    stream.on('error', reject)
    stream.pipe(req)
  })
}

async function uploadAsset(release, filePath) {
  const name = basename(filePath)
  const size = statSync(filePath).size
  const existing = (release.assets || []).find((item) => item && item.name === name)
  if (!process.env.FORCE_UPLOAD && existing && Number(existing.size_in_byte) === size) {
    console.log(`附件 ${name} 已存在且大小一致（${size} 字节），跳过上传`)
    return
  }
  const info = await request('POST', `/${repo}/-/releases/${encodeURIComponent(release.id)}/asset-upload-url`, {
    asset_name: name,
    size,
    overwrite: true
  })
  if (!info || !info.upload_url || !info.verify_url) throw new Error(`获取上传地址失败（${name}）`)
  console.log(`开始上传 ${name}（${(size / 1048576).toFixed(1)} MB）`)
  await putFile(info.upload_url, filePath, size)
  await request('POST', info.verify_url)
  console.log(`已上传 ${name}（${size} 字节）`)
}

/* 维护 tag 为 latest 的 Release：只携带 update.json，提供不随版本变化的固定元数据地址
 * https://cnb.cool/<repo>/-/releases/download/latest/update.json（前置条件：仓库里存在 git tag latest，由工作流推送） */
async function publishLatestMeta() {
  let rel = null
  try {
    rel = await request('GET', `/${repo}/-/releases/tags/latest`)
  } catch (err) {
    if (!/HTTP 404/.test(err.message)) throw err
  }
  const title = '最新版本（自动更新元数据）'
  const body = '此 Release 只用于提供稳定的最新版自动更新元数据 update.json，不随版本变化；安装包与完整说明见对应版本 Release。'
  if (rel && rel.id) {
    console.log(`CNB latest Release 已存在（id=${rel.id}），刷新说明`)
    try {
      await request('PATCH', `/${repo}/-/releases/${encodeURIComponent(rel.id)}`, { name: title, body, make_latest: 'false' })
    } catch (err) {
      console.warn(`更新 CNB latest Release 信息失败（继续上传元数据）：${err.message}`)
    }
  } else {
    console.log('创建 CNB Release：latest（只放 update.json）')
    rel = await request('POST', `/${repo}/-/releases`, {
      tag_name: 'latest',
      name: title,
      body,
      draft: false,
      prerelease: false,
      make_latest: 'false',
      target_commitish: 'latest'
    })
  }
  if (!rel || !rel.id) throw new Error('CNB latest Release 未返回 id')
  await uploadAsset(rel, updateJsonPath)
}

function getStream(url) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const mod = target.protocol === 'http:' ? http : https
    const req = mod.request(target, { method: 'GET', headers: { Range: 'bytes=0-1023', 'User-Agent': 'voxnote-publish' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode || 0) && res.headers.location) {
        res.resume()
        const next = new URL(res.headers.location, target).toString()
        resolve(getStream(next))
        return
      }
      resolve(res)
    })
    req.on('error', reject)
    req.setTimeout(0)
    req.end()
  })
}

async function verifyDownload(filePath, tagName = tag) {
  const name = basename(filePath)
  const url = `https://cnb.cool/${repo}/-/releases/download/${encodeURIComponent(tagName)}/${encodeURIComponent(name)}`
  const res = await getStream(url)
  const status = res.statusCode || 0
  if (status < 200 || status >= 300) {
    res.resume()
    throw new Error(`直链校验失败 ${name}：HTTP ${status}`)
  }
  let bytes = 0
  await new Promise((resolve) => {
    res.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes >= 1024) {
        res.destroy()
        resolve()
      }
    })
    res.on('end', resolve)
    res.on('error', () => resolve())
  })
  if (bytes <= 0) throw new Error(`直链校验失败 ${name}：没有收到数据`)
  console.log(`直链可用：${url}（探测 ${bytes} 字节）`)
}

const release = await ensureRelease()
for (const file of [exePath, updateJsonPath]) await uploadAsset(release, file)
let latestOk = true
try {
  await publishLatestMeta()
} catch (err) {
  latestOk = false
  console.warn(`发布 latest 元数据 Release 失败（版本 Release 已正常发布，客户端会回退其他更新源）：${err.message}`)
}
try {
  await verifyDownload(exePath)
  await verifyDownload(updateJsonPath)
  if (latestOk) await verifyDownload(updateJsonPath, 'latest')
} catch (err) {
  console.warn(`上传已完成，但直链探测未通过（可能 CDN 还没刷新，稍后重试即可）：${err.message}`)
}
console.log('CNB 发布完成')
