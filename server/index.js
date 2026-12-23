/* 声笺 · 接口服务（Node 内置模块 + node:sqlite）
 * 启动：node index.js   端口：process.env.PORT || 8787   数据库：VOXNOTE_DB 或同目录 voxnote.db
 */
import http from 'node:http'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { buildMeetingDetail, trtcIdForUser } from './detail.js'
import { buildSrt, buildAss, buildTxt, buildMarkdown, groupBySpeaker } from './exporters.js'
import { eventFrame, publish, subscribe } from './events.js'
import {
  addAgendaActual,
  addMeetingMember,
  advanceAssetChunk,
  appendAssetChunk,
  claimAsrTrack,
  countAssets,
  countSubtitles,
  createAsrJob,
  deleteMeeting,
  deleteSegmentsByAsset,
  effectiveSegmentText,
  findAsset,
  findAssetByPart,
  findExport,
  findLiveMeetingForUser,
  findMeetingByCode,
  findSegment,
  finishAsrTrack,
  getAsrJob,
  getCurrentMeeting,
  getExportContent,
  getLatestAsrJob,
  getMeeting,
  getMemberConsent,
  getMemberMuted,
  getMinutes,
  getTranslations,
  getUserRetention,
  insertAsset,
  insertExport,
  insertMeeting,
  insertSegments,
  insertSubtitle,
  insertTrackEvent,
  listAgenda,
  listAssetPaths,
  listAssets,
  listChapters,
  listExports,
  listLiveMeetings,
  listMeetingNos,
  listMeetingsForUser,
  listParticipants,
  listRetentionCandidates,
  listSegments,
  listSegmentRevisions,
  listSubtitles,
  listTrackEvents,
  purgeMeetingData,
  replaceAgenda,
  replaceChapters,
  saveMinutes,
  saveTranslation,
  searchSegmentsForUser,
  setAllMembersMuted,
  setCurrentMeeting,
  setMemberConsent,
  setMemberMuted,
  setUserRetention,
  updateAsrProgress,
  updateMeeting,
  updateSegment
} from './db.js'
import { aiConfig, buildAiSource, generateChapters, generateMinutes, segmentText, translateSegments } from './ai.js'
import { changePassword, login, register, updateProfile, userFromToken } from './auth.js'
import { blocked, consume, hit, reset, retryText } from './limiter.js'
import { genUserSig, readTrtcConfig } from './sig.js'
import { newMeetingNo, parseJoinCode } from './meetingNo.js'

const PORT = Number(process.env.PORT) || 8787

/* 结构化运行日志：统一输出到 stdout/stderr，换行 JSON，方便 journalctl / grep 按 event、meetingId 排查。
 * 只记录排障元数据（用户 ID、会议 ID、角色、耗时、错误原因等），不记录密码、token、字幕正文与录音内容。 */
function logEvent(level, event, fields = {}) {
  try {
    const entry = { ts: new Date().toISOString(), level, event, pid: process.pid, ...fields }
    const line = `[voxnote-log] ${JSON.stringify(entry)}`
    if (level === 'error') console.error(line)
    else console.log(line)
  } catch (e) {
    /* 日志序列化失败不影响请求处理 */
  }
}

const ACCESS_QUERY_KEYS = [
  'part',
  'seq',
  'pid',
  'silent',
  'offsetMs',
  'durationMs',
  'startedAtMs',
  'assetId',
  'lang',
  'after',
  'format'
]

function safeQueryOf(url) {
  const picked = {}
  ACCESS_QUERY_KEYS.forEach((key) => {
    const value = url.searchParams.get(key)
    if (value !== null) picked[key] = String(value).slice(0, 80)
  })
  return Object.keys(picked).length ? picked : null
}

/* 账号接口的频率限制：登录按失败次数算，注册按尝试次数算 */
const LOGIN_MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS) || 5
const LOGIN_WINDOW_MS = Number(process.env.LOGIN_WINDOW_MS) || 15 * 60 * 1000
const REGISTER_MAX_ATTEMPTS = Number(process.env.REGISTER_MAX_ATTEMPTS) || 3
const REGISTER_WINDOW_MS = Number(process.env.REGISTER_WINDOW_MS) || 60 * 60 * 1000
/* 修改密码：当前密码连续输错 5 次后短时限制，避免拿到令牌后暴力猜旧密码 */
const PASSWORD_MAX_FAILS = Number(process.env.PASSWORD_MAX_FAILS) || 5
const PASSWORD_WINDOW_MS = Number(process.env.PASSWORD_WINDOW_MS) || 15 * 60 * 1000

/* 字幕写入限制：一次批量上限与单条字数，避免客户端误传超大请求 */
const MAX_SUBTITLE_BATCH = Number(process.env.SUBTITLE_MAX_BATCH) || 50
const MAX_SUBTITLE_TEXT = Number(process.env.SUBTITLE_MAX_TEXT) || 500
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES) || 256 * 1024
/* 个人资料携带头像 data URL，请求体上限比普通 JSON 略宽 */
const PROFILE_BODY_BYTES = Math.max(MAX_BODY_BYTES, 320 * 1024)
/* 单场人数上限（含主持人）与邀请链接有效期 */
const MAX_MEETING_MEMBERS = Number(process.env.MAX_MEETING_MEMBERS) || 10

/* 会后识别结果：一次写入的片段上限、单段文本长度 */
const MAX_SEGMENT_BATCH = Number(process.env.SEGMENT_MAX_BATCH) || 500
const MAX_SEGMENT_TEXT = Number(process.env.SEGMENT_MAX_TEXT) || 1000

/* 导出文件默认保留 7 天，客户端可在 1~30 天内调整，过期后拒绝下载 */
const EXPORT_TTL_DAYS = Number(process.env.EXPORT_TTL_DAYS) || 7
const EXPORT_TTL_MAX_DAYS = Number(process.env.EXPORT_TTL_MAX_DAYS) || 30
/* PNG 由客户端 Canvas 渲染后以 dataURL 回传，服务端只做上限校验与落库 */
const MAX_PNG_BYTES = Number(process.env.EXPORT_PNG_MAX_BYTES) || 8 * 1024 * 1024

/* 录音资产：单段上限 300 MB（约 20 小时 32 kbps），落盘目录默认在数据库同级的 uploads/ */
const MAX_ASSET_BYTES = Number(process.env.ASSET_MAX_BYTES) || 300 * 1024 * 1024
const UPLOAD_DIR = resolve(process.env.VOXNOTE_UPLOAD_DIR || join(process.cwd(), 'uploads'))
/* 网页版静态资源目录：存在时由同一端口托管前端，邀请链接才能直接打开 */
const PUBLIC_DIR = resolve(process.env.VOXNOTE_PUBLIC_DIR || join(process.cwd(), 'public'))

/* 直连部署，只认 socket 地址；带 X-Forwarded-For 反而可被伪造绕过 */
function clientIp(req) {
  const ip = (req.socket && req.socket.remoteAddress) || 'unknown'
  return ip.replace(/^::ffff:/, '')
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS'
}

/* 固定安全响应头：禁内容嗅探、禁被内嵌、不发 Referer */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer'
}

/* 全局限流：按客户端 IP 与请求类型分桶（单实例内存计数，重启清零）
 * 读接口 240/分钟、写接口 60/分钟、录音回放 120/分钟、安装包 20/小时
 * 录音分片上传、实时字幕事件、会后识别回执属于会议期间的高频写入，单独分桶计数，
 * 否则字幕草稿等请求会把普通写接口的 60 次/分钟额度耗尽，导致录音分片被 429 拒收、音轨被截断 */
const RATE_READ = Number(process.env.RATE_READ_MAX) || 240
const RATE_WRITE = Number(process.env.RATE_WRITE_MAX) || 60
const RATE_MEDIA = Number(process.env.RATE_MEDIA_MAX) || 120
const RATE_ASSET = Number(process.env.RATE_ASSET_MAX) || 600
const RATE_CAPTION = Number(process.env.RATE_CAPTION_MAX) || 600
const RATE_ASR = Number(process.env.RATE_ASR_MAX) || 240
/* 安装包下载按小时限流：20 次/小时在多人共用出口 IP 或反复重试时太紧，放宽到 120 次/小时 */
const RATE_UPDATE = Number(process.env.RATE_UPDATE_MAX) || 120
const RATE_WINDOW_MS = 60 * 1000
const RATE_UPDATE_WINDOW_MS = 60 * 60 * 1000
/* 登录失败：同一账号 5 次、同一 IP 累计 20 次，防止换账号撞库 */
const LOGIN_IP_MAX_FAILS = Number(process.env.LOGIN_IP_MAX_FAILS) || 20

function pad(value) {
  return String(value).padStart(2, '0')
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...CORS_HEADERS,
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  })
  res.end(body)
}

function sendOk(res, data) {
  sendJson(res, 200, { code: 0, data })
}

function sendError(res, status, code, message) {
  sendJson(res, status, { code, message })
}

/* 录音资产上传：请求体是原始二进制，直接落盘；超限或中断立即断开并删掉半截文件。
 * flags='a' 表示这是同一路音轨的后续分片，追加到已有文件末尾 */
function saveUpload(req, filePath, limit, flags = 'w') {
  return new Promise((resolvePromise, reject) => {
    const out = createWriteStream(filePath, { flags })
    let size = 0
    let settled = false

    const fail = (err) => {
      if (settled) return
      settled = true
      out.destroy()
      reject(err)
    }

    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        fail(new Error(`单个录音文件不能超过 ${Math.round(limit / 1024 / 1024)} MB`))
        req.destroy()
        return
      }
      out.write(chunk)
    })
    req.on('aborted', () => fail(new Error('上传中断')))
    req.on('error', fail)
    out.on('error', fail)
    req.on('end', () => {
      if (settled) return
      out.end(() => {
        settled = true
        resolvePromise(size)
      })
    })
  })
}

/* 重复分片：不落盘，但要把请求体读完，否则客户端会看到连接被重置 */
function drainBody(req) {
  return new Promise((resolvePromise) => {
    req.on('data', () => {})
    req.on('end', resolvePromise)
    req.on('error', resolvePromise)
    req.on('aborted', resolvePromise)
    req.resume()
  })
}

/* ---------- 音频导出格式转换：WebM(Opus) → MP4(AAC) / MKV(Opus 无损封装)
 * ffmpeg 路径用 FFMPEG_PATH 指定（默认取 PATH 里的 ffmpeg）；转换结果按「资产 id + 大小 + 修改时间」
 * 缓存在会议上传目录的 converted/ 下，同一文件重复下载不再重复转换，会议删除 / 过期清理时一并删掉 */
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg'
const AUDIO_FORMATS = {
  webm: { ext: 'webm', mime: 'audio/webm' },
  mp4: { ext: 'mp4', mime: 'audio/mp4' },
  mkv: { ext: 'mkv', mime: 'video/x-matroska' }
}
const convertJobs = new Map()

function runFfmpeg(args) {
  return new Promise((resolvePromise, reject) => {
    let stderr = ''
    let child
    try {
      child = spawn(FFMPEG_BIN, args, { windowsHide: true })
    } catch (err) {
      reject(err)
      return
    }
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => reject(err))
    child.on('close', (code) => {
      if (code === 0) resolvePromise()
      else reject(new Error((stderr || `ffmpeg 退出码 ${code}`).trim().slice(-300)))
    })
  })
}

async function ensureConvertedAsset(asset, format) {
  const spec = AUDIO_FORMATS[format]
  if (!spec || format === 'webm') {
    return { path: asset.filePath, mime: asset.mime || 'audio/webm', size: asset.sizeBytes || 0, ext: 'webm' }
  }
  const info = await stat(asset.filePath)
  const dir = join(UPLOAD_DIR, asset.meetingId, 'converted')
  const target = join(dir, `${asset.id}_${info.size}_${Math.round(info.mtimeMs)}.${spec.ext}`)
  try {
    const cached = await stat(target)
    if (cached.size > 0) return { path: target, mime: spec.mime, size: cached.size, ext: spec.ext }
  } catch (e) {
    /* 还没转换过 */
  }
  if (!convertJobs.has(target)) {
    const job = (async () => {
      await mkdir(dir, { recursive: true })
      const tmp = `${target}.part`
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', asset.filePath, '-vn', '-map', '0:a:0']
      if (format === 'mkv') {
        /* MKV 直接无损复用 Opus 码流，不重新编码 */
        args.push('-c:a', 'copy', '-f', 'matroska', tmp)
      } else {
        /* MP4 转成 AAC：Windows 自带播放器、手机、微信、剪辑软件都能直接打开 */
        args.push('-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4', tmp)
      }
      try {
        await runFfmpeg(args)
        const out = await stat(tmp)
        if (!out.size) throw new Error('转换结果为空')
        await rename(tmp, target)
      } catch (err) {
        await unlink(tmp).catch(() => {})
        throw err
      }
    })()
    convertJobs.set(target, job)
    job.then(
      () => convertJobs.delete(target),
      () => convertJobs.delete(target)
    )
  }
  await convertJobs.get(target)
  const out = await stat(target)
  return { path: target, mime: spec.mime, size: out.size, ext: spec.ext }
}

/* ---------- 多音轨合并导出：把全部参会者音轨放进同一个 MP4 / MKV ----------
 * 剪辑软件（PR 等）一次导入就能拿到所有人的独立音轨：
 * - 每位参会者一条单声道 48 kHz 音轨；同一人多段（断线重连 / 换设备）按时间轴拼成一条
 * - 以最早开始的音轨为零点，其余按 offsetMs 对齐；开头、中间缺口与结尾都补静音，所有音轨严格等长
 * - MP4 / MKV 统一编码为 AAC（合并场景无法做 Opus 无损复用，AAC 兼容性最好）
 * - 结果按「资产清单 + 格式」哈希缓存在 converted/ 下，重复下载不再重新编码 */
const MIX_FORMATS = {
  mp4: { ext: 'mp4', mime: 'audio/mp4' },
  mkv: { ext: 'mkv', mime: 'video/x-matroska' }
}
const MIX_VERSION = 1

