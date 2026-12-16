/* 声笺 · 接口服务（Node 内置模块 + node:sqlite）
 * 启动：node index.js   端口：process.env.PORT || 8787   数据库：VOXNOTE_DB 或同目录 voxnote.db
 */
import http from 'node:http'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm, stat, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { buildMeetingDetail } from './detail.js'
import { buildSrt, buildAss } from './exporters.js'
import { eventFrame, publish, subscribe } from './events.js'
import {
  addMeetingMember,
  appendAssetChunk,
  countSubtitles,
  deleteMeeting,
  deleteSegmentsByAsset,
  findAsset,
  findAssetByPart,
  findExport,
  findLiveMeetingForUser,
  findMeetingByCode,
  getCurrentMeeting,
  getExportContent,
  getMeeting,
  insertAsset,
  insertExport,
  insertMeeting,
  insertSegments,
  insertSubtitle,
  listAssetPaths,
  listAssets,
  listExports,
  listMeetingNos,
  listMeetingsForUser,
  listParticipants,
  listSegments,
  listSubtitles,
  setCurrentMeeting,
  updateMeeting,
  updateSegment
} from './db.js'
import { login, register, userFromToken } from './auth.js'
import { blocked, hit, reset, retryText } from './limiter.js'
import { genUserSig, readTrtcConfig } from './sig.js'
import { newMeetingNo, parseJoinCode } from './meetingNo.js'

const PORT = Number(process.env.PORT) || 8787

/* 账号接口的频率限制：登录按失败次数算，注册按尝试次数算 */
const LOGIN_MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS) || 5
const LOGIN_WINDOW_MS = Number(process.env.LOGIN_WINDOW_MS) || 15 * 60 * 1000
const REGISTER_MAX_ATTEMPTS = Number(process.env.REGISTER_MAX_ATTEMPTS) || 3
const REGISTER_WINDOW_MS = Number(process.env.REGISTER_WINDOW_MS) || 60 * 60 * 1000

/* 字幕写入限制：一次批量上限与单条字数，避免客户端误传超大请求 */
const MAX_SUBTITLE_BATCH = Number(process.env.SUBTITLE_MAX_BATCH) || 50
const MAX_SUBTITLE_TEXT = Number(process.env.SUBTITLE_MAX_TEXT) || 500
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES) || 256 * 1024
/* 单场人数上限（含主持人）与邀请链接有效期 */
const MAX_MEETING_MEMBERS = Number(process.env.MAX_MEETING_MEMBERS) || 10

/* 会后识别结果：一次写入的片段上限、单段文本长度 */
const MAX_SEGMENT_BATCH = Number(process.env.SEGMENT_MAX_BATCH) || 500
const MAX_SEGMENT_TEXT = Number(process.env.SEGMENT_MAX_TEXT) || 1000

/* 录音资产：单段上限 300 MB（约 20 小时 32 kbps），落盘目录默认在数据库同级的 uploads/ */
const MAX_ASSET_BYTES = Number(process.env.ASSET_MAX_BYTES) || 300 * 1024 * 1024
const UPLOAD_DIR = resolve(process.env.VOXNOTE_UPLOAD_DIR || join(process.cwd(), 'uploads'))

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

function pad(value) {
  return String(value).padStart(2, '0')
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...CORS_HEADERS,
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

async function streamAsset(res, asset) {
  try {
    const info = await stat(asset.filePath)
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': asset.mime || 'application/octet-stream',
      'Content-Length': info.size,
      'Content-Disposition': `inline; filename="${asset.id}.webm"`
    })
    createReadStream(asset.filePath).pipe(res)
  } catch (e) {
    sendError(res, 404, 40401, '录音文件不存在')
  }
}

function methodNotAllowed(res) {
  sendError(res, 405, 40001, '不支持的请求方法')
}

