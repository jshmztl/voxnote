/* 合流回放引擎：一路音轨一个 <audio> 元素，按 offsetMs 对齐到同一条时间轴
 * 不下载整段、不转码、不占大内存；每路音量直接作用在元素上，
 * 进度由 performance 时钟驱动，避免各元素 currentTime 的抖动影响对齐。
 */

export function createMixPlayer() {
  let clips = []
  let duration = 0
  let position = 0
  let playing = false
  let clock = 0
  let joinTimer = 0

  function clamp(value) {
    const number = Number(value) || 0
    return Math.max(0, Math.min(number, duration))
  }

  function currentPosition() {
    if (!playing) return position
    return Math.min(duration, (performance.now() - clock) / 1000)
  }

  function clipEnd(clip) {
    const len = Number(clip.length) || 0
    return len > 0 ? clip.start + len : Infinity
  }

  function clipCovers(clip, t) {
    return t >= clip.start - 0.001 && t < clipEnd(clip) - 0.05
  }

  /* 起点落在空白区间（录制开始前 / 分段之间的空档）时，直接跳到下一段有声音的位置：
   * 既能马上出声，也保证 play() 发生在用户点击的同一个调用栈里（不会被自动播放策略拦掉） */
  function nextAudibleTime(from) {
    const t = clamp(from)
    if (clips.some((clip) => clipCovers(clip, t))) return t
    let next = Infinity
    clips.forEach((clip) => {
      if (clip.start > t && clip.start < next) next = clip.start
    })
    return Number.isFinite(next) ? clamp(next) : t
  }

  function seekAndPlay(clip, local) {
    clip.active = true
    clip.finished = false
    try {
      clip.element.currentTime = Math.max(0, local)
    } catch (e) {
      /* 元数据还没就绪时设置 currentTime 会抛错，下一轮对表再试 */
    }
    const task = clip.element.play()
    if (task && task.catch) task.catch(() => {})
  }

  /* 每 200 ms 对一次表：补进刚到起点的音轨，并把落后太多的分片校正回来
   * 拖动后浏览器要重新缓冲，偏移超过 300 ms 才纠一次，避免频繁 seek 卡顿 */
  function joinDue() {
    if (!playing) return
    const current = currentPosition()
    const nowMs = performance.now()
    clips.forEach((clip) => {
      const local = current - clip.start
      if (local < 0) return
      if (clip.length && local >= clip.length - 0.05) return
      if (clip.finished) return
      if (!clip.active || clip.element.paused) {
        seekAndPlay(clip, local)
        return
      }
      if (Math.abs(clip.element.currentTime - local) > 0.3 && nowMs - (clip.syncAt || 0) > 2500) {
        clip.syncAt = nowMs
        try {
          clip.element.currentTime = Math.max(0, local)
        } catch (e) {
          /* 正在 seek 的元素可能暂时拒绝赋值，下次再试 */
        }
      }
    })
  }

  function start(from) {
    window.clearInterval(joinTimer)
    clips.forEach((clip) => {
      clip.active = false
      clip.finished = false
      clip.syncAt = 0
      try {
        clip.element.pause()
      } catch (e) {
        /* 元素已销毁时忽略 */
      }
    })
    position = nextAudibleTime(from)
    playing = true
    clock = performance.now() - position * 1000
    joinDue()
    joinTimer = window.setInterval(joinDue, 200)
  }

  function stop() {
    window.clearInterval(joinTimer)
    joinTimer = 0
    clips.forEach((clip) => {
      clip.active = false
      try {
        clip.element.pause()
      } catch (e) {
        /* 元素已销毁时忽略 */
      }
    })
  }

  return {
    /* 传入 [{ pid, start, length, element }]，返回按偏移算出的总时长（秒） */
    setClips(list) {
      clips = Array.isArray(list) ? list : []
      clips.forEach((clip) => {
        clip.element.onended = () => {
          clip.finished = true
          clip.active = false
        }
      })
      duration = clips.reduce(
        (max, clip) => Math.max(max, clip.start + (Number(clip.length) || 0)),
        0
      )
      position = 0
      playing = false
      return duration
    },
    duration: () => duration,
    position: currentPosition,
    isPlaying: () => playing,
    play(from = position) {
      if (!duration) return
      start(from)
    },
    pause() {
      if (!playing) return
      position = currentPosition()
      playing = false
      stop()
    },
    seek(seconds) {
      if (playing) start(seconds)
      else position = clamp(seconds)
    },
    setTrackVolume(pid, value) {
      const volume = Math.max(0, Math.min(1, Number(value) || 0))
      clips.forEach((clip) => {
        if (clip.pid === pid) clip.element.volume = volume
      })
    },
    destroy() {
      stop()
      playing = false
      clips.forEach((clip) => {
        clip.element.removeAttribute('src')
        try {
          clip.element.load()
        } catch (e) {
          /* 释放网络连接失败不影响退出 */
        }
      })
      clips = []
    }
  }
}
