/* 由会议条目生成详情页数据（移植自 voxnote-vue/src/data/meetingDetail.js）
 * 真实实现中这些数据来自 participant / recording_asset / track_event 三张表。
 */

/* 每一路 AAC 音频按 32 kbps 估算大小（MB/秒） */
const MB_PER_SEC = 0.004

export function buildMeetingDetail(meeting, participants = []) {
  const base = {
    stats: {
      duration: meeting ? meeting.durationSec || 0 : 0,
      participants: meeting ? meeting.participants || 0 : 0,
      assets: 0,
      segments: meeting ? meeting.segments || 0 : 0,
      gaps: 0
    },
    participants: [],
    assets: [],
    events: []
  }

  if (!meeting || meeting.status === 'scheduled') return base

  const names = meeting.members && meeting.members.length ? meeting.members : ['林岸']
  const isLive = meeting.status === 'live'
  const isProcessing = meeting.status === 'processing'
  const isExpired = meeting.status === 'expired'
  const duration = meeting.durationSec || 0
  const readyTracks = meeting.doneTracks || 0

  base.stats.participants = names.length

  base.participants = names.map((name, index) => {
    const person = participants.find((item) => item.name === name)
    const joinSec = 6 + index * 19
    const leaveSec = isLive || isExpired ? null : Math.max(joinSec + 30, duration - index * 11)
    const activeSec = (leaveSec || duration) - joinSec
    return {
      id: `p${index + 1}`,
      name,
      role: index === 0 ? '主持人' : person ? person.role : '参会者',
      color: person ? person.c : '#8E8E93',
      joinSec,
      leaveSec,
      speakingSec: isExpired ? 0 : Math.max(0, Math.round(activeSec * (0.14 + (index % 4) * 0.05))),
      segments: isExpired || !meeting.segments
        ? 0
        : Math.max(2, Math.round(meeting.segments / names.length) - (index % 3)),
      assets: 0,
      gaps: 0
    }
  })

  if (isExpired) {
    return base
  }

  const assets = []

  base.participants.forEach((person, index) => {
    const startMs = person.joinSec * 1000
    const endMs = (person.leaveSec || duration) * 1000
    const totalMs = Math.max(30000, endMs - startMs)
    /* 第六位成员模拟一次断线重连，音轨裂成两段并产生缺口 */
    const split = index === 5 && names.length > 5
    const gapMs = split ? 3200 : 0
    const firstPart = split ? Math.round(totalMs * 0.46) : totalMs
    const parts = split ? [firstPart, totalMs - firstPart - gapMs] : [totalMs]
    let cursor = startMs

    parts.forEach((partMs, partIndex) => {
      const status = isLive
        ? 'recording'
        : isProcessing && index >= readyTracks
          ? 'processing'
          : 'uploaded'
      assets.push({
        id: `a-${person.id}-${partIndex + 1}`,
        participantId: person.id,
        name: person.name,
        color: person.color,
        part: partIndex + 1,
        offsetMs: cursor,
        durationMs: partMs,
        status,
        key: `recordings/${meeting.id}/p${index + 1}_${partIndex + 1}.m4a`,
        size: `${((partMs / 1000) * MB_PER_SEC).toFixed(1)} MB`
      })
      cursor += partMs + gapMs
    })

    person.assets = parts.length
    person.gaps = split ? 1 : 0

    if (split) {
      const gapStartSec = Math.round((startMs + parts[0]) / 1000)
      base.events.push({
        id: `e-gap-${person.id}`,
        t: gapStartSec,
        type: 'gap',
        tone: 'warn',
        title: '录音缺口 3.2 秒',
        detail: `${person.name} 的音轨在此处断开，已归因到一次重连`
      })
      base.events.push({
        id: `e-reconnect-${person.id}`,
        t: Math.max(0, gapStartSec - 4),
        type: 'reconnect',
        tone: 'warn',
        title: '断线重连',
        detail: `${person.name} 网络中断 3.2 秒后恢复`
      })
    }

    base.events.push({
      id: `e-join-${person.id}`,
      t: person.joinSec,
      type: 'join',
      tone: 'ok',
      title: `${person.name} 加入会议`,
      detail: index === 0 ? '主持人进入房间' : '发布麦克风音轨'
    })

    if (person.leaveSec) {
      base.events.push({
        id: `e-leave-${person.id}`,
        t: person.leaveSec,
        type: 'leave',
        tone: 'idle',
        title: `${person.name} 离开会议`,
        detail: '音轨停止，录制任务继续等待其他成员'
      })
    }
  })

  if (names.length > 3) {
    base.events.push({
      id: 'e-device',
      t: Math.round(duration * 0.42),
      type: 'device',
      tone: 'warn',
      title: '切换输入设备',
      detail: `${names[3]} 从 AirPods Pro 切换到内置麦克风阵列`
    })
  }

  base.assets = assets
  base.stats.assets = assets.length
  base.stats.gaps = base.participants.reduce((sum, person) => sum + person.gaps, 0)
  base.events.sort((a, b) => a.t - b.t)

  return base
}
