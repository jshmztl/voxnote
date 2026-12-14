/* 声笺 VOXNOTE · API stub 层
 * 这里只返回 mock，签名与未来真实接口保持一致，后续替换实现即可。
 * 约定：所有函数返回 Promise，包含模拟延迟，便于展示 loading / 成功态。
 */
const API = {
  /* GET /v1/meetings/:id */
  async fetchMeeting() {
    await delay(220);
    return { code: 0, data: DB.meeting };
  },

  /* POST /v1/meetings/:id/devices/check */
  async checkDevices() {
    await delay(760);
    // TODO: replace with POST /v1/meetings/:id/devices/check
    return { code: 0, data: { latencyMs: 42, packetLoss: 0, noiseDb: -58, echoPass: true } };
  },

  /* GET /v1/meetings/:id/timeline?source=post|realtime */
  async fetchSegments() {
    await delay(420);
    return { code: 0, data: DB.segments.slice() };
  },

  /* PATCH /v1/transcripts/:segmentId  { finalText, revision } */
  async saveSegment(payload) {
    await delay(320);
    // TODO: replace with PATCH /v1/transcripts/:segmentId
    var seg = DB.segments.find(function (s) { return s.id === payload.id; });
    if (seg) seg.final = payload.finalText;
    return { code: 0, data: { id: payload.id, revision: (payload.revision || 1) + 1 } };
  },

  /* POST /v1/meetings/:id/asr/rerun */
  async rerunAsr() {
    await delay(1400);
    // TODO: replace with POST /v1/meetings/:id/asr/rerun
    return { code: 0, data: { jobId: 'asr_20261214_1042', queued: 10 } };
  },

  /* POST /v1/meetings/:id/exports */
  async createExport(payload) {
    await delay(900);
    // TODO: replace with POST /v1/meetings/:id/exports
    return {
      code: 0,
      data: {
        exportId: 'exp_' + Date.now(),
        type: payload.type,
        fileName: payload.fileName,
        signedUrl: '#'
      }
    };
  },

  /* GET /v1/meetings/:id/exports */
  async listExports() {
    await delay(260);
    return { code: 0, data: DB.exports.slice() };
  }
};

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}