async function collectAudioMix(meeting) {
  const rows = listAssets(meeting.id)
  const assets = []
  for (const row of rows) {
    if (!(Number(row.sizeBytes) > 0)) continue
    const asset = findAsset(row.id)
    if (!asset) continue
    const info = await stat(asset.filePath).catch(() => null)
    if (!info || !info.isFile() || info.size <= 0) continue
    assets.push({ ...asset, fileSize: info.size, mtimeMs: info.mtimeMs })
  }
  if (!assets.length) return null

  const participants = meetingParticipants(meeting, listParticipants())
  const groups = new Map()
  const order = []
  const ensureGroup = (pid, name) => {
    let group = groups.get(pid)
    if (!group) {
      group = { pid, name, assets: [] }
      groups.set(pid, group)
      order.push(pid)
    }
    return group
  }
  /* 先按会议成员顺序占位，主持人永远排在第一路，方便对照 */
  participants.forEach((person) => ensureGroup(person.id, person.name || '参会者'))
  assets.forEach((asset) => {
    const pid = asset.pid || 'unknown'
    const group = ensureGroup(pid, pid === 'unknown' ? '未知参会者' : `参会者 ${pid.slice(-4)}`)
    group.assets.push(asset)
  })

  const usedNames = new Set()
  const tracks = []
  order.forEach((pid) => {
    const group = groups.get(pid)
    if (!group || !group.assets.length) return
    const sorted = [...group.assets].sort(
      (a, b) => (Number(a.offsetMs) - Number(b.offsetMs)) || (Number(a.part) - Number(b.part))
    )
    let name = String(group.name || '参会者').trim() || '参会者'
    if (usedNames.has(name)) {
      let n = 2
      while (usedNames.has(`${name} (${n})`)) n += 1
      name = `${name} (${n})`
    }
    usedNames.add(name)
    tracks.push({ pid, name, assets: sorted })
  })
  if (!tracks.length) return null

  const all = tracks.reduce((list, track) => list.concat(track.assets), [])
  const baseOffsetMs = Math.min(...all.map((asset) => Math.max(0, Number(asset.offsetMs) || 0)))
  const totalMs = Math.max(
    ...all.map(
      (asset) =>
        Math.max(0, Number(asset.offsetMs) || 0) + Math.max(1, Number(asset.durationMs) || 0)
    )
  ) - baseOffsetMs
  return { tracks, baseOffsetMs, totalMs: Math.max(1, Math.round(totalMs)) }
}

async function ensureMeetingAudioMix(meeting, format) {
  const spec = MIX_FORMATS[format]
  if (!spec) {
    const err = new Error('合并多音轨仅支持 MP4 或 MKV')
    err.code = 'BAD_FORMAT'
    throw err
  }
  const collected = await collectAudioMix(meeting)
  if (!collected) {
    const err = new Error('这场会议没有可合并的音轨')
    err.code = 'NO_TRACKS'
    throw err
  }
  const { tracks, baseOffsetMs, totalMs } = collected
  const signature = createHash('sha256')
    .update(
      JSON.stringify({
        v: MIX_VERSION,
        format,
        baseOffsetMs,
        totalMs,
        tracks: tracks.map((track) => ({
          name: track.name,
          assets: track.assets.map((asset) => [
            asset.id,
            asset.fileSize,
            Math.round(asset.mtimeMs),
            Number(asset.offsetMs) || 0,
            Number(asset.durationMs) || 0,
            Number(asset.part) || 1
          ])
        }))
      })
    )
    .digest('hex')
    .slice(0, 16)
  const dir = join(UPLOAD_DIR, meeting.id, 'converted')
  const target = join(dir, `mix_${signature}.${spec.ext}`)
  try {
    const cached = await stat(target)
    if (cached.size > 0) {
      return { path: target, mime: spec.mime, size: cached.size, ext: spec.ext, tracks }
    }
  } catch (e) {
    /* 还没合并过 */
  }

  if (!convertJobs.has(target)) {
    const job = (async () => {
      await mkdir(dir, { recursive: true })
      const tmp = `${target}.part`
      const sec = (ms) => (Math.max(0, Number(ms) || 0) / 1000).toFixed(6)
      const inputArgs = []
      const chains = []
      const mapArgs = []
      let inputIndex = 0
      let silenceIndex = 0

      tracks.forEach((track, trackIndex) => {
        /* 每一段占用自己的时间槽；两段重叠时前一段截到后一段起点，保证时间轴不漂移 */
        const slots = []
        track.assets.forEach((asset, index) => {
          const startMs = Math.max(0, (Number(asset.offsetMs) || 0) - baseOffsetMs)
          let endMs = startMs + Math.max(1, Number(asset.durationMs) || 0)
          const next = track.assets[index + 1]
          if (next) {
            const nextStartMs = Math.max(0, (Number(next.offsetMs) || 0) - baseOffsetMs)
            if (nextStartMs > startMs && nextStartMs < endMs) endMs = nextStartMs
          }
          if (endMs > startMs) slots.push({ asset, startMs, endMs })
        })
        const parts = []
        let cursorMs = 0
        const pushSilence = (ms) => {
          if (ms < 1) return
          const label = `s${silenceIndex}`
          silenceIndex += 1
          chains.push(
            `anullsrc=r=48000:cl=mono,atrim=end=${sec(ms)},` +
              `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=mono,asetpts=PTS-STARTPTS[${label}]`
          )
          parts.push(label)
        }
        slots.forEach((slot) => {
          const slotMs = slot.endMs - slot.startMs
          pushSilence(slot.startMs - cursorMs)
          inputArgs.push('-i', slot.asset.filePath)
          const label = `a${inputIndex}`
          /* 用 whole_len（按 48 kHz 采样点数）而不是 whole_dur：服务器上的静态 ffmpeg 版本较旧，没有 whole_dur */
          const slotSamples = Math.max(1, Math.round((slotMs / 1000) * 48000))
          chains.push(
            `[${inputIndex}:a]aresample=48000,` +
              `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=mono,` +
              `apad=whole_len=${slotSamples},atrim=end=${sec(slotMs)},asetpts=PTS-STARTPTS[${label}]`
          )
          inputIndex += 1
          parts.push(label)
          cursorMs = slot.endMs
        })
        pushSilence(totalMs - cursorMs)
        if (!parts.length) pushSilence(totalMs)
        const out = `out${trackIndex}`
        if (parts.length === 1) {
          chains.push(`[${parts[0]}]anull[${out}]`)
        } else {
          chains.push(`${parts.map((label) => `[${label}]`).join('')}concat=n=${parts.length}:v=0:a=1[${out}]`)
        }
        mapArgs.push('-map', `[${out}]`)
        /* 音轨名带序号，导入 PR 后在轨道列表里按顺序就能对上人 */
        const displayName = `${String(trackIndex + 1).padStart(2, '0')}-${track.name}`
        mapArgs.push(`-metadata:s:a:${trackIndex}`, `title=${displayName}`)
        mapArgs.push(`-metadata:s:a:${trackIndex}`, `handler_name=${displayName}`)
      })

      const args = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...inputArgs,
        '-filter_complex',
        chains.join(';'),
        ...mapArgs,
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '48000',
        '-ac',
        '1'
      ]
      if (format === 'mkv') args.push('-f', 'matroska', tmp)
      else args.push('-movflags', '+faststart', '-f', 'mp4', tmp)
      try {
        await runFfmpeg(args)
        const out = await stat(tmp)
        if (!out.size) throw new Error('合并结果为空')
        await rename(tmp, target)
      } catch (err) {
        await unlink(tmp).catch(() => {})
        throw err
      }
    })()
    convertJobs.set(target, job)
    job.then(
      () => convertJobs.delete(target),
      () => convertJobs.delete(target)
    )
  }
  await convertJobs.get(target)
  const out = await stat(target)
  return { path: target, mime: spec.mime, size: out.size, ext: spec.ext, tracks }
}

/* 录音文件回放：支持 Range，拖动进度条时浏览器只取需要的那一段
 * MediaRecorder 产出的 webm 没有索引，整段拉下来再定位会很慢，分段读取更稳
 * source 可选：传入转换后的文件（MP4 / MKV）代替原始 webm */
async function streamAsset(req, res, asset, downloadName = '', source = null) {
  try {
    const filePath = source && source.path ? source.path : asset.filePath
    const mime = (source && source.mime) || asset.mime || 'application/octet-stream'
    const info = await stat(filePath)
    const headers = {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': downloadName
        ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
        : `inline; filename="${asset.id}.webm"`
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim())
    if (range && (range[1] || range[2])) {
      const size = info.size
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        res.writeHead(416, { ...CORS_HEADERS, 'Content-Range': `bytes */${size}` })
        res.end()
        return
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 })
      createReadStream(filePath, { start, end }).pipe(res)
      return
    }
    res.writeHead(200, { ...headers, 'Content-Length': info.size })
    createReadStream(filePath).pipe(res)
  } catch (e) {
    sendError(res, 404, 40401, '录音文件不存在')
  }
}

function methodNotAllowed(res) {
  sendError(res, 405, 40001, '不支持的请求方法')
}

/* 空 body 视为 {}；非法 JSON 返回 null；limit 可按接口放宽（PNG 回传比普通 JSON 大） */
function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      /* 字幕写入是唯一的批量写入接口，超过上限直接拒绝，避免超大请求体吃内存 */
      if (size > limit) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        resolve(null)
      }
    })
    req.on('error', () => resolve({}))
  })
}

/* 识别片段入参校验：时间区间、说话人、文本长度都要合法，合法时返回 { rows } */
function normalizeSegments(list) {
  const rows = []
  for (const source of list) {
    const raw = source || {}
    const start = Number(raw.start)
    const end = Number(raw.end)
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) {
      return { error: '片段时间区间不合法（要求 0 ≤ start < end）' }
    }
    const pid = String(raw.pid || '').slice(0, 64)
    if (!pid) return { error: '片段缺少说话人' }

    const clip = (value) => String(value || '').slice(0, MAX_SEGMENT_TEXT)
    const realtime = clip(raw.realtime)
    const post = clip(raw.post)
    const final = clip(raw.final)
    if (!realtime && !post && !final) return { error: '片段内容不能为空' }

    const confidence = Number(raw.confidence)
    rows.push({
      id: `seg_${Date.now()}_${randomCode(4)}_${rows.length}`,
      body: {
        pid,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
        realtime,
        post,
        final,
        confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null,
        locked: Boolean(raw.locked),
        assetId: String(raw.assetId || '').slice(0, 64),
        source: String(raw.source || 'asr').slice(0, 16),
        revision: 1
      }
    })
  }
  return { rows }
}

/* 片段补丁校验：单条 PATCH 与批量接口共用
 * 支持定稿（finalText）、锁定与解锁（locked）、时间微调（start/end）、纠正说话人（pid） */
function segmentPatchFrom(body) {
  const patch = {}
  if (typeof body.finalText === 'string') {
    const text = body.finalText.trim()
    if (!text) return { error: '定稿内容不能为空' }
    if (text.length > MAX_SEGMENT_TEXT) {
      return { error: `定稿内容不能超过 ${MAX_SEGMENT_TEXT} 字` }
    }
    patch.final = text
    /* 定稿即锁定，调用方明确传 locked=false 时保留可继续编辑 */
    patch.locked = body.locked === false ? false : true
  } else if (typeof body.locked === 'boolean') {
    patch.locked = body.locked
  }

  if (typeof body.pid === 'string') {
    const pid = body.pid.trim()
    if (!pid || pid.length > 64) return { error: '说话人标识不合法' }
    patch.pid = pid
  }

  if (body.start !== undefined || body.end !== undefined) {
    const start = Number(body.start)
    const end = Number(body.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      return { error: '片段时间区间不合法（要求 0 ≤ start < end）' }
    }
    patch.start = Math.round(start * 100) / 100
    patch.end = Math.round(end * 100) / 100
  }

  const revision = Number(body.revision)
  if (Number.isFinite(revision)) patch.revision = revision
  return { patch }
}

/* 片段 → 返回给客户端的最小结构 */
function segmentView(segment) {
  return {
    id: segment.id,
    revision: segment.revision,
    final: segment.final || '',
    start: segment.start,
    end: segment.end,
    locked: Boolean(segment.locked),
    pid: segment.pid || ''
  }
}

/* 任务总进度：已完成音轨按 100 计，正在识别的音轨按分轨进度计入，其余 0 */
function jobProgress(job) {
  if (!job) return 0
  if (job.status === 'done' || job.status === 'partial' || job.status === 'failed') return 100
  const total = job.tracksTotal || 0
  const tracks = Array.isArray(job.tracks) ? job.tracks : []
  if (!total || !tracks.length) return 0
  const sum = tracks.reduce((acc, track) => {
    if (track.status === 'done' || track.status === 'failed') return acc + 100
    if (track.status === 'running') return acc + Math.max(0, Math.min(100, Number(track.progress) || 0))
    return acc
  }, 0)
  /* 尚未收尾时最多显示 99%，避免最后一路完成前进度条先到 100% */
  return Math.max(0, Math.min(99, Math.round(sum / total)))
}

/* 当前正在识别的那一路音轨（供详情页展示阶段与百分比） */
function jobCurrent(job) {
  if (!job || !Array.isArray(job.tracks)) return null
  const track = job.tracks.find((item) => item.status === 'running')
  if (!track) return null
  return {
    assetId: track.assetId,
    progress: Number(track.progress) || 0,
    stage: track.stage || '',
    etaSec: track.etaSec === null || track.etaSec === undefined ? null : Number(track.etaSec)
  }
}

/* 整体预计剩余时间：当前音轨剩余秒数 + 待处理音轨按当前识别吞吐（音频秒/墙钟秒）折算，
 * 没有当前吞吐或当前音轨还没进入可估算阶段时返回 null */
function jobEta(job) {
  if (!job) return null
  if (job.status === 'done' || job.status === 'partial' || job.status === 'failed') return null
  const tracks = Array.isArray(job.tracks) ? job.tracks : []
  const current = tracks.find((item) => item.status === 'running')
  if (!current || current.etaSec === null || current.etaSec === undefined) return null
  const currentEta = Number(current.etaSec)
  if (!Number.isFinite(currentEta)) return null
  let total = Math.max(0, currentEta)
  const pending = tracks.filter((item) => item.status === 'pending')
  if (pending.length) {
    const speed = Number(current.speed) || 0
    if (speed <= 0.02) return null
    const durationById = new Map(listAssets(job.meetingId).map((asset) => [asset.id, Number(asset.durationMs) || 0]))
    let pendingMs = 0
    for (const track of pending) pendingMs += durationById.get(track.assetId) || 0
    /* 待处理音轨按当前吞吐折算，每路再预留约 1 秒下载 / 解码 / 写回开销 */
    total += pendingMs / 1000 / speed + pending.length
  }
  return Math.max(0, Math.round(total))
}

/* 任务 → 返回给客户端的最小结构（含分轨快照，便于 SSE 直接刷新每一路录音资产的状态） */
function jobSummary(job) {
  if (!job) return null
  return {
    id: job.id,
    status: job.status,
    tracksTotal: job.tracksTotal,
    tracksDone: job.tracksDone,
    tracksFailed: job.tracksFailed,
    progress: jobProgress(job),
    etaSec: jobEta(job),
    current: jobCurrent(job),
    tracks: (Array.isArray(job.tracks) ? job.tracks : []).map((track) => ({
      assetId: track.assetId,
      status: track.status,
      progress: Number(track.progress) || 0,
      stage: track.stage || '',
      error: track.error || null
    })),
    error: job.error
  }
}

/* 任务进度回写会议：跑的过程中是 processing，收尾时切 ready / partial_ready */
function applyJobToMeeting(job) {
  if (!job) return null
  const total = job.tracksTotal || 0
  const done = job.tracksDone || 0
  const finished = job.status === 'done' || job.status === 'partial' || job.status === 'failed'
  return updateMeeting(job.meetingId, {
    status: job.status === 'done' ? 'ready' : finished ? 'partial_ready' : 'processing',
    progress: finished ? 100 : jobProgress(job),
    doneTracks: done,
    totalTracks: total
  })
}

