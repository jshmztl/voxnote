// 服务端冒烟测试：node test-smoke.mjs（或 npm test）
// 使用临时目录中的独立数据库与静态目录，不触碰 server/voxnote.db 与线上数据。
// 覆盖：静态托管目录穿越/非法转义、入会与 start/end 状态机、片段编辑权限矩阵。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'voxnote-smoke-'))
const PUBLIC = path.join(WORK, 'public')
const SIBLING = path.join(WORK, 'public2')
const DB = path.join(WORK, 'test.db')
const UPLOADS = path.join(WORK, 'uploads')
const PORT = 18787
const BASE = `http://127.0.0.1:${PORT}`

fs.mkdirSync(PUBLIC, { recursive: true })
fs.mkdirSync(SIBLING, { recursive: true })
fs.mkdirSync(UPLOADS, { recursive: true })
fs.writeFileSync(path.join(PUBLIC, 'index.html'), '<!doctype html><title>landing</title><h1>landing-ok</h1>')
fs.writeFileSync(path.join(SIBLING, 'secret.txt'), 'TOPSECRET-SIBLING')

const results = []
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) })
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

function rawGet(rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: rawPath, method: 'GET' }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

async function api(method, p, token, body) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 非 JSON 响应保留原始文本 */ }
  return { status: res.status, json, text }
}

const server = spawn(process.execPath, ['index.js'], {
  cwd: HERE,
  env: {
    ...process.env,
    PORT: String(PORT),
    VOXNOTE_DB: DB,
    VOXNOTE_UPLOAD_DIR: UPLOADS,
    VOXNOTE_PUBLIC_DIR: PUBLIC,
    REGISTER_MAX_ATTEMPTS: '50',
    LOGIN_MAX_FAILS: '50',
    LOGIN_IP_MAX_FAILS: '200'
  },
  stdio: ['ignore', 'pipe', 'pipe']
})
let serverLog = ''
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))

