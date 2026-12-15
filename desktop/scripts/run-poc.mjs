/* 启动桌面工程里的兼容性诊断页（app:// + TRTC UMD 直载）。
 * 用法：npm run poc
 *   --user <userId>   入会 userId（默认 poc_user_1）；双开验证双端互通时用不同值
 *   --room <roomId>   入会房间号（默认 12345）；双开时保持一致
 *   --stay <ms>       入会后驻留时长（默认 15000），双端互通建议 30000 以上
 *   --report <path>   把诊断报告写成 JSON（默认只在页面与日志里展示）
 * 凭据来源（按优先级，均只经环境变量传给主进程，不落盘、不进仓库）：
 *   1. VOXNOTE_TRTC_SDK_APP_ID + VOXNOTE_TRTC_USER_SIG（自行签好时直接给）
 *   2. VOXNOTE_TRTC_SDK_APP_ID + VOXNOTE_TRTC_SECRET_KEY（本地现签 UserSig）
 *   3. 仓库根目录 trtc.md（已 gitignore，仅开发调试用）
 * 额外参数会原样透传给 Electron，例如 --no-sandbox / --disable-gpu。
 */
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import electronPath from 'electron'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO_ROOT = dirname(ROOT)

const rawArgs = process.argv.slice(2)
const passThrough = []
const overrides = {}

for (let i = 0; i < rawArgs.length; i += 1) {
  const flag = rawArgs[i]
  if (flag === '--user' || flag === '--room' || flag === '--report' || flag === '--stay') {
    overrides[flag.slice(2)] = rawArgs[i + 1] || ''
    i += 1
    continue
  }
  passThrough.push(flag)
}

/* 官方 TLS 签名 v2（与 tls-sig-api-v2 的 genSig 一致）：
 * 1) 对 "TLS.identifier/...\n" 形式的签名内容做 HMAC-SHA256，结果 Base64；
 * 2) 把 sig 拼进 JSON，deflate 压缩后 Base64，再转成 base64url（+→* /→- =→_） */
function genUserSig({ sdkAppId, secretKey, userId, expireSec = 3600 }) {
  const time = Math.floor(Date.now() / 1000)
  const content = [
    `TLS.identifier:${userId}`,
    `TLS.sdkappid:${sdkAppId}`,
    `TLS.time:${time}`,
    `TLS.expire:${expireSec}`,
    ''
  ].join('\n')
  const sig = createHmac('sha256', secretKey).update(content).digest('base64')
  const sigDoc = {
    'TLS.ver': '2.0',
    'TLS.identifier': userId,
    'TLS.sdkappid': sdkAppId,
    'TLS.time': time,
    'TLS.expire': expireSec,
    'TLS.sig': sig
  }
  return deflateSync(Buffer.from(JSON.stringify(sigDoc)))
    .toString('base64')
    .replace(/\+/g, '*')
    .replace(/\//g, '-')
    .replace(/=/g, '_')
}

function parseCredentialsFile(file) {
  const text = readFileSync(file, 'utf8')
  const appId = Number((text.match(/SDKAppID\s*[:：]?\s*(\d+)/i) || [])[1] || 0)
  const secretKey = ((text.match(/SDKSecretKey\s*[:：]?\s*([0-9a-z]+)/i) || [])[1] || '').trim()
  return { appId, secretKey }
}

function resolveCredentials(userId) {
  const envAppId = Number(process.env.VOXNOTE_TRTC_SDK_APP_ID || 0)
  if (envAppId > 0 && process.env.VOXNOTE_TRTC_USER_SIG) {
    return { sdkAppId: envAppId, userSig: process.env.VOXNOTE_TRTC_USER_SIG, from: 'env:UserSig' }
  }
  if (envAppId > 0 && process.env.VOXNOTE_TRTC_SECRET_KEY) {
    return {
      sdkAppId: envAppId,
      userSig: genUserSig({ sdkAppId: envAppId, secretKey: process.env.VOXNOTE_TRTC_SECRET_KEY, userId }),
      from: 'env:SecretKey'
    }
  }
  const file = [join(REPO_ROOT, 'trtc.md'), join(ROOT, 'trtc.md')].find((path) => existsSync(path))
  if (!file) return null
  const { appId, secretKey } = parseCredentialsFile(file)
  if (!appId || !secretKey) return null
  return {
    sdkAppId: appId,
    userSig: genUserSig({ sdkAppId: appId, secretKey, userId }),
    from: file
  }
}

const userId = overrides.user || process.env.VOXNOTE_POC_USER || 'poc_user_1'
const roomId = Number(overrides.room || process.env.VOXNOTE_POC_ROOM || 12345)

/* 凭据只透传 SDKAppID 与 UserSig，SecretKey 不进入 Electron 进程 */
const cred = resolveCredentials(userId)
const env = Object.assign({}, process.env, {
  VOXNOTE_POC: '1',
  VOXNOTE_POC_USER: userId,
  VOXNOTE_POC_ROOM: String(roomId),
  VOXNOTE_POC_STAY_MS: overrides.stay || process.env.VOXNOTE_POC_STAY_MS || '15000',
  VOXNOTE_POC_REPORT: overrides.report || process.env.VOXNOTE_POC_REPORT || '',
  VOXNOTE_TRTC_SDK_APP_ID: cred ? String(cred.sdkAppId) : '',
  VOXNOTE_TRTC_USER_SIG: cred ? cred.userSig : ''
})

if (cred) {
  console.log(`[poc] 凭据来源 ${cred.from} · SDKAppID=${cred.sdkAppId} · userId=${userId} · roomId=${roomId}`)
} else {
  console.log('[poc] 未找到可用凭据，入会相关诊断项将标记 BLOCKED')
}

// 双开时两个窗口都要跑诊断，--user 只影响当前实例；其余参数（如 --no-sandbox）原样透传给 Electron
const child = spawn(electronPath, [...passThrough, '.'], {
  cwd: ROOT,
  stdio: 'inherit',
  env
})

child.on('exit', (code) => process.exit(code === null ? 0 : code))