/* 会议成员 → 带颜色的参会者对象
 * id 用 TRTC userId 规则生成，和录音资产、字幕片段、时间轴的 pid 是同一口径 */
function meetingParticipants(meeting, participants) {
  const members = meeting && meeting.members && meeting.members.length ? meeting.members : []
  const memberIds = (meeting && meeting.memberIds) || []
  const profiles = (meeting && meeting.memberProfiles) || []
  const list = members
    .map((name, index) => {
      const person = participants.find((item) => item.name === name)
      const profile = profiles[index] || {}
      const id = trtcIdForUser(memberIds[index]) || `p${index + 1}`
      const avatar = profile.avatar || ''
      if (person) return { ...person, id, name: profile.name || person.name || name, avatar }
      return {
        id,
        name: profile.name || name,
        avatar,
        role: index === 0 ? '主持人' : '参会者',
        c: '#8E8E93',
        muted: false
      }
    })
  return list.length ? list : participants.map((item) => ({ ...item }))
}

/* ---------- 会议权限：主持人 / 参会者 ---------- */

function isHost(meeting, user) {
  return !meeting.ownerId || meeting.ownerId === user.id
}

function isMember(meeting, user) {
  return isHost(meeting, user) || (meeting.memberIds || []).includes(user.id)
}

/* 片段编辑权限（对照功能设计 2.2 权限矩阵）：
 * 主持人可编辑任意片段、可解锁、可纠正说话人；
 * 参会者只能编辑自己的片段（pid 等于本人 TRTC userId），不能解锁、不能改归属 */
function segmentEditDenied(meeting, user, segment, patch) {
  if (isHost(meeting, user)) return ''
  if (!segment || segment.pid !== trtcIdForUser(user.id)) return '只能编辑自己的片段'
  if (patch.pid !== undefined && patch.pid !== (segment.pid || '')) return '只有主持人可以纠正说话人'
  if (patch.locked === false && segment.locked) return '只有主持人可以解锁已定稿片段'
  return ''
}

/* 返回给调用方的会议带上当前用户的角色，列表和详情共用 */
function forUser(meeting, user) {
  const host = isHost(meeting, user)
  const view = {
    ...meeting,
    role: host ? 'host' : 'member',
    /* 成员静音状态落库：重连 / 重新入会沿用，主持人始终不被静音 */
    muted: host ? false : getMemberMuted(meeting.id, user.id)
  }
  /* 进行中的会议按开始时间实时算时长：duration_sec 只在结束时落库，
   * 不补这一步列表与详情会一直显示 00:00 */
  if (view.status === 'live' && Number(view.startedMs) > 0) {
    const live = Math.max(0, Math.round((Date.now() - Number(view.startedMs)) / 1000))
    view.durationSec = Math.max(Number(view.durationSec) || 0, live)
  }
  return view
}

function forbidden(res, message = '无权访问该会议') {
  return sendError(res, 403, 40302, message)
}