async function waitHealth() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(BASE + '/v1/health')
      if (r.ok) return true
    } catch { /* 服务还没起来，重试 */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

try {
  if (!(await waitHealth())) throw new Error('服务端未启动：' + serverLog)
  check('server starts & /v1/health 200', true)

  /* ---------- 静态托管：目录穿越与非法转义 ---------- */
  const root = await rawGet('/')
  check('GET / serves landing page', root.status === 200 && root.body.includes('landing-ok'), `status=${root.status}`)
  const trav = await rawGet('/%2e%2e%2fpublic2%2fsecret.txt')
  check('sibling-prefix traversal blocked', trav.status !== 200 && !trav.body.includes('TOPSECRET'), `status=${trav.status}`)
  const badPct = await rawGet('/%E0%A4%A')
  check('malformed percent-encoding -> 400', badPct.status === 400, `status=${badPct.status}`)

  /* ---------- 账号与会议 ---------- */
  const stamp = Date.now().toString(36)
  /* 测试账号密码每次运行随机生成，仓库里不出现固定口令 */
  const testPassword = `T${stamp}aA1!`
  const regHost = await api('POST', '/v1/auth/register', null, { username: `host_${stamp}`, password: testPassword, displayName: '主持人甲' })
  const regMem = await api('POST', '/v1/auth/register', null, { username: `mem_${stamp}`, password: testPassword, displayName: '成员乙' })
  check('register host & member', regHost.json?.code === 0 && regMem.json?.code === 0)
  let hostToken = regHost.json.data.token
  const memToken = regMem.json.data.token
  const hostId = regHost.json.data.user.id
  const memId = regMem.json.data.user.id

  /* ---------- 个人资料与密码 ---------- */
  const tinyAvatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const profileUpdate = await api('PATCH', '/v1/me/profile', hostToken, {
    username: `host2_${stamp}`,
    displayName: '主持人甲·改',
    bio: '负责会议主持',
    avatar: tinyAvatar
  })
  const meAfterProfile = await api('GET', '/v1/auth/me', hostToken)
  check(
    'profile update persists username/displayName/bio/avatar',
    profileUpdate.json?.code === 0 &&
      profileUpdate.json.data.user.username === `host2_${stamp}` &&
      profileUpdate.json.data.user.displayName === '主持人甲·改' &&
      profileUpdate.json.data.user.bio === '负责会议主持' &&
      meAfterProfile.json?.data?.user?.avatar === tinyAvatar
  )

  const profileDup = await api('PATCH', '/v1/me/profile', hostToken, { username: `mem_${stamp}` })
  check('profile rejects duplicate username (409)', profileDup.status === 409)
  const profileBadAvatar = await api('PATCH', '/v1/me/profile', hostToken, { avatar: 'data:text/html;base64,AAAA' })
  const profileHugeAvatar = await api('PATCH', '/v1/me/profile', hostToken, {
    avatar: 'data:image/png;base64,' + 'A'.repeat(200 * 1024)
  })
  check(
    'profile rejects invalid / oversized avatar (400)',
    profileBadAvatar.status === 400 && profileHugeAvatar.status === 400
  )
  const profileBadName = await api('PATCH', '/v1/me/profile', hostToken, { displayName: '' })
  check('profile rejects empty displayName (400)', profileBadName.status === 400)
  const memberAvatar = await api('PATCH', '/v1/me/profile', memToken, { avatar: tinyAvatar })
  check('member avatar saved', memberAvatar.json?.code === 0 && memberAvatar.json.data.user.avatar === tinyAvatar)

  const newPassword = `N${stamp}aA2!`
  const wrongPwd = await api('POST', '/v1/me/password', hostToken, {
    currentPassword: 'definitely-wrong',
    newPassword
  })
  const stillValid = await api('GET', '/v1/auth/me', hostToken)
  check('password change rejects wrong current password (400)', wrongPwd.status === 400 && stillValid.json?.code === 0)

  const changed = await api('POST', '/v1/me/password', hostToken, {
    currentPassword: testPassword,
    newPassword
  })
  const oldTokenAfter = await api('GET', '/v1/auth/me', hostToken)
  const newTokenAfter = await api('GET', '/v1/auth/me', changed.json?.data?.token)
  check(
    'password change rotates token & invalidates old token',
    changed.json?.code === 0 && oldTokenAfter.status === 401 && newTokenAfter.json?.code === 0
  )
  const oldLogin = await api('POST', '/v1/auth/login', null, { username: `host2_${stamp}`, password: testPassword })
  const newLogin = await api('POST', '/v1/auth/login', null, { username: `host2_${stamp}`, password: newPassword })
  check('old password rejected, new password logs in', oldLogin.status === 401 && newLogin.json?.code === 0)
  hostToken = changed.json.data.token

  const created = await api('POST', '/v1/meetings', hostToken, { title: '本地测试会议', recording: true, captions: true })
  check('host creates meeting', created.json?.code === 0)
  const midA = created.json.data.meetingId
  const meetingNoA = created.json.data.meetingNo

  const joinScheduled = await api('POST', '/v1/meetings/join', memToken, { code: meetingNoA })
  check('member joins scheduled meeting', joinScheduled.json?.code === 0)

  const start1 = await api('POST', `/v1/meetings/${midA}/start`, hostToken)
  const startedMs1 = start1.json?.data?.meeting?.startedMs
  check('host starts scheduled meeting', start1.json?.code === 0 && start1.json.data.meeting.status === 'live')
  const liveProfiles = start1.json?.data?.meeting?.memberProfiles || []
  check(
    'meeting members carry latest avatar for list / live room',
    liveProfiles.length === 2 && liveProfiles.every((item) => item.avatar === tinyAvatar)
  )
  const liveDetail = await api('GET', `/v1/meetings/${midA}/detail`, hostToken)
  const detailAvatars = (liveDetail.json?.data?.participants || []).map((item) => item.avatar)
  check(
    'meeting detail participants & assets carry member avatar',
    detailAvatars.length === 2 && detailAvatars.every((avatar) => avatar === tinyAvatar)
  )
  await new Promise((r) => setTimeout(r, 30))
  const start2 = await api('POST', `/v1/meetings/${midA}/start`, hostToken)
  check('start on live is idempotent (startedMs unchanged)', start2.json?.code === 0 && start2.json.data.meeting.startedMs === startedMs1)

  /* ---------- 片段权限矩阵 ---------- */
  const trtcId = (id) => 'u_' + String(id).replace(/-/g, '').slice(0, 16)
  const hostPid = trtcId(hostId)
  const memPid = trtcId(memId)

  /* ---------- 实时字幕通道：草稿只广播、定稿入库并广播、discard 撤稿 ---------- */
  const sseRaw = { text: '' }
  const sseReq = http.get(
    `${BASE}/v1/meetings/${midA}/events?after=0&token=${encodeURIComponent(memToken)}`,
    (res) => {
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        sseRaw.text += chunk
      })
    }
  )
  sseReq.on('error', () => {})
  const waitFor = async (cond, ms = 1500) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      if (cond()) return true
      await new Promise((r) => setTimeout(r, 25))
    }
    return cond()
  }
  await waitFor(() => sseRaw.text.includes(': connected'))
  const gotPing = await waitFor(() => sseRaw.text.includes('event: ping'))
  const gotCursor = await waitFor(() => sseRaw.text.includes('event: cursor'))
  check('SSE sends named ping heartbeat and cursor', gotPing && gotCursor)
  const draftEvt = { kind: 'draft', pid: memPid, draftId: 'draft-test-1', t: 12.3, text: '这是草稿', seq: 1 }
  const draftByMember = await api('POST', `/v1/meetings/${midA}/caption-stream`, memToken, draftEvt)
  check('caption-stream rejects non-host (403)', draftByMember.status === 403)
  const draftByHost = await api('POST', `/v1/meetings/${midA}/caption-stream`, hostToken, draftEvt)
  const gotDraft = await waitFor(() => sseRaw.text.includes('event: caption_draft') && sseRaw.text.includes('这是草稿'))
  const subsBeforeFinal = await api('GET', `/v1/meetings/${midA}/subtitles?after=0`, hostToken)
  check(
    'caption draft broadcast over SSE, not persisted',
    draftByHost.json?.code === 0 && gotDraft && subsBeforeFinal.json.data.items.length === 0
  )
  const finalEvt = { kind: 'final', pid: memPid, draftId: 'draft-test-1', t: 12.3, text: '这是定稿。' }
  const finalByHost = await api('POST', `/v1/meetings/${midA}/caption-stream`, hostToken, finalEvt)
  const gotFinal = await waitFor(
    () => sseRaw.text.includes('event: caption') && sseRaw.text.includes('这是定稿') && sseRaw.text.includes('draft-test-1')
  )
  const subsAfter = await api('GET', `/v1/meetings/${midA}/subtitles?after=0`, hostToken)
  check(
    'caption final persisted & broadcast with draftId + seq/cursor',
    finalByHost.json?.data?.inserted === 1 &&
      gotFinal &&
      sseRaw.text.includes('"cursor":1') &&
      subsAfter.json.data.items.some(
        (s) => s.text === '这是定稿。' && s.pid === memPid && s.t === 12.3 && Number(s.seq) > 0
      )
  )
  await api('POST', `/v1/meetings/${midA}/caption-stream`, hostToken, { kind: 'discard', pid: memPid, draftId: 'draft-test-2' })
  const gotDiscard = await waitFor(() => sseRaw.text.includes('event: caption_discard') && sseRaw.text.includes('draft-test-2'))
  check('caption discard broadcast over SSE', gotDiscard)
  try {
    sseReq.destroy()
  } catch (e) {
    /* 已关闭时忽略 */
  }

  const segsAdd = await api('POST', `/v1/meetings/${midA}/segments`, hostToken, {
    items: [
      { pid: hostPid, start: 0, end: 3, post: '主持人片段一', confidence: 0.9 },
      { pid: memPid, start: 3, end: 6, post: '成员片段一', confidence: 0.9 }
    ]
  })
  check('host writes post segments', segsAdd.json?.code === 0 && segsAdd.json.data.inserted === 2)
  const segHost = segsAdd.json.data.segments.find((s) => s.pid === hostPid).id
  const segMem = segsAdd.json.data.segments.find((s) => s.pid === memPid).id

  const memPostSeg = await api('POST', `/v1/meetings/${midA}/segments`, memToken, { items: [{ pid: memPid, start: 6, end: 8, post: '成员灌入' }] })
  check('member cannot POST /meetings/:id/segments (403)', memPostSeg.status === 403)

  const memEditHost = await api('PATCH', `/v1/segments/${segHost}`, memToken, { finalText: '篡改主持人片段', revision: 1 })
  check('member cannot edit host segment (403)', memEditHost.status === 403)

  const memEditOwn = await api('PATCH', `/v1/segments/${segMem}`, memToken, { finalText: '成员定稿片段', revision: 1 })
  check('member can finalize own segment (locked=true)', memEditOwn.json?.code === 0 && memEditOwn.json.data.locked === true)

  const memEditOwnLocked = await api('PATCH', `/v1/segments/${segMem}`, memToken, { finalText: '再改', revision: 2 })
  check('member cannot edit own locked segment (409)', memEditOwnLocked.status === 409)

  const memUnlock = await api('PATCH', `/v1/segments/${segMem}`, memToken, { locked: false, revision: 2 })
  check('member cannot unlock own locked segment (403)', memUnlock.status === 403)

  const batchMem = await api('POST', '/v1/segments/batch', memToken, {
    items: [
      { id: segHost, finalText: '批量篡改', revision: 1 },
      { id: segMem, locked: false, revision: 2 }
    ]
  })
  const batchSkipped = batchMem.json?.data?.skipped || []
  check('member batch: both items skipped, no updates', batchMem.json?.code === 0 && batchMem.json.data.updated.length === 0 && batchSkipped.length === 2 && batchSkipped.every((s) => s.code === 40301))

  const hostUnlock = await api('PATCH', `/v1/segments/${segMem}`, hostToken, { locked: false, revision: 2 })
  check('host can unlock locked segment', hostUnlock.json?.code === 0 && hostUnlock.json.data.locked === false)

  const hostEditMem = await api('PATCH', `/v1/segments/${segMem}`, hostToken, { finalText: '主持人代改', revision: 3 })
  check('host can finalize member segment', hostEditMem.json?.code === 0 && hostEditMem.json.data.locked === true)

  const hostUnlock2 = await api('PATCH', `/v1/segments/${segMem}`, hostToken, { locked: false, revision: 4 })
  check('host unlock again', hostUnlock2.json?.code === 0)

  const memChangeSpeaker = await api('PATCH', `/v1/segments/${segMem}`, memToken, { pid: hostPid, revision: 5 })
  check('member cannot reassign speaker (403)', memChangeSpeaker.status === 403)

  const hostChangeSpeaker = await api('PATCH', `/v1/segments/${segMem}`, hostToken, { pid: memPid, revision: 5 })
  check('host can PATCH speaker (same pid no-op ok)', hostChangeSpeaker.json?.code === 0)

  /* ---------- 结束 / 重新开始 / 结束态入会 ---------- */
  const end1 = await api('POST', `/v1/meetings/${midA}/end`, hostToken, { durationSec: 12 })
  check('host ends live meeting -> ready', end1.json?.code === 0 && end1.json.data.meeting.status === 'ready' && end1.json.data.meeting.durationSec === 12)
  const end2 = await api('POST', `/v1/meetings/${midA}/end`, hostToken, { durationSec: 99 })
  check('end on ready is idempotent (duration kept)', end2.json?.code === 0 && end2.json.data.meeting.durationSec === 12)
  const startAgain = await api('POST', `/v1/meetings/${midA}/start`, hostToken)
  check('start on ready rejected (400)', startAgain.status === 400)
  const joinReady = await api('POST', '/v1/meetings/join', memToken, { code: meetingNoA })
  check('join on ready rejected (400/40002)', joinReady.status === 400 && joinReady.json?.code === 40002)

  const createdB = await api('POST', '/v1/meetings', hostToken, { title: '状态机测试会议', recording: false })
  const midB = createdB.json.data.meetingId
  const meetingNoB = createdB.json.data.meetingNo
  const joinB = await api('POST', '/v1/meetings/join', memToken, { code: meetingNoB })
  check('member joins scheduled meeting B', joinB.json?.code === 0)

  const endScheduled = await api('POST', `/v1/meetings/${midB}/end`, hostToken, { durationSec: 5 })
  check('end on scheduled rejected (400)', endScheduled.status === 400)

  const db = new DatabaseSync(DB)
  db.prepare("UPDATE meetings SET status = 'ended_unexpected' WHERE id = ?").run(midB)
  const joinEndedUnexpected = await api('POST', '/v1/meetings/join', memToken, { code: meetingNoB })
  check('join on ended_unexpected rejected (400/40002)', joinEndedUnexpected.status === 400 && joinEndedUnexpected.json?.code === 40002)
  const startEndedUnexpected = await api('POST', `/v1/meetings/${midB}/start`, hostToken)
  check('start on ended_unexpected rejected (400)', startEndedUnexpected.status === 400)

  const createdC = await api('POST', '/v1/meetings', hostToken, { title: '处理中状态会议', recording: false })
  const midC = createdC.json.data.meetingId
  const meetingNoC = createdC.json.data.meetingNo
  db.prepare("UPDATE meetings SET status = 'processing' WHERE id = ?").run(midC)
  const joinProcessing = await api('POST', '/v1/meetings/join', memToken, { code: meetingNoC })
  check('join on processing rejected (400/40002)', joinProcessing.status === 400 && joinProcessing.json?.code === 40002)

  /* ---------- 预约会议：创建校验、改期与开始 ---------- */
  const future1 = Date.now() + 2 * 60 * 60 * 1000
  const createdD = await api('POST', '/v1/meetings', hostToken, {
    title: '预约会议测试',
    recording: false,
    captions: true,
    scheduledAtMs: future1
  })
  const midD = createdD.json?.data?.meetingId
  const meetingNoD = createdD.json?.data?.meetingNo
  const scheduledD = createdD.json?.data?.meeting
  check(
    'host creates scheduled meeting with scheduledMs',
    createdD.json?.code === 0 &&
      scheduledD?.status === 'scheduled' &&
      scheduledD?.scheduledMs === future1 &&
      /^(今天|\d+月\d+日) \d{2}:\d{2}$/.test(scheduledD?.startedAt || '')
  )
  const resched1 = await api('POST', `/v1/meetings/${midD}/schedule`, hostToken, { scheduledAtMs: future1 + 30 * 60 * 1000 })
  check(
    'host reschedules pending meeting',
    resched1.json?.code === 0 &&
      resched1.json.data.meeting.scheduledMs === future1 + 30 * 60 * 1000 &&
      resched1.json.data.meeting.status === 'scheduled'
  )
  const reschedByMember = await api('POST', `/v1/meetings/${midD}/schedule`, memToken, { scheduledAtMs: future1 + 60 * 60 * 1000 })
  check('member cannot reschedule meeting (403)', reschedByMember.status === 403)
  const reschedPast = await api('POST', `/v1/meetings/${midD}/schedule`, hostToken, { scheduledAtMs: Date.now() - 1000 })
  check('reschedule to past rejected (400)', reschedPast.status === 400)
  const reschedDone = await api('POST', `/v1/meetings/${midA}/schedule`, hostToken, { scheduledAtMs: future1 })
  check('reschedule finished meeting rejected (400)', reschedDone.status === 400)
  const joinD = await api('POST', '/v1/meetings/join', memToken, { code: meetingNoD })
  check('member joins scheduled meeting D', joinD.json?.code === 0 && joinD.json.data.meeting.status === 'scheduled')
  const startD = await api('POST', `/v1/meetings/${midD}/start`, hostToken)
  check(
    'host starts scheduled meeting -> live with actual start time',
    startD.json?.code === 0 &&
      startD.json.data.meeting.status === 'live' &&
      startD.json.data.meeting.startedMs > 0 &&
      startD.json.data.meeting.startedAt.startsWith('今天 ')
  )
  const reschedLive = await api('POST', `/v1/meetings/${midD}/schedule`, hostToken, { scheduledAtMs: future1 + 2 * 60 * 60 * 1000 })
  check('reschedule live meeting rejected (400)', reschedLive.status === 400)
  db.close()
} catch (err) {
  console.error('TEST ERROR:', (err && err.stack) || err)
  results.push({ name: 'unexpected error', ok: false })
  console.error('server log tail:', serverLog.slice(-1500))
} finally {
  server.kill()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n==== ${results.length - failed.length}/${results.length} passed ====`)
console.log(`workdir: ${WORK}`)
process.exit(failed.length ? 1 : 0)
