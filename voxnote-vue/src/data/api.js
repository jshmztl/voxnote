/* API stub 层：只返回 mock，签名与真实接口一致
 * 后端接入时替换实现即可，调用方无需改动。
 */
import { DB } from './mock'

export const API = {
  /* GET /v1/meetings/:id */
  async fetchMeeting() {
    await delay(220)
    return { code: 0, data: DB.meeting }
  },

  /* GET /v1/meetings */
  async fetchMeetings() {
    await delay(260)
    return { code: 0, data: DB.meetings.map((item) => ({ ...item })) }
  },

  /* POST /v1/meetings */
  async createMeeting(payload) {
    await delay(700)
    return {
      code: 0,
      data: {
        meetingId: 'm_' + Date.now(),
        roomId: 'm_1016',
        inviteCode: '8K2M4Q',
        recording: !!payload.recording,
        captions: !!payload.captions
      }
    }
  },

  /* POST /v1/meetings/join  { code } */
  async joinMeeting(code) {
    await delay(480)
    return { code: 0, data: { ok: true, code } }
  },

  /* POST /v1/meetings/:id/devices/check */
  async checkDevices() {
    await delay(760)
    return { code: 0, data: { latencyMs: 42, packetLoss: 0, noiseDb: -58, echoPass: true } }
  },

  /* GET /v1/meetings/:id/timeline?source=post|realtime */
  async fetchSegments() {
    await delay(420)
    return { code: 0, data: DB.segments.map((s) => ({ ...s })) }
  },

  /* PATCH /v1/transcripts/:segmentId  { finalText, revision } */
  async saveSegment(payload) {
    await delay(320)
    return { code: 0, data: { id: payload.id, revision: (payload.revision || 1) + 1 } }
  },

  /* POST /v1/meetings/:id/asr/rerun */
  async rerunAsr() {
    await delay(1400)
    return { code: 0, data: { jobId: 'asr_20261214_1042', queued: 10 } }
  },

  /* POST /v1/meetings/:id/exports */
  async createExport(payload) {
    await delay(900)
    return {
      code: 0,
      data: {
        exportId: 'exp_' + Date.now(),
        type: payload.type,
        fileName: payload.fileName,
        signedUrl: '#'
      }
    }
  },

  /* GET /v1/meetings/:id/exports */
  async listExports() {
    await delay(260)
    return { code: 0, data: DB.exportHistory.map((item) => ({ ...item })) }
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