function titleBase(meeting) {
  const base = String((meeting && meeting.title) || '会议').split('·')[0].trim()
  const safe = base.replace(/[\\/:*?"<>|]/g, '')
  return safe || '会议'
}

/* 逐人拆文件时用说话人名字做文件名后缀，去掉文件名非法字符 */
function safeFilePart(name) {
  const safe = String(name || '未命名').replace(/[\\/:*?"<>|\s]/g, '')
  return safe.slice(0, 24) || '未命名'
}

function monthDay(meeting) {
  const month = parseInt(String((meeting && meeting.month) || '').replace(/[^\d]/g, ''), 10)
  const day = parseInt(String((meeting && meeting.day) || '').replace(/[^\d]/g, ''), 10)
  const now = new Date()
  const m = Number.isFinite(month) && month > 0 ? month : now.getMonth() + 1
  const d = Number.isFinite(day) && day > 0 ? day : now.getDate()
  return `${pad(m)}${pad(d)}`
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

function stamp(now) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function randomCode(len) {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let out = ''
  for (let i = 0; i < len; i += 1) {
    out += charset[Math.floor(Math.random() * charset.length)]
  }
  return out
}

/* 预约会议时间：未传/0 表示立即发起（待开始草稿），传入则校验为未来 30 秒至一年内 */
function parseScheduledAt(value) {
  if (value === undefined || value === null || value === '') return { ms: 0 }
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms <= 0) return { error: '预约时间格式不正确' }
  const now = Date.now()
  if (ms <= now + 30 * 1000) return { error: '预约时间需晚于当前时间' }
  if (ms > now + 366 * 24 * 60 * 60 * 1000) return { error: '预约时间不能超过一年' }
  return { ms: Math.round(ms) }
}

function scheduleDateParts(ms) {
  const date = new Date(Number(ms) || 0)
  return { day: String(date.getDate()), month: `${date.getMonth() + 1}月` }
}

function scheduleLabel(ms, now = new Date()) {
  const date = new Date(Number(ms) || 0)
  const hh = pad(date.getHours())
  const mm = pad(date.getMinutes())
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) return `今天 ${hh}:${mm}`
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
}

function createMeeting(body, user, scheduledMs = 0) {
  const now = new Date()
  const hh = pad(now.getHours())
  const mm = pad(now.getMinutes())
  let id = `m_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${hh}${mm}${pad(now.getSeconds())}`
  /* 同一秒内连开两场会议会撞 id，撞上就补 4 位随机码 */
  if (getMeeting(id)) id = `${id}_${randomCode(4)}`
  const meetingNo = newMeetingNo(listMeetingNos())
  const inviteCode = randomCode(6)
  const host = user.displayName || user.username
  const when = scheduledMs ? scheduleDateParts(scheduledMs) : { day: String(now.getDate()), month: `${now.getMonth() + 1}月` }

  const meeting = insertMeeting({
    id,
    title: (typeof body.title === 'string' && body.title.trim()) || `${host}的会议`,
    status: 'scheduled',
    ownerId: user.id,
    memberIds: [user.id],
    day: when.day,
    month: when.month,
    startedAt: scheduledMs ? scheduleLabel(scheduledMs, now) : `今天 ${hh}:${mm}`,
    scheduledMs: scheduledMs || 0,
    durationSec: 0,
    participants: 0,
    segments: 0,
    recording: Boolean(body.recording),
    captions: Boolean(body.captions),
    inviteCode,
    meetingNo,
    roomId: meetingNo,
    locked: false,
    /* 邀请链接由客户端按实际访问地址拼，这里不再硬编码域名 */
    invite: '',
    members: [host]
  })

  return { meetingId: meeting.id, roomId: meeting.roomId, inviteCode, meetingNo, meeting }
}

/* 议程入参校验：最多 10 条，标题 ≤30 字，时长 1–120 分钟（缺省 10 分钟） */
function normalizeAgenda(raw) {
  if (raw === undefined || raw === null) return { items: [] }
  if (!Array.isArray(raw)) return { error: '议程格式不正确' }
  if (raw.length > 10) return { error: '议程最多 10 条' }
  const items = []
  for (const entry of raw) {
    const title = String((entry && entry.title) || '').trim()
    if (!title) return { error: '议程标题不能为空' }
    if (title.length > 30) return { error: '议程标题不能超过 30 字' }
    const rawMin = Number(entry.durationMin)
    const durationMin = Number.isFinite(rawMin) && rawMin > 0 ? Math.min(120, Math.max(1, Math.round(rawMin))) : 10
    items.push({ title, durationMin })
  }
  return { items }
}

/* 议程当前状态：新入会 / 重连 / 刷新页面都靠它对齐倒计时 */
function agendaState(meeting) {
  const items = listAgenda(meeting.id)
  const rawIndex = Number(meeting.agendaIndex)
  const index = Number.isFinite(rawIndex) && rawIndex >= 0 && rawIndex < items.length ? rawIndex : -1
  return {
    items,
    index,
    startedAtMs: index >= 0 ? Number(meeting.agendaStartedAtMs) || 0 : 0
  }
}

/* 纪要 / 章节生成任务：全局串行队列，结果通过 SSE 推送
 * 多场会议同时完成识别时排队执行，避免后一场被直接丢弃 */
const minutesQueue = []
let minutesRunning = false
let minutesCurrentId = ''

async function runMinutesJob(meetingId) {
  const meeting = getMeeting(meetingId)
  if (!meeting) return
  const segments = listSegments(meetingId)
  const participants = meetingParticipants(meeting, listParticipants())
  const agenda = listAgenda(meetingId)
  saveMinutes(meetingId, { status: 'running', error: '' })
  publish(meetingId, 'minutes', { status: 'running' })
  try {
    const result = await generateMinutes({ segments, participants, agenda })
    if (result.fallback) {
      console.warn(`[voxnote-server] minutes fallback for ${meetingId}: ${result.fallbackReason || 'AI unavailable'}`)
    }
    saveMinutes(meetingId, { status: 'ready', ...result, error: '' })
    publish(meetingId, 'minutes', { status: 'ready' })
  } catch (err) {
    const message = String((err && err.message) || err).slice(0, 200)
    saveMinutes(meetingId, { status: 'failed', error: message })
    publish(meetingId, 'minutes', { status: 'failed', error: message })
  }
  /* 章节切分不依赖纪要成功：模型不可用时走规则兜底 */
  try {
    const chapterResult = await generateChapters({ segments, participants })
    replaceChapters(meetingId, chapterResult.chapters)
    publish(meetingId, 'chapters', { count: chapterResult.chapters.length })
  } catch (err) {
    /* 章节失败不影响纪要 */
  }
}

async function drainMinutesQueue() {
  if (minutesRunning) return
  minutesRunning = true
  try {
    while (minutesQueue.length) {
      const meetingId = minutesQueue.shift()
      minutesCurrentId = meetingId
      try {
        await runMinutesJob(meetingId)
      } catch (err) {
        console.error('[voxnote-server] minutes job failed', err)
      }
      minutesCurrentId = ''
    }
  } finally {
    minutesRunning = false
    minutesCurrentId = ''
  }
}

function queueMinutesJob(meetingId) {
  if (!meetingId) return false
  if (minutesCurrentId === meetingId || minutesQueue.includes(meetingId)) return false
  minutesQueue.push(meetingId)
  drainMinutesQueue().catch(() => {})
  return true
}

function minutesBusyFor(meetingId) {
  return minutesCurrentId === meetingId || minutesQueue.includes(meetingId)
}

/* 会议结束后自动排队生成纪要：不阻塞请求，失败可手动重试 */
function scheduleMinutes(meetingId) {
  if (!meetingId) return
  const meeting = getMeeting(meetingId)
  if (!meeting) return
  if (!['ready', 'partial_ready', 'ended_unexpected'].includes(meeting.status)) return
  const existing = getMinutes(meetingId)
  if (existing && existing.status === 'ready') return
  if (!listSegments(meetingId).some((seg) => segmentText(seg))) return
  if (minutesBusyFor(meetingId)) return
  /* 先落 pending，详情页轮询能立刻看到任务已排队 */
  saveMinutes(meetingId, { status: 'pending', error: '' })
  publish(meetingId, 'minutes', { status: 'pending' })
  setTimeout(() => {
    queueMinutesJob(meetingId)
  }, 50)
}

/* 导出双语时的译文映射：只翻译当前有效文本，已有缓存且源文未变的直接复用 */
async function resolveTranslations(segments, lang) {
  const list = segments.filter((seg) => segmentText(seg))
  const cached = getTranslations(list.map((seg) => seg.id), lang)
  const translations = {}
  const missing = []
  list.forEach((seg) => {
    const source = segmentText(seg)
    const hash = createHash('sha1').update(source).digest('hex')
    const hit = cached.get(seg.id)
    if (hit && hit.sourceHash === hash) {
      translations[seg.id] = hit.text
    } else {
      missing.push({ seg, hash })
    }
  })
  let failed = 0
  if (missing.length) {
    const result = await translateSegments(missing.map((item) => item.seg), lang)
    failed = result.failed
    missing.forEach(({ seg, hash }) => {
      const text = result.translations.get(seg.id)
      if (text) {
        translations[seg.id] = text
        saveTranslation(seg.id, lang, text, hash)
      }
    })
  }
  return { translations, failed, total: list.length }
}

async function handleMeetings(req, res, rest, url, user) {
  const method = req.method
  const ip = clientIp(req)
  res.voxUserId = user.id

  /* /v1/meetings：只返回当前账号发起或参与过的会议 */
  if (rest.length === 0) {
    if (method === 'GET') {
      return sendOk(res, listMeetingsForUser(user.id).map((item) => forUser(item, user)))
    }
    if (method === 'POST') {
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const agenda = normalizeAgenda(body.agenda)
      if (agenda.error) return sendError(res, 400, 40001, agenda.error)
      const scheduled = parseScheduledAt(body.scheduledAtMs)
      if (scheduled.error) return sendError(res, 400, 40001, scheduled.error)
      const created = createMeeting(body, user, scheduled.ms)
      if (agenda.items.length) replaceAgenda(created.meetingId, agenda.items)
      res.voxMeetingId = created.meetingId
      res.voxRole = 'host'
      logEvent('info', 'meeting_create', {
        meetingId: created.meetingId,
        userId: user.id,
        recording: Boolean(body.recording),
        captions: Boolean(body.captions),
        scheduledMs: scheduled.ms,
        ip
      })
      return sendOk(res, created)
    }
    return methodNotAllowed(res)
  }

  /* /v1/meetings/join：按会议号加入即登记成员，锁定后只有成员能回会 */
  if (rest[0] === 'join' && rest.length === 1) {
    if (method !== 'POST') return methodNotAllowed(res)
    const body = await readBody(req)
    if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
    const raw = String(body.code || '').trim()
    const code = parseJoinCode(raw)
    const meeting = code ? findMeetingByCode(code, raw) : null
    if (!meeting) return sendError(res, 404, 40403, '会议号或邀请码无效，请与主持人确认')
    /* 邀请链接默认 24 小时有效，过期后必须重新索取 */
    if (meeting.status === 'expired' || (meeting.expiresAt && Date.now() > meeting.expiresAt)) {
      return sendError(res, 410, 41001, '链接已过期，请向主持人重新获取')
    }
    /* 只允许「预约中 / 进行中」入会；已结束、识别中、识别完成、异常结束一律拒绝 */
    if (meeting.status !== 'scheduled' && meeting.status !== 'live') {
      return sendError(res, 400, 40002, '会议已结束，可查看纪要与导出')
    }
    if (!isMember(meeting, user) && meeting.memberIds.length >= MAX_MEETING_MEMBERS) {
      return sendError(res, 403, 40304, `房间已满（${meeting.memberIds.length}/${MAX_MEETING_MEMBERS}）`)
    }
    if (meeting.locked && !isMember(meeting, user)) {
      return sendError(res, 403, 40303, '主持人已锁定会议，暂时无法加入')
    }
    const updated = addMeetingMember(meeting.id, user.id, user.displayName || user.username)
    res.voxMeetingId = updated.id
    res.voxRole = isHost(updated, user) ? 'host' : 'member'
    logEvent('info', 'meeting_join', {
      meetingId: updated.id,
      userId: user.id,
      role: res.voxRole,
      status: updated.status,
      ip
    })
    return sendOk(res, { meetingId: updated.id, meeting: forUser(updated, user) })
  }

  /* /v1/meetings/live —— 必须排在 /v1/meetings/:id 之前 */
  if (rest[0] === 'live' && rest.length === 1) {
    if (method !== 'GET') return methodNotAllowed(res)
    const meeting = findLiveMeetingForUser(user.id)
    if (!meeting) return sendError(res, 404, 40402, '当前没有进行中的会议')
    return sendOk(res, {
      meeting: forUser(meeting, user),
      participants: meetingParticipants(meeting, listParticipants()),
      subtitles: listSubtitles(meeting.id, 0).items,
      agenda: agendaState(meeting)
    })
  }

  const meeting = getMeeting(rest[0])
  if (meeting) {
    res.voxMeetingId = meeting.id
    res.voxRole = isHost(meeting, user) ? 'host' : 'member'
  }

  /* /v1/meetings/:id */
  if (rest.length === 1) {
    if (method === 'DELETE') {
      if (!meeting) return sendError(res, 404, 40401, '会议不存在')
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以删除会议')
      if (meeting.status === 'live') return sendError(res, 400, 40001, '请先结束会议再删除')
      const assetPaths = listAssetPaths(meeting.id)
      deleteMeeting(meeting.id)
      await Promise.all(assetPaths.map((file) => unlink(file).catch(() => {})))
      await rm(join(UPLOAD_DIR, meeting.id), { recursive: true, force: true }).catch(() => {})
      if (getCurrentMeeting().id === meeting.id) setCurrentMeeting('', 0)
      return sendOk(res, { id: meeting.id })
    }
    if (method !== 'GET') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)
    return sendOk(res, forUser(meeting, user))
  }

  const sub = rest[1]

  if (rest.length === 2) {
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)

    /* /v1/meetings/:id/detail */
    if (sub === 'detail') {
      if (method !== 'GET') return methodNotAllowed(res)
      const job = getLatestAsrJob(meeting.id)
      const detail = buildMeetingDetail(meeting, listParticipants(), {
        assets: listAssets(meeting.id),
        segments: listSegments(meeting.id),
        events: listTrackEvents(meeting.id),
        trackStatuses: job
          ? job.tracks.map((item) => ({
              assetId: item.assetId,
              status: item.status,
              progress: Number(item.progress) || 0,
              stage: item.stage || ''
            }))
          : []
      })
      return sendOk(res, {
        meeting: forUser(meeting, user),
        job: jobSummary(job),
        stats: detail.stats,
        participants: detail.participants,
        assets: detail.assets,
        events: detail.events,
        agenda: agendaState(meeting),
        chapters: listChapters(meeting.id),
        minutes: getMinutes(meeting.id)
      })
    }

    /* /v1/meetings/:id/schedule —— 主持人修改待开始会议的预约时间 */
    if (sub === 'schedule') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以修改预约时间')
      if (meeting.status !== 'scheduled') return sendError(res, 400, 40001, '只有待开始的会议可以修改预约时间')
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const scheduled = parseScheduledAt(body.scheduledAtMs)
      if (scheduled.error || !scheduled.ms) {
        return sendError(res, 400, 40001, scheduled.error || '请选择预约时间')
      }
      const when = scheduleDateParts(scheduled.ms)
      const updated = updateMeeting(meeting.id, {
        scheduledMs: scheduled.ms,
        day: when.day,
        month: when.month,
        startedAt: scheduleLabel(scheduled.ms)
      })
      logEvent('info', 'meeting_schedule', {
        meetingId: meeting.id,
        userId: user.id,
        scheduledMs: scheduled.ms,
        ip
      })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/start | /v1/meetings/:id/end */
    if (sub === 'start' || sub === 'end') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以开始或结束会议')
      const now = new Date()
      if (sub === 'start') {
        /* 重复点击开始：幂等返回当前会议，不重置开始时间与计时 */
        if (meeting.status === 'live') return sendOk(res, { meeting: forUser(meeting, user) })
        /* 只有预约中的会议可以开始；已结束/识别中/异常结束都不允许重新开始 */
        if (meeting.status !== 'scheduled') {
          return sendError(res, 400, 40001, '会议已结束，不能重新开始；如需继续讨论请新建会议')
        }
        hostOfflineNotified.delete(meeting.id)
        const updated = updateMeeting(meeting.id, {
          status: 'live',
          day: String(now.getDate()),
          month: `${now.getMonth() + 1}月`,
          startedAt: `今天 ${pad(now.getHours())}:${pad(now.getMinutes())}`,
          durationSec: 0,
          participants: Math.max(1, meeting.members.length),
          startedMs: now.getTime(),
          hostSeenMs: now.getTime()
        })
        setCurrentMeeting(meeting.id, 0)
        logEvent('info', 'meeting_start', {
          meetingId: meeting.id,
          userId: user.id,
          startedMs: now.getTime(),
          members: updated.members ? updated.members.length : meeting.members.length,
          ip
        })
        return sendOk(res, { meeting: forUser(updated, user) })
      }
      /* 只有进行中的会议可以结束；重复结束已完成的会议幂等返回，不动计时与状态 */
      if (meeting.status === 'ready') return sendOk(res, { meeting: forUser(meeting, user) })
      if (meeting.status !== 'live') {
        return sendError(res, 400, 40001, meeting.status === 'scheduled' ? '会议尚未开始，无需结束' : '当前会议状态不能结束')
      }
      const body = (await readBody(req)) || {}
      const raw = Number(body.durationSec)
      const durationSec = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
      /* 结束会议：把当前议程的剩余用时累加进实际用时，方便会后复盘 */
      if (Number(meeting.agendaIndex) >= 0 && Number(meeting.agendaStartedAtMs) > 0) {
        addAgendaActual(meeting.id, Number(meeting.agendaIndex), Date.now() - Number(meeting.agendaStartedAtMs))
      }
      const updated = updateMeeting(meeting.id, {
        status: 'ready',
        durationSec,
        participants: Math.max(1, meeting.members.length),
        locked: false,
        agendaIndex: -1,
        agendaStartedAtMs: 0
      })
      hostOfflineNotified.delete(meeting.id)
      setCurrentMeeting('', durationSec)
      publish(meeting.id, 'meeting', { status: 'ready', at: Date.now() })
      logEvent('info', 'meeting_end', {
        meetingId: meeting.id,
        userId: user.id,
        durationSec,
        hostGapMs: meeting.hostSeenMs ? Date.now() - meeting.hostSeenMs : null,
        ip
      })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/consent —— 录音告知：成员确认后落 consent_at */
    if (sub === 'consent') {
      if (method === 'GET') {
        return sendOk(res, { consentAt: getMemberConsent(meeting.id, user.id) })
      }
      if (method !== 'POST') return methodNotAllowed(res)
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      if (meeting.recording === false) {
        return sendError(res, 400, 40001, '这场会议没有开启录音，无需确认')
      }
      if (body.consent !== true) return sendError(res, 400, 40001, '请先确认录音告知')
      setMemberConsent(meeting.id, user.id)
      return sendOk(res, { consentAt: getMemberConsent(meeting.id, user.id) })
    }

    /* /v1/meetings/:id/heartbeat —— 主持人心跳，用于掉线巡检（先提示重连，超时才结束） */
    if (sub === 'heartbeat') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人需要上报心跳')
      const now = Date.now()
      const previousSeen = Number(meeting.hostSeenMs) || 0
      const gapMs = previousSeen ? now - previousSeen : 0
      updateMeeting(meeting.id, { hostSeenMs: now })
      /* 若之前播报过“重连中”，恢复心跳后立即广播已连接，不用等下一轮巡检 */
      const recovered = hostOfflineNotified.delete(meeting.id)
      if (recovered) {
        publish(meeting.id, 'meeting', { status: 'live', hostOffline: false, at: now })
      }
      logEvent('info', 'host_heartbeat', {
        meetingId: meeting.id,
        userId: user.id,
        gapMs,
        recovered,
        status: meeting.status,
        startedMs: meeting.startedMs || 0,
        ip
      })
      return sendOk(res, { ok: true })
    }

    /* /v1/meetings/:id/manage —— 主持人管理：静音他人 / 移出参会者 */
    if (sub === 'manage') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以管理参会者')
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const action = String(body.action || '')
      if (action !== 'mute' && action !== 'kick') return sendError(res, 400, 40001, '不支持的管理操作')
      const target = meeting.memberIds.find((id) => id === String(body.userId || ''))
      if (!target) return sendError(res, 404, 40401, '这位参会者不在会议里')
      if (target === meeting.ownerId) return sendError(res, 400, 40001, '不能对自己执行这个操作')

      if (action === 'mute') setMemberMuted(meeting.id, target, true)
      publish(meeting.id, 'member', { action, userId: target, at: Date.now() })
      insertTrackEvent(meeting.id, {
        pid: trtcIdForUser(target),
        t: Math.max(0, Math.round((Date.now() - (meeting.startedMs || Date.now())) / 1000)),
        type: action === 'mute' ? 'mute' : 'leave',
        body: { detail: action === 'mute' ? '主持人静音了该成员' : '主持人将该成员移出会议' }
      })
      return sendOk(res, { action, userId: target })
    }

    /* /v1/meetings/:id/lock  主持人锁定后其他人无法加入 */
    if (sub === 'lock') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以锁定会议')
      const body = (await readBody(req)) || {}
      const locked = Boolean(body.locked)
      const updated = updateMeeting(meeting.id, { locked })
      publish(meeting.id, 'meeting', { locked, at: Date.now() })
      insertTrackEvent(meeting.id, {
        pid: trtcIdForUser(user.id),
        t: Math.max(0, Math.round((Date.now() - (meeting.startedMs || Date.now())) / 1000)),
        type: 'host',
        body: { detail: locked ? '主持人锁定了会议' : '主持人解除了会议锁定' }
      })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/mute-all  主持人一键静音除自己外的所有参会者 */
    if (sub === 'mute-all') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以全员静音')
      setAllMembersMuted(meeting.id, true, meeting.ownerId || user.id)
      publish(meeting.id, 'member', { action: 'mute-all', userId: user.id, at: Date.now() })
      insertTrackEvent(meeting.id, {
        pid: trtcIdForUser(user.id),
        t: Math.max(0, Math.round((Date.now() - (meeting.startedMs || Date.now())) / 1000)),
        type: 'mute',
        body: { detail: '主持人静音了除自己外的所有参会者' }
      })
      return sendOk(res, { muted: true })
    }

    /* /v1/meetings/:id/mute-state  成员同步自己的静音状态：重连 / 重新入会时沿用 */
    if (sub === 'mute-state') {
      if (method !== 'POST') return methodNotAllowed(res)
      const body = (await readBody(req)) || {}
      const muted = Boolean(body.muted)
      if (!isHost(meeting, user)) setMemberMuted(meeting.id, user.id, muted)
      return sendOk(res, { muted: isHost(meeting, user) ? false : muted })
    }

    /* /v1/meetings/:id/agenda  议程查询与切换当前议题 */
    if (sub === 'agenda') {
      if (method === 'GET') return sendOk(res, agendaState(meeting))
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以切换议程')
      const body = (await readBody(req)) || {}
      const items = listAgenda(meeting.id)
      if (!items.length) return sendError(res, 400, 40001, '这场会议没有设置议程')
      const index = Math.round(Number(body.index))
      if (!Number.isFinite(index) || index < -1 || index >= items.length) {
        return sendError(res, 400, 40001, '议程序号不合法')
      }
      const now = Date.now()
      const prevIndex = Number(meeting.agendaIndex)
      const prevStarted = Number(meeting.agendaStartedAtMs) || 0
      if (prevIndex >= 0 && prevStarted > 0 && prevIndex !== index) {
        addAgendaActual(meeting.id, prevIndex, now - prevStarted)
      }
      const updated = updateMeeting(meeting.id, {
        agendaIndex: index,
        agendaStartedAtMs: index >= 0 ? now : 0
      })
      const state = agendaState(updated)
      publish(meeting.id, 'agenda', state)
      if (index >= 0) {
        insertTrackEvent(meeting.id, {
          pid: trtcIdForUser(user.id),
          t: Math.max(0, Math.round((now - (meeting.startedMs || now)) / 1000)),
          type: 'agenda',
          body: { detail: `切换议程到「${items[index].title}」` }
        })
      }
      return sendOk(res, state)
    }

    /* /v1/meetings/:id/minutes  本地 AI 会议纪要 */
    if (sub === 'minutes') {
      if (method === 'GET') {
        let minutes = getMinutes(meeting.id)
        const source = buildAiSource(listSegments(meeting.id), meetingParticipants(meeting, listParticipants()))
        /* 已完成的历史会议还没有纪要（或之前生成失败）：打开详情时自动补生成，规则兜底保证不会再空白 */
        if (source.items.length > 0 && (!minutes || minutes.status === 'failed') && !minutesBusyFor(meeting.id)) {
          scheduleMinutes(meeting.id)
          minutes = getMinutes(meeting.id)
        }
        const stale = Boolean(minutes && minutes.status === 'ready' && minutes.sourceHash && minutes.sourceHash !== source.sourceHash)
        return sendOk(res, { minutes, stale, hasText: source.items.length > 0, ai: aiConfig() })
      }
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以生成会议纪要')
      if (meeting.status === 'live') return sendError(res, 400, 40001, '会议进行中，结束后再生成纪要')
      const source = buildAiSource(listSegments(meeting.id), meetingParticipants(meeting, listParticipants()))
      if (!source.items.length) return sendError(res, 400, 40001, '这场会议还没有可用的字幕内容')
      if (minutesBusyFor(meeting.id)) {
        return sendOk(res, { minutes: getMinutes(meeting.id), queued: false })
      }
      saveMinutes(meeting.id, { status: 'pending', error: '' })
      publish(meeting.id, 'minutes', { status: 'pending' })
      setTimeout(() => {
        queueMinutesJob(meeting.id)
      }, 20)
      return sendOk(res, { minutes: getMinutes(meeting.id), queued: true })
    }

    /* /v1/meetings/:id/chapters  会议章节 */
    if (sub === 'chapters') {
      if (method !== 'GET') return methodNotAllowed(res)
      return sendOk(res, { chapters: listChapters(meeting.id) })
    }

    /* /v1/meetings/:id/timeline?source=post|realtime */
    if (sub === 'timeline') {
      if (method !== 'GET') return methodNotAllowed(res)
      const durationSec = meeting.durationSec || getCurrentMeeting().durationSec
      return sendOk(res, {
        meeting: forUser(meeting, user),
        participants: meetingParticipants(meeting, listParticipants()),
        segments: listSegments(meeting.id),
        durationSec,
        job: jobSummary(getLatestAsrJob(meeting.id))
      })
    }

    /* /v1/meetings/:id/subtitles?after=<cursor>
     * GET 按游标拉增量；POST 写入实时字幕（客户端本地识别、会后重识别都走这里） */
    if (sub === 'subtitles') {
      if (method === 'GET') {
        const raw = Number(url.searchParams.get('after'))
        const start = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
        return sendOk(res, listSubtitles(meeting.id, start))
      }
      if (method === 'POST') {
        const body = await readBody(req)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
        const list = Array.isArray(body.items) ? body.items : [body]
        if (!list.length) return sendError(res, 400, 40001, '没有可写入的字幕')
        if (list.length > MAX_SUBTITLE_BATCH) {
          return sendError(res, 400, 40001, `一次最多写入 ${MAX_SUBTITLE_BATCH} 条字幕`)
        }

        const rows = []
        for (const item of list) {
          const text = String((item && item.text) || '').trim()
          if (!text) return sendError(res, 400, 40001, '字幕内容不能为空')
          if (text.length > MAX_SUBTITLE_TEXT) {
            return sendError(res, 400, 40001, `单条字幕不能超过 ${MAX_SUBTITLE_TEXT} 字`)
          }
          const t = Number(item.t)
          rows.push({
            pid: String(item.pid || '').slice(0, 64),
            /* t 单位为秒（保留一位小数），与时间轴、导出里的时间保持同一口径 */
            t: Number.isFinite(t) && t > 0 ? Math.round(t * 10) / 10 : 0,
            text,
            draft: Boolean(item.draft)
          })
        }

        const baseCursor = countSubtitles(meeting.id)
        const saved = rows.map((row, index) => {
          const inserted = insertSubtitle(meeting.id, row)
          /* 同时带上全局序号与会议内游标：客户端据此去重并把断线补齐的游标推进到准确位置 */
          return { ...row, seq: inserted.seq, cursor: baseCursor + index + 1 }
        })
        /* 落库后立刻推给房间里的长连接，其他人不用等下一轮轮询 */
        saved.forEach((row) => publish(meeting.id, 'caption', row))
        return sendJson(res, 201, {
          code: 0,
          data: { inserted: saved.length, cursor: baseCursor + saved.length }
        })
      }
      return methodNotAllowed(res)
    }

    /* /v1/meetings/:id/caption-stream —— 主持人端实时字幕事件（按序）：
     *   draft   → 只广播（SSE caption_draft）不落库，全员（含发言人自己）看到带姓名头像的草稿
     *   final   → 落库 + 广播正式字幕（caption，带 draftId 供客户端原地替换草稿）
     *   discard → 广播 caption_discard，让各端撤掉没有定稿的草稿（如定稿为空）
     * 顺序由主持人端串行队列保证；单条或 { items: [...] } 批量均可 */
    if (sub === 'caption-stream') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以推送实时字幕')
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const list = Array.isArray(body.items) ? body.items : [body]
      if (list.length > MAX_SUBTITLE_BATCH) {
        return sendError(res, 400, 40001, `一次最多推送 ${MAX_SUBTITLE_BATCH} 条字幕事件`)
      }
      let inserted = 0
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const kind = String(item.kind || '')
        const pid = String(item.pid || '').slice(0, 64)
        const draftId = String(item.draftId || '').slice(0, 64)
        const tRaw = Number(item.t)
        const t = Number.isFinite(tRaw) && tRaw > 0 ? Math.round(tRaw * 10) / 10 : 0
        if (kind === 'draft') {
          const text = String(item.text || '').trim()
          if (!pid || !draftId || !text || text.length > MAX_SUBTITLE_TEXT) continue
          const seq = Math.max(0, Math.floor(Number(item.seq) || 0))
          publish(meeting.id, 'caption_draft', { pid, draftId, t, text, seq })
        } else if (kind === 'final') {
          const text = String(item.text || '').trim()
          if (!pid || !text || text.length > MAX_SUBTITLE_TEXT) continue
          const row = { pid, t, text, draft: false }
          const saved = insertSubtitle(meeting.id, row)
          inserted += 1
          /* draftId 只随广播下发，不写库；cursor 为该条落库后的会议内游标，客户端用它对账 */
          const cursor = countSubtitles(meeting.id)
          publish(meeting.id, 'caption', { ...row, seq: saved.seq, cursor, draftId })
        } else if (kind === 'discard') {
          if (pid && draftId) publish(meeting.id, 'caption_discard', { pid, draftId })
        }
      }
      return sendJson(res, 201, { code: 0, data: { ok: true, inserted } })
    }

    /* /v1/meetings/:id/assets
     * GET 列出逐人录音资产；POST 上传一个录音分片（主持人按人分轨，边录边传）。
     * 同一路音轨用 (pid, part) 定位同一份文件，seq 递增；重复 seq 直接丢弃，断网重传不会写重 */
    if (sub === 'assets') {
      if (method === 'GET') return sendOk(res, { items: listAssets(meeting.id) })
      if (method === 'POST') {
        if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以上传录音')
        const mime = String(req.headers['content-type'] || 'audio/webm').split(';')[0].trim() || 'audio/webm'
        const pid = String(url.searchParams.get('pid') || user.id).slice(0, 64)
        const part = Math.max(1, Math.floor(Number(url.searchParams.get('part')) || 1))
        const offsetMs = Math.max(0, Math.round(Number(url.searchParams.get('offsetMs')) || 0))
        /* 墙钟起点：与 OBS 录制的画面对齐时以此为基准，缺省回落到服务端当前时间 */
        const startedAtMs = Math.max(
          0,
          Math.round(Number(url.searchParams.get('startedAtMs')) || 0)
        ) || Date.now()
        const durationMs = Math.max(0, Math.round(Number(url.searchParams.get('durationMs')) || 0))
        const seq = Math.max(0, Math.floor(Number(url.searchParams.get('seq')) || 0))

        const existing = findAssetByPart(meeting.id, pid, part)
        if (existing && seq <= existing.lastSeq) {
          await drainBody(req)
          return sendJson(res, 200, {
            code: 0,
            data: { ...existing, duplicate: true }
          })
        }

        /* 空场优化：静音分片不上传音频，只推进分片号与时长，时间轴保持连续；
         * 首片必须真实上传，否则这一路没有 webm 头，回放与识别都读不出来 */
        if (url.searchParams.get('silent') === '1') {
          await drainBody(req)
          if (!existing) return sendError(res, 400, 40001, '静音分片前必须先上传首片')
          /* durationMs 是这一路音轨相对录制起点的累计时长（客户端 sentMs），不是时间轴上的绝对位置 */
          const asset = advanceAssetChunk(existing.id, {
            durationMs: Math.max(existing.durationMs, durationMs),
            seq
          })
          return sendJson(res, 200, { code: 0, data: { ...asset, silent: true } })
        }

        const id = existing ? existing.id : `asset_${Date.now()}_${randomCode(4)}`
        const dir = join(UPLOAD_DIR, meeting.id)
        const filePath = existing ? existing.filePath : join(dir, `${id}.webm`)
        await mkdir(dir, { recursive: true })

        const used = existing ? existing.sizeBytes : 0
        let sizeBytes = 0
        try {
          sizeBytes = await saveUpload(req, filePath, Math.max(1024, MAX_ASSET_BYTES - used), existing ? 'a' : 'w')
        } catch (err) {
          /* 首个分片写失败就删半个文件；追加失败保留已有内容，只丢这一片 */
          if (!existing) await unlink(filePath).catch(() => {})
          return sendError(res, 413, 41301, err.message || '录音上传失败')
        }
        if (!sizeBytes) {
          if (!existing) await unlink(filePath).catch(() => {})
          return sendError(res, 400, 40001, '录音内容为空')
        }

        if (existing) {
          /* 同静音分片：这里累计的是音轨自身时长，不能把 offsetMs 加进去（否则回放时长会被拉长成绝对位置） */
          const asset = appendAssetChunk(existing.id, {
            sizeBytes,
            durationMs: Math.max(existing.durationMs, durationMs),
            seq
          })
          return sendJson(res, 201, { code: 0, data: asset })
        }

        const asset = insertAsset(meeting.id, {
          id,
          pid,
          part,
          offsetMs,
          startedAtMs,
          durationMs,
          sizeBytes,
          mime,
          filePath,
          chunks: 1,
          lastSeq: seq
        })
        return sendJson(res, 201, { code: 0, data: asset })
      }
      return methodNotAllowed(res)
    }

    /* /v1/meetings/:id/recording
     * 主持人开关录音，成员端只能看到状态：录音文件只有主持人这一路上传 */
    if (sub === 'recording') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以控制录音')
      const body = (await readBody(req)) || {}
      const on = Boolean(body.recording)
      const updated = updateMeeting(meeting.id, { recording: on })
      /* state 用于全员提示音：recording / stopped */
      publish(meeting.id, 'recording', { recording: on, state: on ? 'recording' : 'stopped', at: Date.now() })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/captions
     * 主持人开关实时字幕，成员端字幕面板跟随显示 / 收起（识别只在主持人电脑上跑，成员端不需要模型） */
    if (sub === 'captions') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以控制实时字幕')
      const body = (await readBody(req)) || {}
      const on = Boolean(body.captions)
      const updated = updateMeeting(meeting.id, { captions: on })
      publish(meeting.id, 'captions', { captions: on, at: Date.now() })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/events —— SSE：字幕与录音状态实时推送
     * GET 订阅（EventSource 不能带 Authorization，允许 ?token=）；POST 由客户端上报会中事件 */
    if (sub === 'events') {
      if (method === 'POST') {
        const body = await readBody(req)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
        const type = String(body.type || '').slice(0, 24)
        if (!type) return sendError(res, 400, 40001, '事件类型不能为空')
        const t = Number(body.t)
        const eventBody = body.body && typeof body.body === 'object' ? body.body : null
        const eventPid = String(body.pid || '').slice(0, 64)
        const eventT = Number.isFinite(t) && t > 0 ? Math.round(t * 10) / 10 : 0
        insertTrackEvent(meeting.id, {
          pid: eventPid,
          t: eventT,
          type,
          body: eventBody
        })
        logEvent('info', 'meeting_event', {
          meetingId: meeting.id,
          userId: user.id,
          role: isHost(meeting, user) ? 'host' : 'member',
          type,
          t: eventT,
          pid: eventPid,
          ip
        })
        /* 录音暂停 / 继续由主持人上报，转成全员可听的提示音事件；非主持人上报不广播 */
        if (
          type === 'recording' &&
          isHost(meeting, user) &&
          eventBody &&
          (eventBody.state === 'paused' || eventBody.state === 'resumed')
        ) {
          publish(meeting.id, 'recording', {
            recording: true,
            state: eventBody.state,
            at: Date.now()
          })
        }
        return sendJson(res, 201, { code: 0, data: { ok: true } })
      }
      if (method !== 'GET') return methodNotAllowed(res)
      const raw = Number(url.searchParams.get('after'))
      const start = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0

      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      })
      res.write(': connected\n\n')
      res.write(eventFrame('ping', { t: Date.now() }))

      const backlog = listSubtitles(meeting.id, start)
      backlog.items.forEach((item) => res.write(eventFrame('caption', item)))
      res.write(eventFrame('cursor', { cursor: backlog.cursor }))
      res.write(
        eventFrame('recording', {
          recording: Boolean(meeting.recording),
          state: meeting.recording ? 'recording' : 'stopped',
          at: Date.now()
        })
      )
      /* 连接建立时先同步一次会议状态（锁定 / 议程），刷新或重连后状态不丢 */
      res.write(
        eventFrame('meeting', {
          locked: Boolean(meeting.locked),
          /* 实时字幕是否开启：成员端加入 / 重连后据此决定字幕面板显示还是收起 */
          captions: Boolean(meeting.captions),
          agendaIndex: meeting.agendaIndex,
          agendaStartedAtMs: meeting.agendaStartedAtMs,
          hostOffline: hostOfflineNotified.has(meeting.id),
          at: Date.now()
        })
      )
      res.write(eventFrame('agenda', agendaState(meeting)))

      const sseStartedAt = Date.now()
      const sseRole = isHost(meeting, user) ? 'host' : 'member'
      logEvent('info', 'sse_open', {
        meetingId: meeting.id,
        userId: user.id,
        role: sseRole,
        after: start,
        ip
      })
      const unsubscribe = subscribe(meeting.id, res)
      req.on('close', () => {
        unsubscribe()
        logEvent('info', 'sse_close', {
          meetingId: meeting.id,
          userId: user.id,
          role: sseRole,
          durationMs: Date.now() - sseStartedAt,
          aborted: Boolean(req.aborted),
          ip
        })
      })
      return undefined
    }

    /* /v1/meetings/:id/segments
     * POST 写入会后识别结果（逐段），时间轴与导出都读这张表；
     * ?replaceAssetId= 用于同一段录音重跑识别时先清掉旧结果 */
    if (sub === 'segments') {
      if (method !== 'POST') return methodNotAllowed(res)
      /* 会后片段写入属于主持人侧识别流程，普通参会者不能直接灌入片段 */
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以写入会后识别片段')
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const list = Array.isArray(body.items) ? body.items : []
      if (!list.length) return sendError(res, 400, 40001, '没有可写入的片段')
      if (list.length > MAX_SEGMENT_BATCH) {
        return sendError(res, 400, 40001, `一次最多写入 ${MAX_SEGMENT_BATCH} 个片段`)
      }

      const normalized = normalizeSegments(list)
      if (normalized.error) return sendError(res, 400, 40001, normalized.error)
      const rows = normalized.rows

      const replaceAssetId = url.searchParams.get('replaceAssetId')
      if (replaceAssetId) deleteSegmentsByAsset(meeting.id, replaceAssetId)
      insertSegments(meeting.id, rows)
      return sendJson(res, 201, {
        code: 0,
        data: { inserted: rows.length, segments: rows.map((row) => ({ id: row.id, ...row.body })) }
      })
    }

    /* /v1/meetings/:id/exports */
    if (sub === 'exports') {
      if (method === 'GET') return sendOk(res, listExports(meeting.id))
      if (method === 'POST') {
        const body = await readBody(req, MAX_PNG_BYTES + 64 * 1024)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
        const type = String(body.type || 'srt').toLowerCase()
        if (!['srt', 'ass', 'png', 'txt', 'md'].includes(type)) {
          return sendError(res, 400, 40001, '不支持的导出格式')
        }

        const range = body.range === 'per' || body.range === 'one' ? body.range : 'all'
        const segmentId = String(body.segmentId || '')
        const segments = listSegments(meeting.id)
        /* 说话人名字来自会议成员，id 与片段 pid 同一口径 */
        const participants = meetingParticipants(meeting, listParticipants())
        if (range === 'one' && segmentId && !segments.some((item) => item.id === segmentId)) {
          return sendError(res, 404, 40401, '要导出的片段不存在')
        }

        /* 逐人轨：一个说话人一个文件；其他范围仍是一个文件 */
        const groups =
          range === 'per'
            ? groupBySpeaker(segments, participants)
            : [{ pid: '', name: '', segments }]
        if (!groups.length) return sendError(res, 400, 40001, '没有可导出的片段')

        const now = new Date()
        const at = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
        const requestedDays = Number(body.retentionDays)
        const retentionDays = Number.isFinite(requestedDays)
          ? Math.min(EXPORT_TTL_MAX_DAYS, Math.max(1, Math.round(requestedDays)))
          : EXPORT_TTL_DAYS
        const expiresAt = Date.now() + retentionDays * 24 * 60 * 60 * 1000
        /* 双语导出：translateTo = en | zh；译文走本地模型并缓存，全部失败时提示退回原文导出 */
        const translateLang = body.translateTo === 'en' || body.translateTo === 'zh' ? body.translateTo : ''
        let translations = null
        let untranslated = 0
        let translateTotal = 0
        if (translateLang && type !== 'png') {
          /* 只翻译本次实际导出的片段：仅当前段时不必把整场都翻一遍，失败计数也只算导出范围 */
          const targetSegments =
            range === 'one' && segmentId
              ? segments.filter((item) => item.id === segmentId)
              : segments
          const resolved = await resolveTranslations(targetSegments, translateLang)
          translateTotal = resolved.total
          untranslated = resolved.failed
          if (resolved.total > 0 && resolved.failed >= resolved.total) {
            return sendError(res, 503, 50301, '本地模型不可用，翻译失败，请退回原文导出')
          }
          translations = resolved.translations
        }
        const options = {
          range,
          content: body.content,
          showWho: body.showWho,
          segmentId,
          translations,
          lang: translateLang
        }
        const usedFileNames = new Set()

        /* PNG：画面由客户端按预览样式渲染好再回传，服务端只校验、落库、转发下载 */
        if (type === 'png') {
          const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''))
          if (!match) return sendError(res, 400, 40001, 'PNG 内容不是合法的 dataURL')
          const bytes = Buffer.from(match[1], 'base64')
          if (!bytes.length) return sendError(res, 400, 40001, 'PNG 内容为空')
          if (bytes.length > MAX_PNG_BYTES) {
            return sendError(res, 413, 41302, `PNG 不能超过 ${Math.round(MAX_PNG_BYTES / 1024 / 1024)} MB`)
          }
          const fileName = `${titleBase(meeting)}_${monthDay(meeting)}.png`
          const size = formatSize(bytes.length)
          const exportId = `exp_${stamp(now)}_0_${randomCode(3)}`
          insertExport(
            meeting.id,
            { id: exportId, name: fileName, type: 'PNG', size, at, status: 'done', expiresAt },
            match[1]
          )
          return sendOk(res, { exportId, fileName, size, content: '', image: `data:image/png;base64,${match[1]}`, expiresAt })
        }

        const minutesRecord = type === 'md' ? getMinutes(meeting.id) : null
        const mdExtra = {
          title: meeting.title,
          date: [meeting.month, meeting.day].filter(Boolean).join(' ') || meeting.startedAt || '',
          chapters: range === 'all' ? listChapters(meeting.id) : [],
          summary: minutesRecord && minutesRecord.status === 'ready' ? minutesRecord.summary : '',
          participants
        }
        const files = groups.map((group, index) => {
          let content = ''
          if (type === 'srt') content = buildSrt(group.segments, participants, options)
          else if (type === 'ass') content = buildAss(group.segments, participants, { ...options, title: meeting.title })
          else if (type === 'txt') content = buildTxt(group.segments, participants, options)
          else content = buildMarkdown(group.segments, participants, { ...options, ...mdExtra })
          const suffix = range === 'per' ? `_${safeFilePart(group.name)}` : ''
          const base = `${titleBase(meeting)}_${monthDay(meeting)}${suffix}`
          /* 同名说话人（或未识别说话人）会撞文件名，撞了就加序号 */
          let fileName = `${base}.${type}`
          let dedupe = 2
          while (usedFileNames.has(fileName)) {
            fileName = `${base}_${dedupe}.${type}`
            dedupe += 1
          }
          usedFileNames.add(fileName)
          const size = formatSize(Buffer.byteLength(content, 'utf8'))
          const exportId = `exp_${stamp(now)}_${index}_${randomCode(3)}`
          const typeLabel = type === 'srt' ? 'SRT' : type === 'ass' ? 'ASS' : type === 'txt' ? 'TXT' : 'MD'
          insertExport(
            meeting.id,
            {
              id: exportId,
              name: fileName,
              type: typeLabel,
              size,
              at,
              status: 'done',
              expiresAt
            },
            content
          )
          return { exportId, fileName, size, content, pid: group.pid, name: group.name }
        })

        const totalBytes = files.reduce((sum, file) => sum + Buffer.byteLength(file.content, 'utf8'), 0)
        return sendOk(res, {
          /* 单文件范围沿用原来的字段，逐人轨时以 files 为准 */
          exportId: files[0].exportId,
          fileName: files[0].fileName,
          size: formatSize(totalBytes),
          content: files.length === 1 ? files[0].content : '',
          files,
          expiresAt,
          untranslated,
          translated: translateTotal,
          lang: translateLang
        })
      }
      return methodNotAllowed(res)
    }
  }

  /* PATCH /v1/meetings/:id/minutes/todos —— 勾选 / 取消待办完成（会议成员可操作） */
  if (rest.length === 3 && rest[1] === 'minutes' && rest[2] === 'todos') {
    if (method !== 'PATCH') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)
    const body = (await readBody(req)) || {}
    const current = getMinutes(meeting.id)
    if (!current) return sendError(res, 404, 40401, '还没有生成会议纪要')
    const todoId = String(body.todoId || '')
    if (!current.todos.some((todo) => todo.id === todoId)) {
      return sendError(res, 404, 40401, '待办不存在')
    }
    const todos = current.todos.map((todo) => (todo.id === todoId ? { ...todo, done: Boolean(body.done) } : todo))
    return sendOk(res, { minutes: saveMinutes(meeting.id, { todos }) })
  }

  /* /v1/meetings/:id/audio-mix/download —— 把全部参会者音轨合并成一个多音轨文件（仅主持人）
   * format=mp4 | mkv；音轨按时间轴对齐且严格等长，导入 PR 一次即可拿到所有人的音轨
   * 同时写一条导出历史，7 天内可在「历史导出」里重新下载 */
  if (rest.length === 3 && rest[1] === 'audio-mix' && rest[2] === 'download') {
    if (method !== 'GET') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)
    if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以合并导出全部音轨')
    if (meeting.status === 'expired') return sendError(res, 410, 41001, '录音已按保留策略清理')
    const format = String(url.searchParams.get('format') || 'mp4').toLowerCase()
    if (format !== 'mp4' && format !== 'mkv') {
      return sendError(res, 400, 40001, '合并多音轨仅支持 MP4 或 MKV')
    }
    let mixed = null
    try {
      mixed = await ensureMeetingAudioMix(meeting, format)
    } catch (err) {
      if (err && err.code === 'NO_TRACKS') {
        return sendError(res, 400, 40001, '这场会议没有可合并的音轨')
      }
      console.error('[voxnote-server] 多音轨合并失败', meeting.id, format, err && err.message)
      const hint =
        err && err.code === 'ENOENT'
          ? '服务器未安装 ffmpeg，暂时只能下载单路音轨'
          : '多音轨合并失败，请稍后重试或改用单路音轨下载'
      return sendError(res, 500, 50002, hint)
    }
    const fileName = `${titleBase(meeting)}_${monthDay(meeting)}_多音轨.${mixed.ext}`
    const now = new Date()
    const at = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
    const expiresAt = Date.now() + EXPORT_TTL_DAYS * 24 * 60 * 60 * 1000
    insertExport(
      meeting.id,
      {
        id: `exp_${stamp(now)}_m_${randomCode(3)}`,
        name: fileName,
        type: 'AUDIO',
        size: formatSize(mixed.size),
        at,
        status: 'done',
        expiresAt
      },
      JSON.stringify({ combined: true, format: mixed.ext, meetingId: meeting.id })
    )
    return streamAsset(req, res, { id: 'mix' }, fileName, mixed)
  }

  /* /v1/meetings/:id/assets/:assetId/file —— 回放 / 下载单段录音 */
  if (rest.length === 4 && rest[1] === 'assets' && rest[3] === 'file') {
    if (method !== 'GET') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)
    const asset = findAsset(rest[2])
    if (!asset || asset.meetingId !== meeting.id) return sendError(res, 404, 40401, '录音不存在')
    return streamAsset(req, res, asset)
  }

  /* /v1/meetings/:id/assets/:assetId/download —— 下载原始分轨音频（写一条导出历史）
   * 主持人可下载全部；参会者仅能下载本人音轨 */
  if (rest.length === 4 && rest[1] === 'assets' && rest[3] === 'download') {
    if (method !== 'GET') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)
    if (meeting.status === 'expired') return sendError(res, 410, 41001, '录音已按保留策略清理')
    const asset = findAsset(rest[2])
    if (!asset || asset.meetingId !== meeting.id) return sendError(res, 404, 40401, '录音不存在')
    if (!isHost(meeting, user) && asset.pid !== trtcIdForUser(user.id)) {
      return forbidden(res, '只能下载自己的音轨')
    }
    /* 导出格式：默认原始 webm；mp4 = AAC 转码（通用兼容），mkv = Opus 无损封装 */
    const format = String(url.searchParams.get('format') || 'webm').toLowerCase()
    const spec = AUDIO_FORMATS[format] || AUDIO_FORMATS.webm
    let source = null
    if (spec.ext === 'mp4' || spec.ext === 'mkv') {
      try {
        source = await ensureConvertedAsset(asset, spec.ext)
      } catch (err) {
        console.error('[voxnote-server] 音频转换失败', asset.id, spec.ext, err.message)
        const hint =
          err && err.code === 'ENOENT'
            ? '服务器未安装 ffmpeg，暂时只能导出原始 WebM'
            : '音频转换失败，请稍后重试或改用 WebM 原始格式'
        return sendError(res, 500, 50002, hint)
      }
    }
    const participants = meetingParticipants(meeting, listParticipants())
    const person = participants.find((item) => item.id === asset.pid)
    const fileName = `${titleBase(meeting)}_${safeFilePart(person ? person.name : '音轨')}_part${asset.part}.${spec.ext}`
    const now = new Date()
    const at = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
    const expiresAt = Date.now() + EXPORT_TTL_DAYS * 24 * 60 * 60 * 1000
    insertExport(
      meeting.id,
      {
        id: `exp_${stamp(now)}_a_${randomCode(3)}`,
        name: fileName,
        type: 'AUDIO',
        size: formatSize(source ? source.size : asset.sizeBytes || 0),
        at,
        status: 'done',
        expiresAt
      },
      JSON.stringify({ assetId: asset.id, meetingId: meeting.id, format: spec.ext })
    )
    return streamAsset(req, res, asset, fileName, source)
  }

  /* /v1/meetings/:id/asr/rerun —— 建会后识别任务
   * 识别在主持人客户端跑，服务端只负责建任务、派音轨、收回执 */
  if (rest.length === 3 && rest[1] === 'asr' && rest[2] === 'rerun') {
    if (method !== 'POST') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以发起会后识别')
    if (meeting.status === 'live') return sendError(res, 400, 40001, '会议还在进行中，结束后再发起识别')
    if (!countAssets(meeting.id)) return sendError(res, 400, 40001, '这场会议没有可识别的录音资产')

    const job = createAsrJob(meeting.id)
    const updated = applyJobToMeeting(job)
    publish(meeting.id, 'asr', { ...jobSummary(job), meetingStatus: updated.status })
    return sendOk(res, {
      jobId: job.id,
      queued: job.tracksTotal,
      job: jobSummary(job),
      meeting: forUser(updated, user)
    })
  }

  return sendError(res, 404, 40401, '接口不存在')
}

