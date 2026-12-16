/* 数据接口层：桌面端走 IPC、浏览器走 HTTP，两者契约一致（详见 ./http）
 * 会议元数据以服务端为准（跨设备可见），桌面端再镜像一份到本机库，
 * 详情、时间轴、字幕、导出这些本地产物继续走 IPC。
 */
import { http, ping, downloadExportFile, serverRequest, uploadBlob, isDesktop, API_BASE } from './http'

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

  /* GET /v1/meetings/:id/detail —— 本机资产（录音、事件） */
  fetchMeetingDetail(id) {
    return http.get(`/v1/meetings/${encodeURIComponent(id)}/detail`)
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
        captions: payload.captions
      }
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

  /* POST /v1/meetings/join  { code } */
  async joinMeeting(code) {
    const data = await serverRequest('/v1/meetings/join', { method: 'POST', body: { code } })
    await mirror(data.meeting)
    return data
  },

  /* GET /v1/meetings/:id/timeline?source=post|realtime */
  fetchTimeline(id, source = 'post') {
    return http.get(`/v1/meetings/${encodeURIComponent(id)}/timeline?source=${source}`)
  },

  /* PATCH /v1/segments/:id  { finalText, revision } */
  saveSegment({ id, finalText, revision }) {
    return http.patch(`/v1/segments/${encodeURIComponent(id)}`, { finalText, revision })
  },

  /* POST /v1/meetings/:id/asr/rerun */
  rerunAsr(id) {
    return http.post(`/v1/meetings/${encodeURIComponent(id)}/asr/rerun`)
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

  /* POST /v1/meetings/:id/assets —— 上传一段本机录音（二进制流） */
  uploadAsset(id, blob, meta) {
    const params = new URLSearchParams({
      pid: String(meta.pid || ''),
      part: String(meta.part || 1),
      offsetMs: String(meta.offsetMs || 0),
      durationMs: String(meta.durationMs || 0)
    })
    return uploadBlob(`/v1/meetings/${encodeURIComponent(id)}/assets?${params}`, blob, {
      timeout: 5 * 60 * 1000
    })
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

  /* GET /v1/meetings/:id/exports */
  listExports(id) {
    return http.get(`/v1/meetings/${encodeURIComponent(id)}/exports`)
  },

  /* POST /v1/meetings/:id/exports */
  createExport(id, payload) {
    return http.post(`/v1/meetings/${encodeURIComponent(id)}/exports`, payload)
  },

  /* GET /v1/exports/:id/download */
  downloadExport(item) {
    return downloadExportFile(item)
  },

  /* 接口连通性与往返延迟 */
  ping
}
