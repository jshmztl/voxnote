/* 声笺 · 本地接口服务（仅 Node 内置模块）
 * 启动：node index.js   端口：process.env.PORT || 8787
 */
import http from 'node:http'
import { buildMeetingDetail } from './detail.js'
import { buildSrt, buildAss } from './exporters.js'
import { read, write } from './store.js'
import { login, register, userFromToken } from './auth.js'
import { genUserSig, readTrtcConfig } from './sig.js'
import { newMeetingNo, parseJoinCode } from './meetingNo.js'

const PORT = Number(process.env.PORT) || 8787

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

function methodNotAllowed(res) {
  sendError(res, 405, 40001, '不支持的请求方法')
}

/* 空 body 视为 {}；非法 JSON 返回 null */
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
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

function segmentsOf(data, meetingId) {
  return meetingId === data.currentMeeting.id ? data.segments : []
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

function createMeeting(body, data, user) {
  const now = new Date()
  const hh = pad(now.getHours())
  const mm = pad(now.getMinutes())
  const id = `m_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${hh}${mm}${pad(now.getSeconds())}`
  const meetingNo = newMeetingNo(data.meetings.map((item) => item.meetingNo))
  const inviteCode = randomCode(6)
  const host = user.displayName || user.username

  const meeting = {
    id,
    title: (typeof body.title === 'string' && body.title.trim()) || `${host}的会议`,
    status: 'scheduled',
    role: 'host',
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
  }

  data.meetings.unshift(meeting)
  write(data)

  return { meetingId: id, roomId: meeting.roomId, inviteCode, meetingNo, meeting }
}

async function handleMeetings(req, res, rest, url, user) {
  const data = read()
  const method = req.method

  /* /v1/meetings：只返回当前账号发起或参与过的会议 */
  if (rest.length === 0) {
    if (method === 'GET') {
      return sendOk(
        res,
        data.meetings
          .filter((item) => isMember(item, user))
          .map((item) => forUser(item, user))
      )
    }
    if (method === 'POST') {
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      return sendOk(res, createMeeting(body, data, user))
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
    const meeting = code
      ? data.meetings.find(
          (item) => item.meetingNo === code || item.inviteCode === code || item.id === raw
        )
      : null
    if (!meeting) return sendError(res, 404, 40403, '会议号或邀请码无效，请与主持人确认')
    if (meeting.locked && !isMember(meeting, user)) {
      return sendError(res, 403, 40303, '主持人已锁定会议，暂时无法加入')
    }
    if (!Array.isArray(meeting.memberIds)) meeting.memberIds = []
    if (!meeting.memberIds.includes(user.id)) meeting.memberIds.push(user.id)
    if (!Array.isArray(meeting.members)) meeting.members = []
    const displayName = user.displayName || user.username
    if (!meeting.members.includes(displayName)) meeting.members.push(displayName)
    write(data)
    return sendOk(res, { meetingId: meeting.id, meeting: forUser(meeting, user) })
  }

  /* /v1/meetings/live —— 必须排在 /v1/meetings/:id 之前 */
  if (rest[0] === 'live' && rest.length === 1) {
    if (method !== 'GET') return methodNotAllowed(res)
    const meeting = data.meetings.find((item) => item.status === 'live' && isMember(item, user))
    if (!meeting) return sendError(res, 404, 40402, '当前没有进行中的会议')
    return sendOk(res, {
      meeting: forUser(meeting, user),
      participants: meetingParticipants(meeting, data.participants),
      subtitles: data.subtitles
    })
  }

  const meetingId = rest[0]
  const meeting = data.meetings.find((item) => item.id === meetingId)

  /* /v1/meetings/:id */
  if (rest.length === 1) {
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
      const detail = buildMeetingDetail(meeting, data.participants)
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
        meeting.status = 'live'
        meeting.startedAt = `今天 ${pad(now.getHours())}:${pad(now.getMinutes())}`
        meeting.durationSec = 0
        meeting.participants = Math.max(1, (meeting.members || []).length)
        data.currentMeeting = { id: meeting.id, durationSec: 0 }
      } else {
        const body = (await readBody(req)) || {}
        const raw = Number(body.durationSec)
        meeting.status = 'ready'
        meeting.durationSec = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
        meeting.participants = Math.max(1, (meeting.members || []).length)
        meeting.locked = false
        data.currentMeeting = { id: '', durationSec: meeting.durationSec }
      }
      write(data)
      return sendOk(res, { meeting: forUser(meeting, user) })
    }

    /* /v1/meetings/:id/lock  主持人锁定后其他人无法加入 */
    if (sub === 'lock') {
      if (method !== 'POST') return methodNotAllowed(res)
      if (!isHost(meeting, user)) return forbidden(res, '只有主持人可以锁定会议')
      const body = (await readBody(req)) || {}
      meeting.locked = Boolean(body.locked)
      write(data)
      return sendOk(res, { meeting: forUser(meeting, user) })
    }

    /* /v1/meetings/:id/timeline?source=post|realtime */
    if (sub === 'timeline') {
      if (method !== 'GET') return methodNotAllowed(res)
      const durationSec = meeting.durationSec || data.currentMeeting.durationSec
      return sendOk(res, {
        meeting: forUser(meeting, user),
        participants: meetingParticipants(meeting, data.participants),
        segments: segmentsOf(data, meeting.id),
        durationSec
      })
    }

    /* /v1/meetings/:id/subtitles?after=<cursor> */
    if (sub === 'subtitles') {
      if (method !== 'GET') return methodNotAllowed(res)
      const feed = meeting.id === data.currentMeeting.id ? data.subtitles : []
      const raw = Number(url.searchParams.get('after'))
      const start = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
      return sendOk(res, { items: feed.slice(start), cursor: feed.length })
    }

    /* /v1/meetings/:id/exports */
    if (sub === 'exports') {
      if (method === 'GET') return sendOk(res, data.exports)
      if (method === 'POST') {
        const body = await readBody(req)
        if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
        const type = String(body.type || 'srt').toLowerCase()
        if (type === 'png') return sendError(res, 400, 40001, 'PNG 导出尚未实现')
        if (type !== 'srt' && type !== 'ass') return sendError(res, 400, 40001, '不支持的导出格式')

        const segments = segmentsOf(data, meeting.id)
        const options = { range: body.range, content: body.content, showWho: body.showWho }
        const content = type === 'srt'
          ? buildSrt(segments, data.participants, options)
          : buildAss(segments, data.participants, { ...options, title: meeting.title })

        const now = new Date()
        const fileName = `${titleBase(meeting)}_${monthDay(meeting)}.${type}`
        const size = formatSize(Buffer.byteLength(content, 'utf8'))
        const exportId = `exp_${stamp(now)}`

        data.exports.unshift({
          id: exportId,
          name: fileName,
          type: type === 'srt' ? 'SRT' : 'ASS',
          size,
          at: `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
          status: 'done'
        })
        data.exportFiles[exportId] = content
        write(data)

        return sendOk(res, { exportId, fileName, size, content })
      }
      return methodNotAllowed(res)
    }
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
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const data = read()
      try {
        const result = rest[0] === 'register' ? register(data, body) : login(data, body)
        write(data)
        return sendOk(res, result)
      } catch (err) {
        return sendError(res, err.status || 400, 40101, err.message)
      }
    }

    if (resource === 'auth' && rest.length === 1 && rest[0] === 'me') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const data = read()
      const user = userFromToken(data, req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      write(data)
      return sendOk(res, { user })
    }

    /* 入会凭证：UserSig 只由服务端签发，SecretKey 不出服务端 */
    if (resource === 'rtc' && rest.length === 1 && rest[0] === 'credential') {
      if (req.method !== 'POST' && req.method !== 'GET') return methodNotAllowed(res)
      const data = read()
      const user = userFromToken(data, req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      const config = readTrtcConfig()
      if (!config) return sendError(res, 503, 50002, '服务端未配置 TRTC 凭据（TRTC_SDK_APP_ID / TRTC_SECRET_KEY）')
      const trtcUserId = `u_${user.id.replace(/-/g, '').slice(0, 16)}`
      const expireSec = 3600
      write(data)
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
      const user = userFromToken(read(), req.headers.authorization)
      if (!user) return sendError(res, 401, 40102, '登录已失效，请重新登录')
      return await handleMeetings(req, res, rest, url, user)
    }

    /* PATCH /v1/segments/:id */
    if (resource === 'segments' && rest.length === 1) {
      if (req.method !== 'PATCH') return methodNotAllowed(res)
      const body = await readBody(req)
      if (body === null) return sendError(res, 400, 40001, '请求体不是合法的 JSON')
      const data = read()
      const segment = data.segments.find((item) => item.id === rest[0])
      if (!segment) return sendError(res, 404, 40401, '片段不存在')
      if (typeof body.finalText === 'string') segment.final = body.finalText
      const revision = Number(body.revision)
      segment.revision = Number.isFinite(revision) ? revision : (Number(segment.revision) || 0) + 1
      write(data)
      return sendOk(res, { id: segment.id, revision: segment.revision, final: segment.final })
    }

    /* GET /v1/exports/:id/download */
    if (resource === 'exports' && rest.length === 2 && rest[1] === 'download') {
      if (req.method !== 'GET') return methodNotAllowed(res)
      const data = read()
      const item = data.exports.find((entry) => entry.id === rest[0])
      if (!item) return sendError(res, 404, 40401, '导出文件不存在')

      let content = data.exportFiles[item.id]
      if (typeof content !== 'string') {
        if (item.type === 'SRT') content = buildSrt(data.segments, data.participants, {})
        else if (item.type === 'ASS') content = buildAss(data.segments, data.participants, {})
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