/* ---------- 静态托管：产品落地页 + 安装包（网页版已下线，不再回退到 SPA 入口） ---------- */
const STATIC_MIME = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8'
}

async function servePublic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  const indexFile = join(PUBLIC_DIR, 'index.html')
  try {
    const info = await stat(indexFile)
    if (!info.isFile()) return false
  } catch (e) {
    /* 没有落地页时只提供接口 */
    return false
  }

  /* 网页版时代的邀请链接 /j/<code>：跳到落地页并带上会议号，由页面提示用桌面端加入 */
  const legacy = /^\/j\/([0-9A-Za-z_-]+)\/?$/.exec(pathname)
  if (legacy) {
    const code = encodeURIComponent(decodeURIComponent(legacy[1]))
    res.writeHead(302, {
      ...SECURITY_HEADERS,
      Location: `/?join=${code}`
    })
    res.end()
    return true
  }

  let relative
  try {
    relative = decodeURIComponent(pathname.replace(/^\/+/, ''))
  } catch (e) {
    /* 非法百分号转义（如 /%E0%A4%A）返回 400，而不是冒泡成 500 */
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad Request')
    return true
  }
  const target = resolve(PUBLIC_DIR, relative)
  /* 防目录穿越：必须严格落在 PUBLIC_DIR 之内；带分隔符，避免 public2 这类同前缀兄弟目录 */
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + sep)) return false

  let filePath = indexFile
  let fileSize = 0
  let cache = 'no-cache'
  if (relative) {
    try {
      const info = await stat(target)
      if (!info.isFile()) return false
      filePath = target
      fileSize = info.size
      cache = /-[0-9a-zA-Z_-]{6,}\.(js|css)$/.test(relative)
        ? 'public, max-age=31536000, immutable'
        : 'no-cache'
    } catch (e) {
      /* 落地页没有前端路由，未知路径不再回退，交给调用方返回 404 */
      return false
    }
  } else {
    try {
      fileSize = (await stat(indexFile)).size
    } catch (e) {
      return false
    }
  }

  const ext = filePath === indexFile ? 'html' : filePath.split('.').pop().toLowerCase()
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
    'Cache-Control': cache,
    'Accept-Ranges': 'bytes'
  }

  /* 安装包是百兆级文件：支持单段 Range，浏览器可断点续传，
   * IDM / aria2 这类多线程工具也能分段并发（总速率仍受出口带宽约束） */
  let start = 0
  let end = fileSize - 1
  let status = 200
  const range = req.headers.range
  if (range && fileSize > 0) {
    const matched = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim())
    if (matched) {
      if (matched[1] !== '') {
        start = Number(matched[1])
        end = matched[2] === '' ? fileSize - 1 : Number(matched[2])
      } else if (matched[2] !== '') {
        /* bytes=-N 表示最后 N 字节 */
        start = Math.max(0, fileSize - Number(matched[2]))
        end = fileSize - 1
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
        res.writeHead(416, {
          ...SECURITY_HEADERS,
          'Content-Range': `bytes */${fileSize}`
        })
        res.end()
        return true
      }
      end = Math.min(end, fileSize - 1)
      status = 206
      headers['Content-Range'] = `bytes ${start}-${end}/${fileSize}`
    }
  }
  headers['Content-Length'] = fileSize === 0 ? 0 : end - start + 1
  res.writeHead(status, headers)
  if (req.method === 'HEAD' || fileSize === 0) {
    res.end()
    return true
  }
  createReadStream(filePath, { start, end }).pipe(res)
  return true
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const parts = url.pathname.split('/').filter(Boolean)

  /* 全局限流：安装包、录音回放、读写接口分别计数，超限直接 429 + Retry-After
   * 直连部署只认 socket 地址，X-Forwarded-For 可被伪造，不参与判断 */
  const ip = clientIp(req)
  const pathname = url.pathname
  const accessStartedAt = Date.now()
  res.voxUserId = ''
  res.voxMeetingId = ''
  res.voxRole = ''
  res.on('finish', () => {
    try {
      const ms = Date.now() - accessStartedAt
      const isMeetingApi = pathname === '/v1/meetings' || pathname.startsWith('/v1/meetings/')
      /* SSE 与心跳有专门的结构化日志，这里不再重复记录 */
      const isSse = req.method === 'GET' && /^\/v1\/meetings\/[^/]+\/events$/.test(pathname)
      const isHeartbeat = pathname.startsWith('/v1/meetings/') && pathname.endsWith('/heartbeat')
      if (isSse || isHeartbeat) return
      /* 会议接口全量记录；非会议接口只记录错误和慢请求，避免轮询日志淹没排障信息 */
      if (!isMeetingApi && res.statusCode < 400 && ms < 1500) return
      const fields = {
        method: req.method,
        path: pathname,
        status: res.statusCode,
        ms,
        aborted: Boolean(req.aborted)
      }
      if (res.voxUserId) fields.userId = res.voxUserId
      if (res.voxMeetingId) fields.meetingId = res.voxMeetingId
      if (res.voxRole) fields.role = res.voxRole
      if (isMeetingApi) fields.ip = ip
      const query = safeQueryOf(url)
      if (query) fields.query = query
      logEvent(res.statusCode >= 500 ? 'error' : 'info', 'http', fields)
    } catch (e) {
      /* 访问日志失败不影响响应 */
    }
  })
  const isAssetUpload = req.method === 'POST' && /^\/v1\/meetings\/[^/]+\/assets$/.test(pathname)
  const isCaptionStream = req.method === 'POST' && /^\/v1\/meetings\/[^/]+\/caption-stream$/.test(pathname)
  const rate = pathname.startsWith('/update/')
    ? { key: `rate:update:${ip}`, limit: RATE_UPDATE, windowMs: RATE_UPDATE_WINDOW_MS }
    : isAssetUpload
      ? { key: `rate:asset:${ip}`, limit: RATE_ASSET, windowMs: RATE_WINDOW_MS }
      : isCaptionStream
        ? { key: `rate:caption:${ip}`, limit: RATE_CAPTION, windowMs: RATE_WINDOW_MS }
        : pathname.startsWith('/v1/asr/')
          ? { key: `rate:asr:${ip}`, limit: RATE_ASR, windowMs: RATE_WINDOW_MS }
          : /\/assets\/[^/]+\/(file|download)$/.test(pathname)
            ? { key: `rate:media:${ip}`, limit: RATE_MEDIA, windowMs: RATE_WINDOW_MS }
            : req.method === 'GET' || req.method === 'HEAD'
              ? { key: `rate:read:${ip}`, limit: RATE_READ, windowMs: RATE_WINDOW_MS }
              : { key: `rate:write:${ip}`, limit: RATE_WRITE, windowMs: RATE_WINDOW_MS }
  const quota = consume(rate.key, rate.limit, rate.windowMs)
  if (!quota.allowed) {
    res.writeHead(429, {
      ...CORS_HEADERS,
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Retry-After': String(quota.retryAfterSec)
    })
    res.end(JSON.stringify({ code: 42901, message: `请求过于频繁，请 ${retryText(quota.retryAfterSec)}后再试` }))
    return
  }

  try {
    if (parts[0] !== 'v1') {
      if (await servePublic(req, res, url.pathname)) return
      return sendError(res, 404, 40401, '接口不存在')
    }

    const resource = parts[1]
    const rest = parts.slice(2)

    /* GET /v1/health */
    if (resource === 'health' && rest.length === 0) {
      if (req.method !== 'GET') return methodNotAllowed(res)
      return sendOk(res, { ok: true, ts: Date.now() })
    }

    /* 账号：注册 / 登录 / 当前用户 */
    if (resource === 'auth' && rest.length === 1 && (rest[0] === 'register' || rest[0] === 'login')) {
      if (req.method !== 'POST') return methodNotAllowed(res)

      const isRegister = rest[0] === 'register'
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')

      /* 注册按 IP 计，成功也占配额，防止脚本刷号 */
      if (isRegister) {
        const key = `register:${ip}`
        const state = blocked(key, REGISTER_MAX_ATTEMPTS, REGISTER_WINDOW_MS)
        if (state.blocked) {
          return sendError(res, 429, 42901, `尝试过于频繁，请 ${retryText(state.retryAfterSec)}后再试`)
        }
        try {
          const result = register(body)
          hit(key, REGISTER_WINDOW_MS)
          return sendOk(res, result)
        } catch (err) {
          hit(key, REGISTER_WINDOW_MS)
          return sendError(res, err.status || 400, 40101, err.message)
        }
      }

      /* 登录双桶：同一账号 5 次、同一 IP 累计 20 次；
       * 成功只清账号桶，避免拿一个有效账号把 IP 计数清零后继续撞库 */
      const username = String((body && body.username) || '').trim().toLowerCase().slice(0, 64)
      const accountKey = `login:${ip}:${username}`
      const ipKey = `login-ip:${ip}`
      const accountState = blocked(accountKey, LOGIN_MAX_FAILS, LOGIN_WINDOW_MS)
      if (accountState.blocked) {
        return sendError(res, 429, 42901, `尝试过于频繁，请 ${retryText(accountState.retryAfterSec)}后再试`)
      }
      const ipState = blocked(ipKey, LOGIN_IP_MAX_FAILS, LOGIN_WINDOW_MS)
      if (ipState.blocked) {
        return sendError(res, 429, 42901, `尝试过于频繁，请 ${retryText(ipState.retryAfterSec)}后再试`)
      }

      try {
        const result = login(body)
        reset(accountKey)
        return sendOk(res, result)
      } catch (err) {
        if (err.status === 401) {
          hit(accountKey, LOGIN_WINDOW_MS)
          hit(ipKey, LOGIN_WINDOW_MS)
        }
        return sendError(res, err.status || 400, 40101, err.message)
      }
    }

    if (resource === 'auth' && rest.length === 1 && rest[0] === 'me') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      return sendOk(res, { user })
    }

    /* /v1/me/settings —— 账号级保留策略：到期由服务端巡检真实清理，不再是界面上的估算
     * retentionDays=0 表示永久保留，1~3650 按天算 */
    if (resource === 'me' && rest.length === 1 && rest[0] === 'settings') {
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      if (req.method === 'GET') return sendOk(res, { retentionDays: getUserRetention(user.id) })
      if (req.method !== 'PATCH') return methodNotAllowed(res)
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const raw = body.retentionDays === 'forever' ? 0 : Number(body.retentionDays)
      if (!Number.isFinite(raw) || raw < 0 || raw > 3650) {
        return sendError(res, 400, 40001, '保留天数需在 0~3650 之间（0 表示永久）')
      }
      return sendOk(res, { retentionDays: setUserRetention(user.id, raw) })
    }

    /* PATCH /v1/me/profile —— 更新个人资料（用户名 / 显示名称 / 简介 / 头像 data URL）
     * 日志只记录改动字段与结果，不记录头像内容与简介正文 */
    if (resource === 'me' && rest.length === 1 && rest[0] === 'profile') {
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      if (req.method !== 'PATCH') return methodNotAllowed(res)
      const body = await readBody(req, PROFILE_BODY_BYTES)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON 或内容过大')
      try {
        const result = updateProfile(user.id, body)
        logEvent('info', 'profile_update', {
          userId: user.id,
          changed: result.changed,
          hasAvatar: Boolean(result.user.avatar)
        })
        return sendOk(res, { user: result.user })
      } catch (err) {
        logEvent('info', 'profile_update_failed', {
          userId: user.id,
          status: err.status || 400,
          reason: err.message
        })
        return sendError(res, err.status || 400, 40001, err.message)
      }
    }

    /* POST /v1/me/password —— 修改密码：返回新令牌，其它设备的旧令牌立即失效 */
    if (resource === 'me' && rest.length === 1 && rest[0] === 'password') {
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      if (req.method !== 'POST') return methodNotAllowed(res)
      const key = `password:${user.id}`
      const state = blocked(key, PASSWORD_MAX_FAILS, PASSWORD_WINDOW_MS)
      if (state.blocked) {
        return sendError(res, 429, 42901, `尝试过于频繁，请 ${retryText(state.retryAfterSec)}后再试`)
      }
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      try {
        const result = changePassword(user.id, body)
        reset(key)
        logEvent('info', 'password_change', { userId: user.id })
        return sendOk(res, result)
      } catch (err) {
        if (err.message === '当前密码不正确') hit(key, PASSWORD_WINDOW_MS)
        logEvent('info', 'password_change_failed', {
          userId: user.id,
          status: err.status || 400,
          reason: err.message
        })
        return sendError(res, err.status || 400, 40001, err.message)
      }
    }

    /* GET /v1/search?q=&limit=&offset= —— 跨会议搜索字幕（FTS5，只搜当前账号可见且未过期的会议） */
    if (resource === 'search' && rest.length === 0) {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const q = String(url.searchParams.get('q') || '').trim()
      if (!q) return sendOk(res, { total: 0, items: [], q: '' })
      const limit = Number(url.searchParams.get('limit')) || 20
      const offset = Number(url.searchParams.get('offset')) || 0
      const result = searchSegmentsForUser(user.id, q, { limit, offset })
      /* 补上说话人姓名与会议角色，前端直接展示 */
      const items = result.items.map((item) => {
        const meeting = getMeeting(item.meetingId)
        const participants = meeting ? meetingParticipants(meeting, listParticipants()) : listParticipants()
        const person = participants.find((entry) => entry.id === item.pid)
        return { ...item, speakerName: person ? person.name : '未知说话人' }
      })
      return sendOk(res, { total: result.total, items, q })
    }

    /* 入会凭证：UserSig 只由服务端签发，SecretKey 不出服务端 */
    if (resource === 'rtc' && rest.length === 1 && rest[0] === 'credential') {
      if (req.method !== 'POST' && req.method !== 'GET') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const config = readTrtcConfig()
      if (!config) return sendError(res, 503, 50002, '服务端未配置 TRTC 凭据（TRTC_SDK_APP_ID / TRTC_SECRET_KEY）')
      const trtcUserId = `u_${user.id.replace(/-/g, '').slice(0, 16)}`
      const expireSec = 3600
      return sendOk(res, {
        sdkAppId: config.sdkAppId,
        userId: trtcUserId,
        userSig: genUserSig({ sdkAppId: config.sdkAppId, secretKey: config.secretKey, userId: trtcUserId, expireSec }),
        expireSec,
        displayName: user.displayName
      })
    }

    if (resource === 'meetings') {
      /* 会议是账号数据：所有会议接口都要求登录，按账号隔离 */
      let user = userFromToken(req.headers.authorization)
      /* EventSource 与 <audio src> 带不了请求头，只对事件流和录音回放放行 ?token= */
      if (
        !user &&
        (rest[1] === 'events' || (rest.length === 4 && rest[1] === 'assets' && (rest[3] === 'file' || rest[3] === 'download')))
      ) {
        user = userFromToken(`Bearer ${url.searchParams.get('token') || ''}`)
      }
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      return await handleMeetings(req, res, rest, url, user)
    }

    /* 会后识别 worker：主持人客户端领任务、回执结果，识别本身不在服务端跑 */
    if (resource === 'asr') {
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')

      /* GET /v1/asr/next —— 领一路待识别音轨 */
      if (rest.length === 1 && rest[0] === 'next') {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const claimed = claimAsrTrack(user.id)
        if (!claimed) return sendOk(res, { job: null, track: null })
        const asset = findAsset(claimed.assetId)
        return sendOk(res, {
          job: jobSummary(getAsrJob(claimed.jobId)),
          track: {
            jobId: claimed.jobId,
            meetingId: claimed.meetingId,
            assetId: claimed.assetId,
            pid: asset ? asset.pid : '',
            part: asset ? asset.part : 1,
            offsetMs: asset ? asset.offsetMs : 0,
            durationMs: asset ? asset.durationMs : 0,
            url: `/v1/meetings/${claimed.meetingId}/assets/${claimed.assetId}/file`
          }
        })
      }

      /* POST /v1/asr/progress —— 回执一路音轨的阶段与进度（0-99）
       * 阶段：starting / downloading / decoding / loading / recognizing / saving */
      if (rest.length === 1 && rest[0] === 'progress') {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')

        const jobId = String(body.jobId || '')
        const assetId = String(body.assetId || '')
        const job = getAsrJob(jobId)
        if (!job) return sendError(res, 404, 40401, '识别任务不存在')
        const meeting = getMeeting(job.meetingId)
        if (!meeting) return sendError(res, 404, 40401, '会议不存在')
        if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以上报识别进度')

        const track = job.tracks.find((item) => item.assetId === assetId)
        if (!track) return sendError(res, 404, 40401, '这一路音轨不在任务里')
        /* 已结束的音轨忽略迟到进度，避免把进度回退 */
        if (track.status !== 'running') {
          return sendOk(res, { job: jobSummary(job), meeting: forUser(meeting, user), ignored: true })
        }

        const updatedJob = updateAsrProgress(jobId, assetId, {
          progress: body.progress,
          stage: body.stage,
          etaSec: body.etaSec,
          speed: body.speed
        })
        if (!updatedJob) {
          return sendOk(res, { job: jobSummary(getAsrJob(jobId)), meeting: forUser(meeting, user), ignored: true })
        }
        const updatedMeeting = applyJobToMeeting(updatedJob)
        const summary = jobSummary(updatedJob)
        publish(meeting.id, 'asr', { ...summary, meetingStatus: updatedMeeting.status })
        return sendOk(res, { job: summary, meeting: forUser(updatedMeeting, user) })
      }

      /* POST /v1/asr/result —— 回执一路音轨的识别结果（text 或 error 二选一） */
      if (rest.length === 1 && rest[0] === 'result') {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')

        const jobId = String(body.jobId || '')
        const assetId = String(body.assetId || '')
        const job = getAsrJob(jobId)
        if (!job) return sendError(res, 404, 40401, '识别任务不存在')
        const meeting = getMeeting(job.meetingId)
        if (!meeting) return sendError(res, 404, 40401, '会议不存在')
        if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以回执识别结果')

        const track = job.tracks.find((item) => item.assetId === assetId)
        if (!track) return sendError(res, 404, 40401, '这一路音轨不在任务里')
        if (track.status === 'done' || track.status === 'failed') {
          return sendOk(res, { job: jobSummary(job), meeting: forUser(meeting, user), duplicate: true })
        }

        const failed = Boolean(body.error)
        let inserted = 0
        if (!failed) {
          const list = Array.isArray(body.segments) ? body.segments : []
          if (list.length > MAX_SEGMENT_BATCH) {
            return sendError(res, 400, 40001, `一次最多写入 ${MAX_SEGMENT_BATCH} 个片段`)
          }
          const normalized = normalizeSegments(list)
          if (normalized.error) return sendError(res, 400, 40001, normalized.error)
          /* 同一路音轨重跑时先清旧结果，避免片段重复 */
          deleteSegmentsByAsset(meeting.id, assetId)
          inserted = insertSegments(meeting.id, normalized.rows)
        }

        const finished = finishAsrTrack(jobId, assetId, { error: failed ? String(body.error) : '' })
        const updated = applyJobToMeeting(finished)
        publish(meeting.id, 'asr', { ...jobSummary(finished), meetingStatus: updated.status })
        /* 全部音轨识别完成：自动排队生成本地 AI 纪要与章节 */
        if (finished.status === 'done' || finished.status === 'partial') {
          scheduleMinutes(meeting.id)
        }
        return sendOk(res, { job: jobSummary(finished), meeting: forUser(updated, user), inserted })
      }

      return sendError(res, 404, 40401, '接口不存在')
    }

    /* POST /v1/segments/batch
     * 批量定稿 / 批量解锁 / 批量改说话人 / 撤销重做都走这里；
     * 逐条处理，单条失败不拖累整批，客户端按 skipped 提示 */
    if (resource === 'segments' && rest.length === 1 && rest[0] === 'batch') {
      if (req.method !== 'POST') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const list = Array.isArray(body.items) ? body.items : []
      if (!list.length) return sendError(res, 400, 40001, '没有要更新的片段')
      if (list.length > MAX_SEGMENT_BATCH) {
        return sendError(res, 400, 40001, `一次最多更新 ${MAX_SEGMENT_BATCH} 个片段`)
      }

      const editor = { id: user.id, name: user.displayName || user.username }
      const updated = []
      const skipped = []
      for (const source of list) {
        const item = source || {}
        const id = String(item.id || '')
        if (!id) {
          skipped.push({ id: '', message: '缺少片段 ID' })
          continue
        }
        const built = segmentPatchFrom(item)
        if (built.error) {
          skipped.push({ id, message: built.error })
          continue
        }
        if (!Object.keys(built.patch).length) {
          skipped.push({ id, message: '没有可更新的字段' })
          continue
        }
        const target = findSegment(id)
        if (!target) {
          skipped.push({ id, message: '片段不存在' })
          continue
        }
        const targetMeeting = getMeeting(target.meetingId)
        if (!targetMeeting || !isMember(targetMeeting, user)) {
          skipped.push({ id, message: '无权修改该片段' })
          continue
        }
        const denied = segmentEditDenied(targetMeeting, user, target, built.patch)
        if (denied) {
          skipped.push({ id, code: 40301, message: denied })
          continue
        }
        const result = updateSegment(id, built.patch, editor)
        if (result.error === 'conflict') {
          skipped.push({ id, code: 40902, message: '这段字幕已被其他人改动，请刷新后再试' })
          continue
        }
        if (result.error === 'locked') {
          skipped.push({ id, code: 40901, message: '这段字幕已定稿锁定，需先解锁再修改' })
          continue
        }
        if (result.error) {
          skipped.push({ id, message: '片段不存在' })
          continue
        }
        updated.push(segmentView(result.segment))
      }
      return sendOk(res, { updated, skipped })
    }

    /* GET /v1/segments/:id/revisions —— 最近 20 次修订（新的在前） */
    if (resource === 'segments' && rest.length === 2 && rest[1] === 'revisions') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const target = findSegment(rest[0])
      if (!target) return sendError(res, 404, 40401, '片段不存在')
      const targetMeeting = getMeeting(target.meetingId)
      if (!targetMeeting || !isMember(targetMeeting, user)) return forbidden(res)
      return sendOk(res, listSegmentRevisions(rest[0], 20))
    }

    /* PATCH /v1/segments/:id
     * 定稿（finalText）、时间微调（start/end）、锁定与解锁（locked）、
     * 纠正说话人（pid）都落到这里；已锁定片段再改正文返回 409，客户端需先解锁 */
    if (resource === 'segments' && rest.length === 1) {
      if (req.method !== 'PATCH') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')

      const target = findSegment(rest[0])
      if (!target) return sendError(res, 404, 40401, '片段不存在')
      const targetMeeting = getMeeting(target.meetingId)
      if (!targetMeeting || !isMember(targetMeeting, user)) return forbidden(res)

      const built = segmentPatchFrom(body)
      if (built.error) return sendError(res, 400, 40001, built.error)
      if (!Object.keys(built.patch).length) return sendError(res, 400, 40001, '没有可更新的字段')
      const denied = segmentEditDenied(targetMeeting, user, target, built.patch)
      if (denied) return forbidden(res, denied)

      const editor = { id: user.id, name: user.displayName || user.username }
      const result = updateSegment(rest[0], built.patch, editor)
      if (result.error === 'not_found') return sendError(res, 404, 40401, '片段不存在')
      if (result.error === 'conflict') {
        return sendError(res, 409, 40902, '这段字幕已被其他人改动，请刷新后再试')
      }
      if (result.error === 'locked') {
        return sendError(res, 409, 40901, '这段字幕已定稿锁定，需先解锁再修改')
      }

      return sendOk(res, segmentView(result.segment))
    }

    /* GET /v1/exports/:id/download */
    if (resource === 'exports' && rest.length === 2 && rest[1] === 'download') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const item = findExport(rest[0])
      if (!item) return sendError(res, 404, 40401, '导出文件不存在')
      const itemMeeting = getMeeting(item.meeting_id)
      if (!itemMeeting || !isMember(itemMeeting, user)) return forbidden(res)
      /* 历史导出只保留 7 天 */
      if (item.expires_at && Date.now() > item.expires_at) {
        return sendError(res, 410, 41001, '导出文件已过期（默认保留 7 天），请重新导出')
      }

      let content = getExportContent(item.id)
      if (item.type === 'PNG') {
        if (typeof content !== 'string' || !content) return sendError(res, 404, 40401, '导出文件不存在')
        const bytes = Buffer.from(content, 'base64')
        res.writeHead(200, {
          ...CORS_HEADERS,
          'Content-Type': 'image/png',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
          'Content-Length': bytes.length
        })
        res.end(bytes)
        return undefined
      }
      /* 原始分轨音频导出记录：内容存的是 { assetId, format } 或 { combined: true, format }，
       * 下载时回到录音文件流 / 转换文件 / 合并多音轨缓存 */
      if (item.type === 'AUDIO') {
        let meta = {}
        try {
          meta = JSON.parse(content || '{}') || {}
        } catch (e) {
          meta = {}
        }
        /* 合并多音轨：包含全部参会者声音，只允许主持人下载 */
        if (meta.combined) {
          if (!isHost(itemMeeting, user)) return forbidden(res, '只有主持人可以下载合并音轨')
          const mixFormat = String(meta.format || 'mp4').toLowerCase() === 'mkv' ? 'mkv' : 'mp4'
          let mixed = null
          try {
            mixed = await ensureMeetingAudioMix(itemMeeting, mixFormat)
          } catch (err) {
            if (err && err.code === 'NO_TRACKS') {
              return sendError(res, 400, 40001, '这场会议没有可合并的音轨')
            }
            console.error('[voxnote-server] 多音轨合并失败', item.meeting_id, mixFormat, err && err.message)
            return sendError(res, 500, 50002, '多音轨文件生成失败，请回到导出页重新导出')
          }
          return streamAsset(req, res, { id: 'mix' }, item.name, mixed)
        }
        const assetId = meta.assetId || ''
        const format = String(meta.format || 'webm').toLowerCase()
        const asset = assetId ? findAsset(assetId) : null
        if (!asset || asset.meetingId !== item.meeting_id) {
          return sendError(res, 404, 40401, '录音文件不存在')
        }
        /* 导出历史同样按原始音频权限校验：主持人全部，参会者仅本人 */
        if (!isHost(itemMeeting, user) && asset.pid !== trtcIdForUser(user.id)) {
          return forbidden(res, '只能下载自己的音轨')
        }
        let source = null
        if (format === 'mp4' || format === 'mkv') {
          try {
            source = await ensureConvertedAsset(asset, format)
          } catch (err) {
            console.error('[voxnote-server] 音频转换失败', asset.id, format, err.message)
            return sendError(res, 500, 50002, '音频转换失败，请回到导出页重新下载')
          }
        }
        return streamAsset(req, res, asset, item.name, source)
      }

      if (typeof content !== 'string') {
        const meeting = getMeeting(item.meeting_id)
        const segments = listSegments(item.meeting_id)
        const participants = meeting
          ? meetingParticipants(meeting, listParticipants())
          : listParticipants()
        if (item.type === 'SRT') content = buildSrt(segments, participants, {})
        else if (item.type === 'ASS') content = buildAss(segments, participants, {})
        else if (item.type === 'TXT') content = buildTxt(segments, participants, {})
        else if (item.type === 'MD') content = buildMarkdown(segments, participants, { title: meeting ? meeting.title : '会议' })
        else return sendError(res, 404, 40401, '导出文件不存在')
      }

      const contentType = item.type === 'MD' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8'
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
        'Content-Length': Buffer.byteLength(content)
      })
      res.end(content)
      return undefined
    }

    return sendError(res, 404, 40401, '接口不存在')
  } catch (err) {
    console.error('[voxnote-server]', err)
    logEvent('error', 'request_error', {
      method: req.method,
      path: url.pathname,
      userId: res.voxUserId || '',
      meetingId: res.voxMeetingId || '',
      error: String((err && err.message) || err || '').slice(0, 300),
      stack: err && err.stack ? String(err.stack).split('\n').slice(0, 6).join('\n') : ''
    })
    return sendError(res, 500, 50001, '服务器内部错误')
  }
})