/* 空 body 视为 {}；非法 JSON 返回 null */
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      /* 字幕写入是唯一的批量写入接口，超过上限直接拒绝，避免超大请求体吃内存 */
      if (size > MAX_BODY_BYTES) {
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

/* 会议成员 → 带颜色的参会者对象 */
function meetingParticipants(meeting, participants) {
  const members = meeting && meeting.members && meeting.members.length ? meeting.members : []
  const list = members
    .map((name, index) => {
      const person = participants.find((item) => item.name === name)
      if (person) return { ...person }
      return { id: `p${index + 1}`, name, role: '参会者', c: '#8E8E93', muted: false }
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

/* 返回给调用方的会议带上当前用户的角色，列表和详情共用 */
function forUser(meeting, user) {
  return { ...meeting, role: isHost(meeting, user) ? 'host' : 'member' }
}

function forbidden(res, message = '无权访问该会议') {
  return sendError(res, 403, 40302, message)
}

function titleBase(meeting) {
  const base = String((meeting && meeting.title) || '会议').split('·')[0].trim()
  const safe = base.replace(/[\\/:*?"<>|]/g, '')
  return safe || '会议'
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

function createMeeting(body, user) {
  const now = new Date()
  const hh = pad(now.getHours())
  const mm = pad(now.getMinutes())
  const id = `m_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${hh}${mm}${pad(now.getSeconds())}`
  const meetingNo = newMeetingNo(listMeetingNos())
  const inviteCode = randomCode(6)
  const host = user.displayName || user.username

  const meeting = insertMeeting({
    id,
    title: (typeof body.title === 'string' && body.title.trim()) || `${host}的会议`,
    status: 'scheduled',
    ownerId: user.id,
    memberIds: [user.id],
    day: String(now.getDate()),
    month: `${now.getMonth() + 1}月`,
    startedAt: `今天 ${hh}:${mm}`,
    durationSec: 0,
    participants: 0,
    segments: 0,
    recording: Boolean(body.recording),
    captions: Boolean(body.captions),
    inviteCode,
    meetingNo,
    roomId: meetingNo,
    locked: false,
    invite: `https://voxnote.app/j/${inviteCode}`,
    members: [host]
  })

  return { meetingId: meeting.id, roomId: meeting.roomId, inviteCode, meetingNo, meeting }
}

async function handleMeetings(req, res, rest, url, user) {
  const method = req.method

  /* /v1/meetings：只返回当前账号发起或参与过的会议 */
  if (rest.length === 0) {
    if (method === 'GET') {
      return sendOk(res, listMeetingsForUser(user.id).map((item) => forUser(item, user)))
    }
    if (method === 'POST') {
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      return sendOk(res, createMeeting(body, user))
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
    if (meeting.status === 'ready' || meeting.status === 'ended') {
      return sendError(res, 400, 40002, '会议已结束，可查看纪要与导出')
    }
    if (!isMember(meeting, user) && meeting.memberIds.length >= MAX_MEETING_MEMBERS) {
      return sendError(res, 403, 40304, `房间已满（${meeting.memberIds.length}/${MAX_MEETING_MEMBERS}）`)
    }
    if (meeting.locked && !isMember(meeting, user)) {
      return sendError(res, 403, 40303, '主持人已锁定会议，暂时无法加入')
    }
    const updated = addMeetingMember(meeting.id, user.id, user.displayName || user.username)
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
      subtitles: listSubtitles(meeting.id, 0).items
    })
  }

  const meeting = getMeeting(rest[0])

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
      const detail = buildMeetingDetail(meeting, listParticipants())
      return sendOk(res, {
        meeting: forUser(meeting, user),
        stats: detail.stats,
        participants: detail.participants,
        assets: detail.assets,
        events: detail.events
      })
    }

    /* /v1/meetings/:id/start | /v1/meetings/:id/end */
    if (sub === 'start' || sub === 'end') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以开始或结束会议')
      const now = new Date()
      if (sub === 'start') {
        const updated = updateMeeting(meeting.id, {
          status: 'live',
          startedAt: `今天 ${pad(now.getHours())}:${pad(now.getMinutes())}`,
          durationSec: 0,
          participants: Math.max(1, meeting.members.length)
        })
        setCurrentMeeting(meeting.id, 0)
        return sendOk(res, { meeting: forUser(updated, user) })
      }
      const body = (await readBody(req)) || {}
      const raw = Number(body.durationSec)
      const durationSec = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
      const updated = updateMeeting(meeting.id, {
        status: 'ready',
        durationSec,
        participants: Math.max(1, meeting.members.length),
        locked: false
      })
      setCurrentMeeting('', durationSec)
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/lock  主持人锁定后其他人无法加入 */
    if (sub === 'lock') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以锁定会议')
      const body = (await readBody(req)) || {}
      const updated = updateMeeting(meeting.id, { locked: Boolean(body.locked) })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/timeline?source=post|realtime */
    if (sub === 'timeline') {
      if (method !== 'GET') return methodNotAllowed(res)
      const durationSec = meeting.durationSec || getCurrentMeeting().durationSec
      return sendOk(res, {
        meeting: forUser(meeting, user),
        participants: meetingParticipants(meeting, listParticipants()),
        segments: listSegments(meeting.id),
        durationSec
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

        rows.forEach((row) => insertSubtitle(meeting.id, row))
        /* 落库后立刻推给房间里的长连接，其他人不用等下一轮轮询 */
        rows.forEach((row) => publish(meeting.id, 'caption', row))
        return sendJson(res, 201, {
          code: 0,
          data: { inserted: rows.length, cursor: countSubtitles(meeting.id) }
        })
      }
      return methodNotAllowed(res)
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
          const asset = appendAssetChunk(existing.id, {
            sizeBytes,
            durationMs: Math.max(existing.durationMs, offsetMs + durationMs),
            seq
          })
          return sendJson(res, 201, { code: 0, data: asset })
        }

        const asset = insertAsset(meeting.id, {
          id,
          pid,
          part,
          offsetMs,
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
      publish(meeting.id, 'recording', { recording: on, at: Date.now() })
      return sendOk(res, { meeting: forUser(updated, user) })
    }

    /* /v1/meetings/:id/events —— SSE：字幕与录音状态实时推送
     * EventSource 不能带 Authorization，这里允许 ?token= 传登录令牌；断线重连带 ?after= 补齐 */
    if (sub === 'events') {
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

      const backlog = listSubtitles(meeting.id, start)
      backlog.items.forEach((item) => res.write(eventFrame('caption', item)))
      res.write(eventFrame('cursor', { cursor: backlog.cursor }))
      res.write(eventFrame('recording', { recording: Boolean(meeting.recording), at: Date.now() }))

      const unsubscribe = subscribe(meeting.id, res)
      req.on('close', unsubscribe)
      return undefined
    }

    /* /v1/meetings/:id/segments
     * POST 写入会后识别结果（逐段），时间轴与导出都读这张表；
     * ?replaceAssetId= 用于同一段录音重跑识别时先清掉旧结果 */
    if (sub === 'segments') {
      if (method !== 'POST') return methodNotAllowed(res)
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const list = Array.isArray(body.items) ? body.items : []
      if (!list.length) return sendError(res, 400, 40001, '没有可写入的片段')
      if (list.length > MAX_SEGMENT_BATCH) {
        return sendError(res, 400, 40001, `一次最多写入 ${MAX_SEGMENT_BATCH} 个片段`)
      }

      const rows = []
      for (const source of list) {
        const raw = source || {}
        const start = Number(raw.start)
        const end = Number(raw.end)
        if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) {
          return sendError(res, 400, 40001, '片段时间区间不合法（要求 0 ≤ start < end）')
        }
        const pid = String(raw.pid || '').slice(0, 64)
        if (!pid) return sendError(res, 400, 40001, '片段缺少说话人')

        const clip = (value) => String(value || '').slice(0, MAX_SEGMENT_TEXT)
        const realtime = clip(raw.realtime)
        const post = clip(raw.post)
        const final = clip(raw.final)
        if (!realtime && !post && !final) return sendError(res, 400, 40001, '片段内容不能为空')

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
        const body = await readBody(req)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
        const type = String(body.type || 'srt').toLowerCase()
        if (type === 'png') return sendError(res, 400, 40001, 'PNG 导出尚未实现')
        if (type !== 'srt' && type !== 'ass') return sendError(res, 400, 40001, '不支持的导出格式')

        const segments = listSegments(meeting.id)
        const participants = listParticipants()
        const options = { range: body.range, content: body.content, showWho: body.showWho }
        const content = type === 'srt'
          ? buildSrt(segments, participants, options)
          : buildAss(segments, participants, { ...options, title: meeting.title })

        const now = new Date()
        const fileName = `${titleBase(meeting)}_${monthDay(meeting)}.${type}`
        const size = formatSize(Buffer.byteLength(content, 'utf8'))
        const exportId = `exp_${stamp(now)}`

        insertExport(
          meeting.id,
          {
            id: exportId,
            name: fileName,
            type: type === 'srt' ? 'SRT' : 'ASS',
            size,
            at: `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
            status: 'done'
          },
          content
        )

        return sendOk(res, { exportId, fileName, size, content })
      }
      return methodNotAllowed(res)
    }
  }

  /* /v1/meetings/:id/assets/:assetId/file —— 下载/播放单段录音 */
  if (rest.length === 4 && rest[1] === 'assets' && rest[3] === 'file') {
    if (method !== 'GET') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    if (!isMember(meeting, user)) return forbidden(res)
    const asset = findAsset(rest[2])
    if (!asset || asset.meetingId !== meeting.id) return sendError(res, 404, 40401, '录音不存在')
    return streamAsset(res, asset)
  }

  /* /v1/meetings/:id/asr/rerun */
  if (rest.length === 3 && rest[1] === 'asr' && rest[2] === 'rerun') {
    if (method !== 'POST') return methodNotAllowed(res)
    if (!meeting) return sendError(res, 404, 40401, '会议不存在')
    return sendOk(res, { jobId: `job_${Date.now()}`, queued: meeting.participants || 10 })
  }

  return sendError(res, 404, 40401, '接口不存在')
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const parts = url.pathname.split('/').filter(Boolean)

  try {
    if (parts[0] !== 'v1') return sendError(res, 404, 40401, '接口不存在')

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
      const key = `${isRegister ? 'register' : 'login'}:${clientIp(req)}`
      const limit = isRegister ? REGISTER_MAX_ATTEMPTS : LOGIN_MAX_FAILS
      const windowMs = isRegister ? REGISTER_WINDOW_MS : LOGIN_WINDOW_MS
      const state = blocked(key, limit, windowMs)
      if (state.blocked) {
        return sendError(res, 429, 42901, `尝试过于频繁，请 ${retryText(state.retryAfterSec)}后再试`)
      }

      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      try {
        const result = isRegister ? register(body) : login(body)
        /* 登录成功清掉失败计数；注册成功也占配额，防止脚本刷号 */
        if (isRegister) hit(key, windowMs)
        else reset(key)
        return sendOk(res, result)
      } catch (err) {
        if (isRegister || err.status === 401) hit(key, windowMs)
        return sendError(res, err.status || 400, 40101, err.message)
      }
    }

    if (resource === 'auth' && rest.length === 1 && rest[0] === 'me') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const user = userFromToken(req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      return sendOk(res, { user })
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
      /* EventSource 带不了请求头，只对事件流放行 ?token= */
      if (!user && rest[1] === 'events') {
        user = userFromToken(`Bearer ${url.searchParams.get('token') || ''}`)
      }
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      return await handleMeetings(req, res, rest, url, user)
    }

    /* PATCH /v1/segments/:id */
    if (resource === 'segments' && rest.length === 1) {
      if (req.method !== 'PATCH') return methodNotAllowed(res)
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const patch = {}
      if (typeof body.finalText === 'string') patch.final = body.finalText
      const revision = Number(body.revision)
      patch.revision = Number.isFinite(revision) ? revision : undefined
      const segment = updateSegment(rest[0], patch)
      if (!segment) return sendError(res, 404, 40401, '片段不存在')
      return sendOk(res, { id: segment.id, revision: segment.revision, final: segment.final })
    }

    /* GET /v1/exports/:id/download */
    if (resource === 'exports' && rest.length === 2 && rest[1] === 'download') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const item = findExport(rest[0])
      if (!item) return sendError(res, 404, 40401, '导出文件不存在')

      let content = getExportContent(item.id)
      if (typeof content !== 'string') {
        const segments = listSegments(item.meeting_id)
        const participants = listParticipants()
        if (item.type === 'SRT') content = buildSrt(segments, participants, {})
        else if (item.type === 'ASS') content = buildAss(segments, participants, {})
        else return sendError(res, 404, 40401, '导出文件不存在')
      }

      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
        'Content-Length': Buffer.byteLength(content)
      })
      res.end(content)
      return undefined
    }

    return sendError(res, 404, 40401, '接口不存在')
  } catch (err) {
    console.error('[voxnote-server]', err)
    return sendError(res, 500, 50001, '服务器内部错误')
  }
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`voxnote-server listening on http://localhost:${PORT}`)
})
