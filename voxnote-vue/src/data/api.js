/* 数据接口层：桌面端走 IPC、浏览器走 HTTP，两者契约一致（详见 ./http） */
import { http, ping, downloadExportFile, API_BASE } from './http'

export { API_BASE }

export const API = {
  /* GET /v1/meetings */
  fetchMeetings() {
    return http.get('/v1/meetings')
  },

  /* GET /v1/meetings/:id */
  fetchMeeting(id) {
    return http.get(`/v1/meetings/${encodeURIComponent(id)}`)
  },

  /* GET /v1/meetings/:id/detail */
  fetchMeetingDetail(id) {
    return http.get(`/v1/meetings/${encodeURIComponent(id)}/detail`)
  },

  /* GET /v1/meetings/live */
  fetchLiveMeeting() {
    return http.get('/v1/meetings/live')
  },

  /* POST /v1/meetings */
  createMeeting(payload) {
    return http.post('/v1/meetings', {
      title: payload.title,
      recording: payload.recording,
      captions: payload.captions,
      host: payload.host
    })
  },

  /* POST /v1/meetings/:id/start */
  startMeeting(id) {
    return http.post(`/v1/meetings/${encodeURIComponent(id)}/start`)
  },

  /* POST /v1/meetings/:id/end  { durationSec } */
  endMeeting(id, durationSec) {
    return http.post(`/v1/meetings/${encodeURIComponent(id)}/end`, { durationSec })
  },

  /* POST /v1/meetings/:id/lock  { locked } */
  lockMeeting(id, locked) {
    return http.post(`/v1/meetings/${encodeURIComponent(id)}/lock`, { locked })
  },

  /* POST /v1/meetings/join  { code } */
  joinMeeting(code) {
    return http.post('/v1/meetings/join', { code })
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
  fetchSubtitles(id, after = 0) {
    return http.get(`/v1/meetings/${encodeURIComponent(id)}/subtitles?after=${after}`)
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