/* 结束与掉线规则：单场最长 4 小时；主持人掉线先播报“网络重连中”（默认 45 秒），
 * 超过 120 秒仍未恢复才判异常结束（可用环境变量缩短，便于联调） */
const MAX_MEETING_MS = Number(process.env.MAX_MEETING_MS) || 4 * 60 * 60 * 1000
const HOST_OFFLINE_MS = Number(process.env.HOST_OFFLINE_MS) || 120 * 1000
const HOST_OFFLINE_SOFT_MS = Math.min(
  Number(process.env.HOST_OFFLINE_SOFT_MS) || 45 * 1000,
  Math.max(1000, Math.floor(HOST_OFFLINE_MS / 2))
)
const SWEEP_INTERVAL_MS = Number(process.env.SWEEP_INTERVAL_MS) || 15 * 1000
/* 已向全员播报过“主持人网络重连中”的会议，恢复后再播报一次“已重新连接” */
const hostOfflineNotified = new Set()

function sweepLiveMeetings() {
  const now = Date.now()
  listLiveMeetings().forEach((meeting) => {
    const started = meeting.startedMs || 0
    if (!started) return
    const seen = meeting.hostSeenMs || started
    let reason = ''
    let durationSec = 0
    if (now - started > MAX_MEETING_MS) {
      reason = 'max_duration'
      durationSec = Math.round(MAX_MEETING_MS / 1000)
    } else if (seen && now - seen > HOST_OFFLINE_MS) {
      reason = 'host_offline'
      durationSec = Math.round((now - started) / 1000)
    }
    if (!reason) {
      /* 短暂抖动：先播报重连提示，不等同于结束会议 */
      const offline = Boolean(seen) && now - seen > HOST_OFFLINE_SOFT_MS
      if (offline && !hostOfflineNotified.has(meeting.id)) {
        hostOfflineNotified.add(meeting.id)
        publish(meeting.id, 'meeting', { status: 'live', hostOffline: true, at: now })
        logEvent('warn', 'host_offline_soft', {
          meetingId: meeting.id,
          ownerId: meeting.ownerId,
          startedMs: started,
          hostSeenMs: seen,
          offlineMs: now - seen,
          thresholdMs: HOST_OFFLINE_SOFT_MS
        })
      } else if (!offline && hostOfflineNotified.has(meeting.id)) {
        hostOfflineNotified.delete(meeting.id)
        publish(meeting.id, 'meeting', { status: 'live', hostOffline: false, at: now })
        logEvent('info', 'host_offline_recovered', {
          meetingId: meeting.id,
          ownerId: meeting.ownerId,
          offlineMs: now - seen
        })
      }
      return
    }

    hostOfflineNotified.delete(meeting.id)
    updateMeeting(meeting.id, {
      status: 'ended_unexpected',
      durationSec,
      participants: Math.max(1, meeting.members.length)
    })
    setCurrentMeeting('', durationSec)
    publish(meeting.id, 'meeting', {
      status: 'ended_unexpected',
      reason,
      durationSec,
      offlineSec: reason === 'host_offline' ? Math.round(HOST_OFFLINE_MS / 1000) : undefined
    })
    logEvent('warn', 'meeting_ended_unexpected', {
      meetingId: meeting.id,
      ownerId: meeting.ownerId,
      reason,
      durationSec,
      startedMs: started,
      hostSeenMs: seen,
      offlineMs: now - seen,
      thresholdMs: reason === 'host_offline' ? HOST_OFFLINE_MS : MAX_MEETING_MS,
      offlineSec: reason === 'host_offline' ? Math.round(HOST_OFFLINE_MS / 1000) : undefined
    })
  })
}

