/* 数据接口层：桌面端走 IPC、浏览器走 HTTP，两者契约一致（详见 ./http）
 * 会议元数据以服务端为准（跨设备可见），桌面端再镜像一份到本机库，
 * 详情、时间轴、字幕、导出这些本地产物继续走 IPC。
 */
import {
  http,
  ping,
  downloadExportFile,
  downloadAssetFile,
  downloadAudioMixFile,
  serverRequest,
  uploadBlob,
  isDesktop,
  API_BASE,
  authToken
} from './http'

export { API_BASE }

/* 桌面端把服务端的会议镜像到本地库，失败不阻塞主流程 */
async function mirror(meeting) {
  if (!isDesktop || !meeting || !meeting.id) return meeting
  try {
    await http.post('/v1/meetings/mirror', meeting)
  } catch (e) {
    /* 镜像失败时仍可继续，只是详情页可能查不到这条本地记录 */
  }
  return meeting
}

export const API = {
  /* GET /v1/meetings —— 服务端：当前账号发起或参与过的会议 */
  async fetchMeetings() {
    const list = await serverRequest('/v1/meetings')
    if (isDesktop && Array.isArray(list)) {
      for (const item of list) await mirror(item)
    }
    return list
  },

  /* GET /v1/meetings/:id */
  async fetchMeeting(id) {
    return mirror(await serverRequest(`/v1/meetings/${encodeURIComponent(id)}`))
  },

  /* GET /v1/meetings/:id/detail —— 服务端为数据源；桌面端再合并本机录音清单 */
  async fetchMeetingDetail(id) {
    const detail = await serverRequest(`/v1/meetings/${encodeURIComponent(id)}/detail`)
    if (!isDesktop) return detail
    try {
      const local = await http.get(`/v1/meetings/${encodeURIComponent(id)}/detail`)
      return { ...detail, recordings: local.recordings || [] }
    } catch (e) {
      /* 本机还没镜像这场会议时没有本地录音，不影响服务端详情 */
      return { ...detail, recordings: [] }
    }
  },

  /* DELETE /v1/meetings/:id —— 服务端删除，桌面端顺手清掉本机镜像 */
  async deleteMeeting(id) {
    const data = await serverRequest(`/v1/meetings/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (isDesktop) {
      try {
        await http.delete(`/v1/meetings/${encodeURIComponent(id)}`)
      } catch (e) {
        /* 镜像清理失败不影响删除结果 */
      }
    }
    return data
  },

  /* GET /v1/meetings/live */
  fetchLiveMeeting() {
    return serverRequest('/v1/meetings/live')
  },

  /* POST /v1/meetings */
  async createMeeting(payload) {
    const data = await serverRequest('/v1/meetings', {
      method: 'POST',
      body: {
        title: payload.title,
        recording: payload.recording,
        captions: payload.captions,
        agenda: payload.agenda,
        scheduledAtMs: payload.scheduledAtMs
      }
    })
    await mirror(data.meeting)
    return data
  },

  /* POST /v1/meetings/:id/schedule —— 主持人修改待开始会议的预约时间 */
  async rescheduleMeeting(id, scheduledAtMs) {
    const data = await serverRequest(`/v1/meetings/${encodeURIComponent(id)}/schedule`, {
      method: 'POST',
      body: { scheduledAtMs }
    })
    await mirror(data.meeting)
    return data
  },

  /* POST /v1/meetings/:id/start */
  async startMeeting(id) {
    const data = await serverRequest(`/v1/meetings/${encodeURIComponent(id)}/start`, { method: 'POST' })
    await mirror(data.meeting)
    return data
  },

  /* POST /v1/meetings/:id/end  { durationSec } */
  async endMeeting(id, durationSec) {
    const data = await serverRequest(`/v1/meetings/${encodeURIComponent(id)}/end`, {
      method: 'POST',
      body: { durationSec }
    })
    await mirror(data.meeting)
    return data
  },

  /* POST /v1/meetings/:id/lock  { locked } */
  async lockMeeting(id, locked) {
    const data = await serverRequest(`/v1/meetings/${encodeURIComponent(id)}/lock`, {
      method: 'POST',
      body: { locked }
    })
    await mirror(data.meeting)
    return data
  },

  /* POST /v1/meetings/:id/mute-all —— 主持人一键静音除自己外的所有参会者 */
  muteAll(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/mute-all`, { method: 'POST', body: {} })
  },

  /* POST /v1/meetings/:id/mute-state  { muted } —— 成员同步自己的静音状态，重连 / 再入会沿用 */
  setMyMuted(id, muted) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/mute-state`, {
      method: 'POST',
      body: { muted }
    })
  },

  /* GET /v1/meetings/:id/agenda —— 议程条目与当前进度（倒计时以服务端时间为准） */
  fetchAgenda(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/agenda`)
  },

  /* POST /v1/meetings/:id/agenda  { index } —— 主持人切换当前议题，-1 表示结束议程 */
  setAgendaIndex(id, index) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/agenda`, {
      method: 'POST',
      body: { index }
    })
  },

  /* ---- 本地 AI 纪要 / 章节（Ollama 不可用时返回失败状态与原因） ---- */
  fetchMinutes(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/minutes`)
  },
  generateMinutes(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/minutes`, { method: 'POST', body: {} })
  },
  updateMinutesTodo(id, todoId, done) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/minutes/todos`, {
      method: 'PATCH',
      body: { todoId, done }
    })
  },
  fetchChapters(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/chapters`)
  },

  /* ---- 跨会议全文搜索（FTS5，仅当前账号可见且未过期的会议） ---- */
  searchSegments(q, limit = 20) {
    return serverRequest(`/v1/search?q=${encodeURIComponent(q)}&limit=${limit}`)
  },

  /* ---- 下载原始分轨音频（主持人全部 / 参会者仅本人，写一条导出历史） ---- */
  downloadAsset(id, assetId, fileName, saveFn, format) {
    return downloadAssetFile(id, assetId, fileName, saveFn, format)
  },

  /* ---- 合并导出全部参会者音轨为一个多音轨 MP4 / MKV（仅主持人，写一条导出历史） ---- */
  downloadAudioMix(id, fileName, saveFn, format = 'mp4') {
    return downloadAudioMixFile(id, fileName, saveFn, format)
  },

  /* POST /v1/meetings/join  { code } */
  async joinMeeting(code) {
    const data = await serverRequest('/v1/meetings/join', { method: 'POST', body: { code } })
    await mirror(data.meeting)
    return data
  },

  /* GET /v1/meetings/:id/timeline?source=post|realtime —— 识别结果写在服务端 */
  fetchTimeline(id, source = 'post') {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/timeline?source=${source}`)
  },

  /* PATCH /v1/segments/:id  { finalText, start, end, locked, pid, revision }
   * 定稿会自动锁定；已锁定片段再改正文服务端返回 409 */
  saveSegment({ id, finalText, start, end, locked, pid, revision }) {
    const body = {}
    if (typeof finalText === 'string') body.finalText = finalText
    if (typeof start === 'number' && typeof end === 'number') {
      body.start = start
      body.end = end
    }
    if (typeof locked === 'boolean') body.locked = locked
    if (typeof pid === 'string') body.pid = pid
    if (typeof revision === 'number') body.revision = revision
    return serverRequest(`/v1/segments/${encodeURIComponent(id)}`, { method: 'PATCH', body })
  },

  /* POST /v1/segments/batch —— 批量定稿 / 解锁 / 改说话人，撤销重做复用
   * 返回 { updated, skipped }，单条失败不影响整批 */
  saveSegmentsBatch(items) {
    return serverRequest('/v1/segments/batch', { method: 'POST', body: { items } })
  },

  /* GET /v1/segments/:id/revisions —— 最近 20 次修订（新的在前） */
  fetchSegmentRevisions(id) {
    return serverRequest(`/v1/segments/${encodeURIComponent(id)}/revisions`)
  },

  /* POST /v1/meetings/:id/asr/rerun —— 服务端建任务，主持人客户端领任务识别 */
  rerunAsr(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/asr/rerun`, { method: 'POST' })
  },

  /* POST /v1/asr/progress —— 上报当前音轨的识别阶段与进度（0-99），可附带预计剩余时间 etaSec 与吞吐 speed */
  reportAsrProgress(jobId, assetId, payload = {}) {
    return serverRequest('/v1/asr/progress', {
      method: 'POST',
      body: { jobId, assetId, ...payload },
      timeout: 8000
    })
  },

  /* POST /v1/meetings/:id/consent —— 录音告知确认，服务端落 consent_at */
  consentRecording(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/consent`, {
      method: 'POST',
      body: { consent: true }
    })
  },

  /* POST /v1/meetings/:id/heartbeat —— 主持人心跳（浏览器端兜底），短暂掉线先提示重连，超过 120 秒才结束 */
  heartbeat(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/heartbeat`, { method: 'POST' })
  },

  /* POST /v1/meetings/:id/manage —— 主持人静音或移出参会者 { action, userId } */
  manageMember(id, payload) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/manage`, {
      method: 'POST',
      body: payload
    })
  },

  /* POST /v1/meetings/:id/events —— 上报会中事件（入会 / 离会 / 重连 / 切设备 / 静音） */
  reportEvent(id, event) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/events`, {
      method: 'POST',
      body: event
    })
  },

  /* GET /v1/meetings/:id/subtitles?after=<cursor> */
  /* GET /v1/meetings/:id/subtitles?after= —— 服务端：跨设备可见的实时字幕 */
  fetchSubtitles(id, after = 0) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/subtitles?after=${after}`)
  },

  /* POST /v1/meetings/:id/subtitles —— 把本机识别出的字幕写回服务端 */
  appendSubtitles(id, items) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/subtitles`, {
      method: 'POST',
      body: { items }
    })
  },

  /* POST /v1/meetings/:id/caption-stream —— 主持人端实时字幕事件（草稿只广播、定稿落库、discard 撤稿） */
  postCaptionStream(id, event) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/caption-stream`, {
      method: 'POST',
      body: event
    })
  },

  /* POST /v1/meetings/:id/assets —— 上传一个录音分片（二进制流，同一 pid+part 顺序追加） */
  uploadAssetChunk(id, blob, meta) {
    const params = new URLSearchParams({
      pid: String(meta.pid || ''),
      part: String(meta.part || 1),
      offsetMs: String(meta.offsetMs || 0),
      startedAtMs: String(meta.startedAtMs || 0),
      durationMs: String(meta.durationMs || 0),
      seq: String(meta.seq || 0)
    })
    return uploadBlob(`/v1/meetings/${encodeURIComponent(id)}/assets?${params}`, blob, {
      timeout: 30000
    })
  },

  /* POST /v1/meetings/:id/recording  { recording } —— 主持人开关录音，成员端只读状态 */
  setRecording(id, recording) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/recording`, {
      method: 'POST',
      body: { recording }
    })
  },

  /* POST /v1/meetings/:id/captions  { captions } —— 主持人开关实时字幕，成员端字幕面板跟随显示 / 收起 */
  setCaptions(id, captions) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/captions`, {
      method: 'POST',
      body: { captions: Boolean(captions) }
    })
  },

  /* GET /v1/meetings/:id/events —— SSE 事件流：字幕 + 录音状态
   * EventSource 不能带 Authorization，令牌走 query；断线重连时用 after 游标补齐 */
  subscribeEvents(
    id,
    { after = 0, onCaption, onCaptionDraft, onCaptionDiscard, onCaptions, onRecording, onMember, onMeeting, onAgenda, onMinutes, onChapters, onCursor, onPing, onError, onOpen } = {}
  ) {
    const source = new EventSource(
      `${API_BASE}/v1/meetings/${encodeURIComponent(id)}/events?after=${after}&token=${encodeURIComponent(authToken())}`
    )
    const parse = (event) => {
      try {
        return JSON.parse(event.data)
      } catch (e) {
        return null
      }
    }
    source.addEventListener('caption', (event) => {
      const item = parse(event)
      if (item && onCaption) onCaption(item)
    })
    source.addEventListener('caption_draft', (event) => {
      const item = parse(event)
      if (item && onCaptionDraft) onCaptionDraft(item)
    })
    source.addEventListener('caption_discard', (event) => {
      const item = parse(event)
      if (item && onCaptionDiscard) onCaptionDiscard(item)
    })
    source.addEventListener('captions', (event) => {
      const item = parse(event)
      if (item && onCaptions) onCaptions(item)
    })
    source.addEventListener('recording', (event) => {
      const item = parse(event)
      if (item && onRecording) onRecording(item)
    })
    source.addEventListener('member', (event) => {
      const item = parse(event)
      if (item && onMember) onMember(item)
    })
    source.addEventListener('meeting', (event) => {
      const item = parse(event)
      if (item && onMeeting) onMeeting(item)
    })
    source.addEventListener('agenda', (event) => {
      const item = parse(event)
      if (item && onAgenda) onAgenda(item)
    })
    source.addEventListener('minutes', (event) => {
      const item = parse(event)
      if (item && onMinutes) onMinutes(item)
    })
    source.addEventListener('chapters', (event) => {
      const item = parse(event)
      if (item && onChapters) onChapters(item)
    })
    /* 服务端建连 / 重连时补发 backlog 后下发的精确游标 */
    source.addEventListener('cursor', (event) => {
      const item = parse(event)
      if (item && onCursor) onCursor(item)
    })
    /* 具名心跳：客户端据此判断长连接是否还活着 */
    source.addEventListener('ping', (event) => {
      const item = parse(event)
      if (onPing) onPing(item || {})
    })
    source.onopen = () => {
      if (onOpen) onOpen()
    }
    source.onerror = () => {
      if (onError) onError(source)
    }
    return {
      close() {
        source.close()
      },
      /* 0=CONNECTING 1=OPEN 2=CLOSED */
      state() {
        return source.readyState
      }
    }
  },

  /* POST /v1/meetings/:id/segments —— 写入会后识别片段（替换某段录音旧结果时带 replaceAssetId） */
  appendSegments(id, items, replaceAssetId) {
    const query = replaceAssetId ? `?replaceAssetId=${encodeURIComponent(replaceAssetId)}` : ''
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/segments${query}`, {
      method: 'POST',
      body: { items }
    })
  },

  /* GET /v1/meetings/:id/assets */
  listAssets(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/assets`)
  },

  /* GET /v1/meetings/:id/assets/:assetId/file —— 回放地址
   * <audio> 带不了请求头，令牌走 query（与事件流同一口径），浏览器直连流式读取 */
  assetStreamUrl(id, assetId) {
    return `${API_BASE}/v1/meetings/${encodeURIComponent(id)}/assets/${encodeURIComponent(assetId)}/file?token=${encodeURIComponent(authToken())}`
  },

  /* GET /v1/me/settings —— 账号级保留策略（服务端按此巡检清理） */
  fetchMySettings() {
    return serverRequest('/v1/me/settings')
  },

  /* PATCH /v1/me/settings { retentionDays }，0 表示永久 */
  saveMySettings(retentionDays) {
    return serverRequest('/v1/me/settings', { method: 'PATCH', body: { retentionDays } })
  },

  /* GET /v1/meetings/:id/exports —— 导出记录与过期状态都在服务端 */
  listExports(id) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/exports`)
  },

  /* POST /v1/meetings/:id/exports —— 逐人轨会返回多个文件（files） */
  createExport(id, payload) {
    return serverRequest(`/v1/meetings/${encodeURIComponent(id)}/exports`, {
      method: 'POST',
      body: payload
    })
  },

  /* GET /v1/exports/:id/download */
  downloadExport(item, saveFn) {
    return downloadExportFile(item, saveFn)
  },

  /* 接口连通性与往返延迟 */
  ping
}
