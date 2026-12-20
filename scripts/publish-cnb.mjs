/* 把安装包与 update.json 发布到腾讯 CNB 的公开仓库 Release（国内 CDN 直链）：
 *   https://cnb.cool/<repo>/-/releases/download/<tag>/<文件名>
 * 走 CNB OpenAPI 两阶段上传：POST asset-upload-url → PUT 预签名地址 → POST verify_url 确认。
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
 * 幂等：Release 已存在则 PATCH 标题/说明并置为最新；附件 overwrite=true 覆盖同名文件。 */
import { existsSync, readFileSync, statSync } from 'node:fs'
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

async function request(method, pathOrUrl, body) {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${API}${pathOrUrl}`
  const headers = { ...baseHeaders }
  let payload
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(url, { method, headers, body: payload })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${url.startsWith(API) ? url.slice(API.length) : url.split('?')[0]} -> HTTP ${res.status} ${text.slice(0, 300)}`)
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

async function uploadAsset(releaseId, filePath) {
  const name = basename(filePath)
  const size = statSync(filePath).size
  const info = await request('POST', `/${repo}/-/releases/${encodeURIComponent(releaseId)}/asset-upload-url`, {
    asset_name: name,
    size,
    overwrite: true
  })
  if (!info || !info.upload_url || !info.verify_url) throw new Error(`获取上传地址失败（${name}）`)
  const data = readFileSync(filePath)
  /* 预签名上传地址不能带 CNB 的 Authorization 头 */
  const put = await fetch(info.upload_url, {
    method: 'PUT',
    headers: { 'Content-Length': String(size) },
    body: data
  })
  if (!put.ok) throw new Error(`上传 ${name} 失败：HTTP ${put.status} ${(await put.text()).slice(0, 200)}`)
  await request('POST', info.verify_url)
  console.log(`已上传 ${name}（${size} 字节）`)
}

async function verifyDownload(filePath) {
  const name = basename(filePath)
  const url = `https://cnb.cool/${repo}/-/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`
  const res = await fetch(url, { redirect: 'follow', headers: { Range: 'bytes=0-1023' } })
  if (!res.ok || !res.body) throw new Error(`直链校验失败 ${name}：HTTP ${res.status}`)
  const reader = res.body.getReader()
  let bytes = 0
  while (bytes < 1024) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value ? value.length : 0
  }
  try {
    await reader.cancel()
  } catch {
    /* 忽略取消异常 */
  }
  if (bytes <= 0) throw new Error(`直链校验失败 ${name}：没有收到数据`)
  console.log(`直链可用：${url}（探测 ${bytes} 字节）`)
}

const release = await ensureRelease()
for (const file of [exePath, updateJsonPath]) await uploadAsset(release.id, file)
try {
  await verifyDownload(exePath)
  await verifyDownload(updateJsonPath)
} catch (err) {
  console.warn(`上传已完成，但直链探测未通过（可能 CDN 还没刷新，稍后重试即可）：${err.message}`)
}
console.log('CNB 发布完成')