const sweepTimer = setInterval(sweepLiveMeetings, SWEEP_INTERVAL_MS)
sweepTimer.unref()

/* 保留策略巡检：主持人账号设置的保留天数到期后，真实删掉录音与文本，
 * 只保留会议标题、时间与成员名单（详情页按 expired 展示） */
const RETENTION_SWEEP_MS = Number(process.env.RETENTION_SWEEP_MS) || 60 * 60 * 1000

function sweepRetention() {
  const now = Date.now()
  listRetentionCandidates().forEach((item) => {
    if (!item.retentionDays || !item.baseMs) return
    if (now - item.baseMs < item.retentionDays * 24 * 60 * 60 * 1000) return
    try {
      const paths = purgeMeetingData(item.id)
      updateMeeting(item.id, { status: 'expired' })
      paths.forEach((file) => unlink(file).catch(() => {}))
      rm(join(UPLOAD_DIR, item.id), { recursive: true, force: true }).catch(() => {})
      console.log(
        `[voxnote-server] 保留到期清理 ${item.id}（${item.retentionDays} 天，${paths.length} 个录音文件）`
      )
    } catch (err) {
      console.error('[voxnote-server] 保留清理失败', item.id, err.message)
    }
  })
}

const retentionTimer = setInterval(sweepRetention, RETENTION_SWEEP_MS)
retentionTimer.unref()
/* 启动后先跑一次，避免长时间不重启时永远等不到巡检 */
const retentionBoot = setTimeout(sweepRetention, 10 * 1000)
retentionBoot.unref()

server.listen(PORT, '0.0.0.0', () => {
  console.log(`voxnote-server listening on http://localhost:${PORT}`)
  logEvent('info', 'server_start', {
    port: PORT,
    hostOfflineSoftMs: HOST_OFFLINE_SOFT_MS,
    hostOfflineMs: HOST_OFFLINE_MS,
    sweepIntervalMs: SWEEP_INTERVAL_MS,
    maxMeetingMs: MAX_MEETING_MS
  })
})
