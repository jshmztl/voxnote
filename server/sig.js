/* TRTC 服务端签名（官方 TLS v2，与 tls-sig-api-v2 的 genSig 行为一致）
 * SecretKey 只允许留在服务端：客户端拿 SDKAppID + 现签的 UserSig 即可入会。
 */
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

export function genUserSig({ sdkAppId, secretKey, userId, expireSec = 3600 }) {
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

/* 凭据来源：环境变量优先，其次仓库根目录的 trtc.md（本地文件，已 gitignore） */
export function readTrtcConfig() {
  const envAppId = Number(process.env.TRTC_SDK_APP_ID || 0)
  const envKey = process.env.TRTC_SECRET_KEY || ''
  if (envAppId > 0 && envKey) {
    return { sdkAppId: envAppId, secretKey: envKey }
  }

  const file = join(REPO_ROOT, 'trtc.md')
  if (!existsSync(file)) return null
  const text = readFileSync(file, 'utf8')
  const sdkAppId = Number((text.match(/SDKAppID\s*[:：]?\s*(\d+)/i) || [])[1] || 0)
  const secretKey = ((text.match(/SDKSecretKey\s*[:：]?\s*([0-9a-z]+)/i) || [])[1] || '').trim()
  if (!sdkAppId || !secretKey) return null
  return { sdkAppId, secretKey }
}
