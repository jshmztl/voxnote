/* 声笺 · 唯一 mock 数据源 */
export const DB = {
  meeting: {
    id: 'm_20261214_0912',
    title: '产品周会 · 12 月 14 日',
    roomId: 'm_0912',
    host: '林岸',
    startedAt: '2026-12-14 09:12',
    durationSec: 2538,
    segmentCount: 128,
    pendingCount: 6,
    languages: '中文（普通话）'
  },

  devices: [
    { id: 'mic-array', name: '麦克风阵列 (Realtek(R) Audio)', kind: '内置' },
    { id: 'airpods', name: 'AirPods Pro', kind: '蓝牙' },
    { id: 'usb-conf', name: 'USB Conference Mic (Jabra 410)', kind: 'USB' }
  ],

  checks: [
    { key: 'permission', label: '麦克风权限', value: '已授权', ok: true, icon: 'shield-check' },
    { key: 'device', label: '输入设备', value: '采样率 48 kHz', ok: true, icon: 'mic' },
    { key: 'echo', label: '回声消除', value: '检测通过', ok: true, icon: 'check-circle' },
    { key: 'network', label: '网络质量', value: '42 ms · 0% 丢包', ok: true, icon: 'wifi' },
    { key: 'env', label: '环境噪声', value: '-44 dB FS · 略高', ok: false, icon: 'volume-2' }
  ],

  participants: [
    { id: 'p1', name: '林岸', role: '主持 · 产品', c: '#007AFF', muted: false, tag: '主持' },
    { id: 'p2', name: '周予', role: '产品', c: '#00C7BE', muted: true },
    { id: 'p3', name: '陈默', role: '后端', c: '#FF9500', muted: false },
    { id: 'p4', name: '苏芮', role: '设计', c: '#FF375F', muted: false },
    { id: 'p5', name: '郑一鸣', role: '客户端', c: '#5856D6', muted: false },
    { id: 'p6', name: '何雨', role: '运营', c: '#34C759', muted: false },
    { id: 'p7', name: '唐其', role: '测试', c: '#30B0C7', muted: false },
    { id: 'p8', name: '罗嘉', role: '数据', c: '#AF52DE', muted: false },
    { id: 'p9', name: '徐清', role: '市场', c: '#A2845E', muted: true },
    { id: 'p10', name: '顾南', role: '客服', c: '#6C6C70', muted: false }
  ],

  /* 会后重识别（post）与实时识别（realtime）刻意保留差异 */
  segments: [
    {
      id: 's1', pid: 'p1', start: 12, end: 27, conf: 0.93,
      realtime: '今天主要把语音会议室的链路对齐一下，先看录音分轨。',
      post: '今天主要把语音会议室的链路对齐一下，先看录音分轨。',
      final: ''
    },
    {
      id: 's2', pid: 'p2', start: 34, end: 52, conf: 0.88,
      realtime: '上周的邀请链接已经跑通了，这周想确认十个人同时讲话能不能都录下来。',
      post: '上周的邀请链接已经跑通了，这周想确认十个人同时讲话能不能都录下来。',
      final: ''
    },
    {
      id: 's3', pid: 'p3', start: 61, end: 95, conf: 0.91,
      realtime: '服务端是单流录制，每个人一个文件，不会先去混音，所以身份不会丢。',
      post: '服务端是单流录制，每个人一个文件，不会先去混音，所以身份不会丢。',
      final: '服务端用单流录制，每人一路文件，不做混音，说话人身份不会丢。'
    },
    {
      id: 's4', pid: 'p4', start: 112, end: 140, conf: 0.72,
      realtime: '苏瑞提的 Voxnote 方案里，第三版我建议保留主人音轨的视觉分组。',
      post: '苏芮提的 Voxnote 方案里，第三版我建议保留逐人音轨的视觉分组。',
      final: ''
    },
    {
      id: 's5', pid: 'p1', start: 152, end: 178, conf: 0.95,
      realtime: '对，时间轴一定要能看出来是谁在说，不能只有一条灰线。',
      post: '对，时间轴一定要能看出来是谁在说，不能只有一条灰线。',
      final: ''
    },
    {
      id: 's6', pid: 'p5', start: 201, end: 246, conf: 0.84,
      realtime: '客户端这边麦克风热插拔要处理，切设备的时候会断一段，得在上报里标出来。',
      post: '客户端这边麦克风热插拔要处理，切设备的时候会断一段，得在事件上报里标出来。',
      final: ''
    },
    {
      id: 's7', pid: 'p6', start: 268, end: 299, conf: 0.68,
      realtime: '运营这边统计了一下，上个月一共开了三百二十场，平均每场四十分钟。',
      post: '运营这边统计了一下，上个月一共开了 320 场，平均每场 40 分钟。',
      final: ''
    },
    {
      id: 's8', pid: 'p7', start: 331, end: 372, conf: 0.9,
      realtime: '测试用例我列了十二个，重点覆盖断线重连、静音和录音缺口。',
      post: '测试用例我列了 12 个，重点覆盖断线重连、静音和录音缺口。',
      final: ''
    },
    {
      id: 's9', pid: 'p8', start: 410, end: 468, conf: 0.86,
      realtime: '从数据上看，字幕出现得慢，用户就会一直盯着屏幕，反而影响开会。',
      post: '从数据上看，字幕出现得慢，用户就会一直盯着屏幕，反而影响开会。',
      final: ''
    },
    {
      id: 's10', pid: 'p4', start: 502, end: 540, conf: 0.79,
      realtime: '所以设计上我倾向把字幕做成弱提示，不抢主画面。',
      post: '所以设计上我倾向把字幕做成弱提示，不抢主画面。',
      final: ''
    },
    {
      id: 's11', pid: 'p1', start: 612, end: 668, conf: 0.94,
      realtime: '这周先跑通两个人的通话和分轨，下周再加到十个人。',
      post: '这周先跑通两个人的通话和分轨，下周再加到 10 个人。',
      final: ''
    },
    {
      id: 's12', pid: 'p10', start: 720, end: 770, conf: 0.81,
      realtime: '客服那边反馈，用户最常问的是录音能不能自己重听一遍。',
      post: '客服那边反馈，用户最常问的是录音能不能自己重听一遍。',
      final: ''
    },
    {
      id: 's13', pid: 'p3', start: 902, end: 980, conf: 0.87,
      realtime: '会后重识别我建议换一个引擎，实时那套在噪声里断句太碎。',
      post: '会后重识别我建议换一个引擎，实时那套在噪声里断句太碎。',
      final: ''
    },
    {
      id: 's14', pid: 'p1', start: 1010, end: 1062, conf: 0.92,
      realtime: '可以，两套结果都留着，人工定稿以会后那套为主。',
      post: '可以，两套结果都留着，人工定稿以会后那套为主。',
      final: ''
    },
    {
      id: 's15', pid: 'p9', start: 1820, end: 1888, conf: 0.75,
      realtime: '市场这边的宣传口径，先不要说完全替代会议纪要。',
      post: '市场这边的宣传口径，先不要说完全替代会议纪要。',
      final: ''
    },
    {
      id: 's16', pid: 'p2', start: 2105, end: 2150, conf: 0.89,
      realtime: '导出先做 SRT，ASS 和图片放在下一个版本。',
      post: '导出先做 SRT，ASS 和图片放在下一个版本。',
      final: ''
    },
    {
      id: 's17', pid: 'p1', start: 2390, end: 2452, conf: 0.93,
      realtime: '好，今天就到这里，会后纪要我会在时间轴里直接定稿。',
      post: '好，今天就到这里，会后纪要我会在时间轴里直接定稿。',
      final: ''
    }
  ],

  subsFeed: [
    { pid: 'p1', t: 41 * 60 + 2, text: '好，今天就到这里，会后纪要我会在时间轴里直接定稿。', draft: false },
    { pid: 'p2', t: 41 * 60 + 48, text: '导出先做 SRT，ASS 和图片放在下一个版本。', draft: false },
    { pid: 'p9', t: 41 * 60 + 12, text: '市场这边的宣传口径，先不要说完全替代会议纪要。', draft: false },
    { pid: 'p3', t: 40 * 60 + 6, text: '会后重识别我建议换一个引擎，实时那套在噪声里断句太碎。', draft: false },
    { pid: 'p1', t: 39 * 60 + 32, text: '可以，两套结果都留着，人工定稿以会后那套为主。', draft: false }
  ],

  exportHistory: [
    { id: 'exp_20261214_1005', name: '产品周会_1214.srt', type: 'SRT', size: '38 KB', at: '12-14 10:05', status: 'done' },
    { id: 'exp_20261212_1822', name: '产品周会_1212.ass', type: 'ASS', size: '52 KB', at: '12-12 18:22', status: 'done' },
    { id: 'exp_20261212_1824', name: '产品周会_1212_封面.png', type: 'PNG', size: '1.2 MB', at: '12-12 18:24', status: 'done' }
  ],

  meetings: [
    {
      id: 'm_20261214_0912', title: '产品周会 · 12 月 14 日', status: 'live', role: 'host',
      day: '14', month: '12月', startedAt: '今天 09:12', durationSec: 2538,
      participants: 10, segments: 0, recording: true, captions: true,
      members: ['林岸', '周予', '陈默', '苏芮', '郑一鸣', '何雨', '唐其', '罗嘉', '徐清', '顾南']
    },
    {
      id: 'm_20261216_1000', title: '下周规划 · 12 月 16 日', status: 'scheduled', role: 'host',
      day: '16', month: '12月', startedAt: '周三 10:00', durationSec: 0,
      participants: 0, segments: 0, invite: 'https://voxnote.app/j/m_1016',
      members: ['林岸']
    },
    {
      id: 'm_20261212_1600', title: '客户访谈 · 12 月 12 日', status: 'processing', role: 'member',
      day: '12', month: '12月', startedAt: '12-12 16:00', durationSec: 2210,
      participants: 4, segments: 0, progress: 70, doneTracks: 7, totalTracks: 10,
      members: ['周予', '苏芮', '顾南', '罗嘉']
    },
    {
      id: 'm_20261213_1400', title: '设计评审 · 12 月 13 日', status: 'ready', role: 'host',
      day: '13', month: '12月', startedAt: '昨天 14:00', durationSec: 3492,
      participants: 6, segments: 214, recording: true, captions: true,
      members: ['林岸', '苏芮', '周予', '郑一鸣', '何雨', '唐其']
    },
    {
      id: 'm_20261211_1030', title: '技术方案对齐 · 12 月 11 日', status: 'ready', role: 'member',
      day: '11', month: '12月', startedAt: '12-11 10:30', durationSec: 1900,
      participants: 5, segments: 96, recording: true, captions: true,
      members: ['陈默', '林岸', '郑一鸣', '唐其', '罗嘉']
    },
    {
      id: 'm_20261210_0930', title: '运营周会 · 12 月 10 日', status: 'ready', role: 'member',
      day: '10', month: '12月', startedAt: '12-10 09:30', durationSec: 1325,
      participants: 4, segments: 61, recording: true, captions: false,
      members: ['何雨', '徐清', '顾南', '林岸']
    },
    {
      id: 'm_20261120_1500', title: '候选人面试 · 11 月 20 日', status: 'expired', role: 'host',
      day: '20', month: '11月', startedAt: '11-20 15:00', durationSec: 2700,
      participants: 2, segments: 0, recording: true, captions: true,
      members: ['林岸', '顾南']
    }
  ]
}

export const PARTICIPANT_GRADIENTS = [
  'linear-gradient(135deg, #4DA6FF, #007AFF)',
  'linear-gradient(135deg, #3FE0D6, #00A79D)',
  'linear-gradient(135deg, #FFC061, #FF9500)',
  'linear-gradient(135deg, #FF7A98, #FF375F)',
  'linear-gradient(135deg, #8B89F0, #5856D6)',
  'linear-gradient(135deg, #6FE38C, #28A745)'
]
