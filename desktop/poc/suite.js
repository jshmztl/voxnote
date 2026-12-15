/*
 * TRTC × Electron 诊断套件（普通脚本，无 import/export）
 *
 * 设计原则：
 * 1. 每一项都可证伪，结论只写"跑出来的事实"，不写推测；
 * 2. 缺凭据 / 缺硬件的项一律 BLOCKED 或 SKIP，绝不标 PASS；
 * 3. dev(http)、file://、app:// 三种加载方式复用同一份套件，便于横向对比。
 */
(function (global) {
  'use strict'

  var PASS = 'PASS'
  var FAIL = 'FAIL'
  var BLOCKED = 'BLOCKED'
  var SKIP = 'SKIP'
  var INFO = 'INFO'

  function errInfo(err) {
    if (!err) return { message: '未知错误' }
    var info = {
      name: err.name || '',
      message: err.message || String(err)
    }
    if (err.code !== undefined) info.code = err.code
    if (err.errCode !== undefined) info.errCode = err.errCode
    if (err.extraCode !== undefined) info.extraCode = err.extraCode
    if (err.functionName !== undefined) info.functionName = err.functionName
    if (err.stack) info.stack = String(err.stack).split('\n').slice(0, 4).join('\n')
    return info
  }

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error(label + ' 超时 ' + ms + 'ms'))
      }, ms)
      Promise.resolve(promise).then(function (value) {
        clearTimeout(timer)
        resolve(value)
      }, function (error) {
        clearTimeout(timer)
        reject(error)
      })
    })
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms) })
  }

  function collectEnv(opts) {
    var host = opts.host || {}
    return {
      mode: opts.mode,
      perm: opts.perm,
      fakeMic: !!opts.fakeMic,
      sdkSource: opts.source || '',
      protocol: location.protocol,
      origin: location.origin,
      href: location.href,
      isSecureContext: global.isSecureContext === true,
      crossOriginIsolated: global.crossOriginIsolated === true,
      hasMediaDevices: !!navigator.mediaDevices,
      userAgent: navigator.userAgent,
      platform: host.platform || '',
      versions: host.versions || {},
      permissionNote: host.permissionNote || null,
      hardwareConcurrency: navigator.hardwareConcurrency || 0
    }
  }

  async function run(opts) {
    var o = opts || {}
    var TRTC = o.TRTC || global.TRTC
    var results = []
    var host = o.host || {}
    var startedAt = new Date().toISOString()
    var t0 = Date.now()
    var trtc = null

    function report(item) {
      item.ts = new Date().toISOString()
      results.push(item)
      if (typeof o.onUpdate === 'function') {
        try { o.onUpdate(results) } catch (e) { /* UI 出错不影响诊断 */ }
      }
    }

    function log(message) {
      if (typeof o.log === 'function') {
        try { o.log(message) } catch (e) { /* ignore */ }
      }
    }

    async function step(id, title, fn) {
      var start = Date.now()
      try {
        var out = (await fn()) || {}
        report({
          id: id,
          title: title,
          status: out.status || PASS,
          detail: out.detail || '通过',
          data: out.data,
          durationMs: Date.now() - start
        })
      } catch (err) {
        var info = errInfo(err)
        report({
          id: id,
          title: title,
          status: FAIL,
          detail: info.name ? info.name + ': ' + info.message : info.message,
          data: info,
          durationMs: Date.now() - start
        })
      }
    }

    /* ---------------- 1. 环境事实 ---------------- */
    var env = collectEnv(o)
    report({
      id: 'env',
      title: '运行环境事实',
      status: INFO,
      detail: env.protocol + ' · secureContext=' + env.isSecureContext +
        ' · Chromium ' + (env.versions.chrome || '?') + ' · Electron ' + (env.versions.electron || '?'),
      data: env
    })

    /* ---------------- 2. WebRTC / 媒体基础能力 ---------------- */
    await step('w3c-capabilities', 'WebRTC 与媒体 API 可用性', async function () {
      var AudioCtor = global.AudioContext || global.webkitAudioContext
      var caps = {
        RTCPeerConnection: typeof global.RTCPeerConnection === 'function',
        RTCRtpSender: typeof global.RTCRtpSender === 'function',
        RTCRtpReceiver: typeof global.RTCRtpReceiver === 'function',
        mediaDevices: !!navigator.mediaDevices,
        getUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
        enumerateDevices: !!(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices),
        audioContext: typeof AudioCtor === 'function',
        audioWorklet: !!(AudioCtor && AudioCtor.prototype && 'audioWorklet' in AudioCtor.prototype),
        mediaRecorder: typeof global.MediaRecorder === 'function',
        webCodecsVideo: typeof global.VideoEncoder === 'function' && typeof global.VideoDecoder === 'function',
        webCodecsAudio: typeof global.AudioEncoder === 'function',
        permissionsApi: !!(navigator.permissions && navigator.permissions.query)
      }
      if (caps.permissionsApi) {
        try {
          var status = await navigator.permissions.query({ name: 'microphone' })
          caps.micPermissionState = status.state
        } catch (err) {
          caps.micPermissionState = 'query-failed:' + (err && err.name)
        }
      }
      var ok = caps.RTCPeerConnection && caps.getUserMedia
      return {
        status: ok ? PASS : FAIL,
        detail: ok
          ? 'RTCPeerConnection / getUserMedia 均可用；microphone 权限状态=' + (caps.micPermissionState || '未知')
          : '缺少 RTCPeerConnection 或 getUserMedia，SDK 无法工作',
        data: caps
      }
    })

    /* 降低 SDK 自身日志噪音，只保留 warning/error，便于从控制台定位问题 */
    if (TRTC && typeof TRTC.setLogLevel === 'function') {
      try { TRTC.setLogLevel(2) } catch (err) { /* ignore */ }
    }

    /* ---------------- 3. SDK 是否真的加载成功 ---------------- */
    await step('sdk-load', 'TRTC Web SDK 加载', async function () {
      if (!TRTC) {
        return { status: FAIL, detail: '全局 TRTC 不存在，SDK 未加载成功' }
      }
      var version = ''
      try { version = TRTC.VERSION || '' } catch (err) { version = '' }
      return {
        status: PASS,
        detail: 'SDK 已加载（' + (o.source || '未知来源') + '），VERSION=' + (version || '未暴露'),
        data: {
          version: version,
          hasCreate: typeof TRTC.create === 'function',
          hasIsSupported: typeof TRTC.isSupported === 'function',
          hasGetMicrophoneList: typeof TRTC.getMicrophoneList === 'function',
          hasGetPermissions: typeof TRTC.getPermissions === 'function',
          hasSetLogLevel: typeof TRTC.setLogLevel === 'function',
          eventKeys: TRTC.EVENT ? Object.keys(TRTC.EVENT).length : 0
        }
      }
    })

    /* ---------------- 4. SDK 自检 ---------------- */
    await step('sdk-isSupported', 'TRTC.isSupported() 自检', async function () {
      if (!TRTC || typeof TRTC.isSupported !== 'function') {
        return { status: FAIL, detail: 'SDK 未提供 isSupported' }
      }
      var result = await withTimeout(TRTC.isSupported(), 15000, 'isSupported')
      var detail = result && result.detail ? result.detail : {}
      var falseKeys = Object.keys(detail).filter(function (k) { return detail[k] === false })
      return {
        status: result && result.result ? PASS : FAIL,
        detail: (result && result.result ? 'SDK 判定当前环境受支持' : 'SDK 判定当前环境不受支持') +
          (falseKeys.length ? '；不支持项：' + falseKeys.join(', ') : ''),
        data: result
      }
    })

    /* ---------------- 5. 麦克风权限（会真正触发一次权限申请） ---------------- */
    await step('permission', '麦克风授权（SDK 侧申请）', async function () {
      if (!TRTC || typeof TRTC.getPermissions !== 'function') {
        return { status: SKIP, detail: '当前 SDK 版本无 getPermissions，改由 getUserMedia 步骤覆盖' }
      }
      var result = await withTimeout(
        TRTC.getPermissions({ request: true, types: ['microphone'] }),
        20000,
        'getPermissions'
      )
      var state = result && result.microphone
      return {
        status: state === 'granted' ? PASS : FAIL,
        detail: 'microphone=' + state + '（Electron 不弹系统框，结果取决于主进程 permissionHandler）',
        data: result
      }
    })

    /* ---------------- 6. 输入设备枚举 ---------------- */
    await step('devices', '音频输入设备枚举', async function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        return { status: FAIL, detail: 'navigator.mediaDevices 不可用，无法枚举设备' }
      }
      var raw = await navigator.mediaDevices.enumerateDevices()
      var inputs = raw.filter(function (d) { return d.kind === 'audioinput' })
      var data = {
        total: raw.length,
        inputs: inputs.map(function (d) {
          return { deviceId: d.deviceId, label: d.label, groupId: d.groupId }
        }),
        labelsVisible: inputs.some(function (d) { return !!d.label })
      }
      var trtcError = null
      if (TRTC && typeof TRTC.getMicrophoneList === 'function') {
        try {
          var list = await withTimeout(TRTC.getMicrophoneList({ requestPermission: true }), 20000, 'getMicrophoneList')
          data.trtcInputs = (list || []).map(function (d) { return { deviceId: d.deviceId, label: d.label } })
        } catch (err) {
          trtcError = errInfo(err)
        }
      }
      if (trtcError) data.trtcError = trtcError
      return {
        status: inputs.length > 0 ? PASS : FAIL,
        detail: inputs.length > 0
          ? '发现 ' + inputs.length + ' 个音频输入，label ' + (data.labelsVisible ? '可见' : '不可见（未授权）')
          : '未发现音频输入设备（无声卡 / 假设备未开启）',
        data: data
      }
    })

    /* ---------------- 7. 直接用 getUserMedia 拿麦克风 ---------------- */
    await step('getUserMedia', 'getUserMedia 麦克风流', async function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return { status: FAIL, detail: 'navigator.mediaDevices.getUserMedia 不存在' }
      }
      var stream = await withTimeout(
        navigator.mediaDevices.getUserMedia({ audio: true }),
        20000,
        'getUserMedia'
      )
      var track = stream.getAudioTracks()[0]
      var settings = track && track.getSettings ? track.getSettings() : {}
      var data = {
        label: track ? track.label : '',
        readyState: track ? track.readyState : '',
        muted: track ? track.muted : null,
        settings: settings
      }
      stream.getTracks().forEach(function (t) { t.stop() })
      return {
        status: track ? PASS : FAIL,
        detail: track
          ? '已获取音轨：' + (track.label || '(label 空)') + '，sampleRate=' + (settings.sampleRate || '?') + 'Hz'
          : '未获取到音轨',
        data: data
      }
    })

    /* ---------------- 7.5 用 WebAudio 独立测一次输入信号（不依赖 SDK） ---------------- */
    await step('webaudio-signal', 'WebAudio 采样输入信号（不经 SDK）', async function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return { status: FAIL, detail: 'navigator.mediaDevices.getUserMedia 不存在' }
      }
      var AudioCtor = global.AudioContext || global.webkitAudioContext
      if (!AudioCtor) return { status: FAIL, detail: '没有 AudioContext' }
      var stream = await withTimeout(navigator.mediaDevices.getUserMedia({ audio: true }), 20000, 'getUserMedia')
      var ctx = new AudioCtor()
      var analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      var source = ctx.createMediaStreamSource(stream)
      source.connect(analyser)
      var buf = new Float32Array(analyser.fftSize)
      var peak = 0
      var frames = 0
      var deadline = Date.now() + 1200
      while (Date.now() < deadline) {
        analyser.getFloatTimeDomainData(buf)
        for (var i = 0; i < buf.length; i += 1) {
          var abs = Math.abs(buf[i])
          if (abs > peak) peak = abs
        }
        frames += 1
        await sleep(50)
      }
      try { source.disconnect() } catch (e1) { /* ignore */ }
      try { await ctx.close() } catch (e2) { /* ignore */ }
      stream.getTracks().forEach(function (t) { t.stop() })
      var db = peak > 0.00001 ? 20 * Math.log10(peak) : -100
      return {
        status: peak > 0.0001 ? PASS : FAIL,
        detail: peak > 0.0001
          ? '输入信号峰值 ' + peak.toFixed(3) + '（' + db.toFixed(1) + ' dBFS），说明音轨里有真实波形'
          : '输入信号为静音（峰值 ' + peak + '），Chromium 假设备未喂入音频文件或真实麦克风无输入',
        data: { peak: peak, db: Number(db.toFixed(2)), frames: frames, audioContextState: ctx.state }
      }
    })

    /* ---------------- 8. 创建 TRTC 实例 ---------------- */
    await step('trtc-create', 'TRTC.create() 创建实例', async function () {
      if (!TRTC || typeof TRTC.create !== 'function') {
        return { status: FAIL, detail: 'SDK 未提供 create' }
      }
      trtc = await withTimeout(TRTC.create(), 20000, 'TRTC.create')
      return {
        status: trtc ? PASS : FAIL,
        detail: '实例已创建，可用方法 ' + Object.keys(trtc).length + ' 个',
        data: { methodKeys: Object.keys(trtc).slice(0, 40) }
      }
    })

    /* ---------------- 9. 试音链路：startLocalAudio(publish:false) + 音量 ---------------- */
    await step('trtc-local-audio', '试音链路（startLocalAudio publish:false + 音量回调）', async function () {
      if (!trtc) {
        return { status: FAIL, detail: '没有可用的 TRTC 实例' }
      }
      var volumes = []
      var events = 0
      var samplePayload = null
      var onVolume = function (payload) {
        events += 1
        if (!samplePayload) samplePayload = payload
        // v5 实际回调结构为 { result: [{ userId, volume, floatVolume }] }
        var list = payload && Array.isArray(payload.result)
          ? payload.result
          : (Array.isArray(payload) ? payload : [payload])
        list.forEach(function (info) {
          if (info && typeof info.volume === 'number') volumes.push(info.volume)
        })
      }
      if (typeof trtc.enableAudioVolumeEvaluation === 'function') {
        trtc.enableAudioVolumeEvaluation(200)
      }
      if (typeof trtc.on === 'function' && TRTC.EVENT && TRTC.EVENT.AUDIO_VOLUME) {
        trtc.on(TRTC.EVENT.AUDIO_VOLUME, onVolume)
      }
      var startInfo = null
      try {
        startInfo = await withTimeout(
          trtc.startLocalAudio({ publish: false, audioQuality: 'speech' }),
          25000,
          'startLocalAudio'
        )
      } catch (err) {
        if (typeof trtc.off === 'function' && TRTC.EVENT && TRTC.EVENT.AUDIO_VOLUME) {
          trtc.off(TRTC.EVENT.AUDIO_VOLUME, onVolume)
        }
        throw err
      }
      await sleep(2800)
      if (typeof trtc.off === 'function' && TRTC.EVENT && TRTC.EVENT.AUDIO_VOLUME) {
        trtc.off(TRTC.EVENT.AUDIO_VOLUME, onVolume)
      }
      var maxVolume = volumes.length ? Math.max.apply(null, volumes) : 0
      var audioTrack = typeof trtc.getAudioTrack === 'function' ? trtc.getAudioTrack() : null
      try { await withTimeout(trtc.stopLocalAudio(), 15000, 'stopLocalAudio') } catch (err) { /* 记录在 data */ }
      var data = {
        events: events,
        volumeSamples: volumes.slice(0, 20),
        maxVolume: maxVolume,
        hasAudioTrack: !!audioTrack,
        startResult: startInfo,
        volumePayloadShape: Array.isArray(samplePayload) ? 'array' : typeof samplePayload,
        volumePayloadSample: (function () {
          try { return JSON.parse(JSON.stringify(samplePayload)) } catch (e) { return String(samplePayload) }
        })(),
        fakeMic: !!o.fakeMic
      }
      if (!events) {
        return { status: FAIL, detail: 'startLocalAudio 成功但 2.8s 内没有收到 AUDIO_VOLUME 事件', data: data }
      }
      if (maxVolume <= 0) {
        return {
          status: FAIL,
          detail: '收到 ' + events + ' 次音量事件但峰值音量为 0' +
            (o.fakeMic ? '（Chromium 假设备默认为静音，需 --use-file-for-fake-audio-capture 才有波形）' : '（采集到静音，检查真实麦克风/系统输入）'),
          data: data
        }
      }
      return {
        status: PASS,
        detail: '试音链路打通：' + events + ' 次音量回调，峰值 ' + maxVolume + '，' + (audioTrack ? '可拿到本地音轨' : '未拿到音轨对象'),
        data: data
      }
    })

    /* ---------------- 10. 入会 + 房间驻留（真实凭据；双开验证双端互通） ---------------- */
    var remote = { users: [], audioAvailable: [], volumes: [], connections: [] }
    var entered = false
    var roomId = Number(o.roomId || 12345)
    var userId = o.userId || 'poc_user_1'

    await step('trtc-enterRoom', '入会调用（真实凭据 + 房间驻留）', async function () {
      if (!trtc) {
        return { status: FAIL, detail: '没有可用的 TRTC 实例' }
      }
      var cred = o.credentials || {}
      if (!cred.sdkAppId || !cred.userSig) {
        return { status: SKIP, detail: '未配置凭据（凭据不入库，见 desktop/scripts/run-poc.mjs），跳过入会验证' }
      }
      var params = {
        sdkAppId: Number(cred.sdkAppId),
        userId: userId,
        userSig: cred.userSig,
        roomId: roomId,
        scene: 'rtc'
      }
      var EVT = TRTC.EVENT || {}
      var detach = []
      var listen = function (key, fn) {
        if (typeof trtc.on === 'function' && EVT[key]) {
          trtc.on(EVT[key], fn)
          detach.push(function () {
            try { trtc.off(EVT[key], fn) } catch (e) { /* ignore */ }
          })
        }
      }
      var cleanup = function () {
        detach.forEach(function (fn) { fn() })
      }
      if (typeof trtc.enableAudioVolumeEvaluation === 'function') {
        trtc.enableAudioVolumeEvaluation(200)
      }
      listen('REMOTE_USER_ENTER', function (payload) { remote.users.push(payload) })
      listen('REMOTE_AUDIO_AVAILABLE', function (payload) { remote.audioAvailable.push(payload) })
      listen('CONNECTION_STATE_CHANGED', function (payload) { remote.connections.push(payload) })
      listen('AUDIO_VOLUME', function (payload) {
        var list = payload && Array.isArray(payload.result) ? payload.result : []
        list.forEach(function (info) {
          if (info && info.userId && typeof info.volume === 'number') {
            remote.volumes.push({ userId: info.userId, volume: info.volume })
          }
        })
      })
      try {
        await withTimeout(trtc.enterRoom(params), 20000, 'enterRoom')
      } catch (err) {
        cleanup()
        var info = errInfo(err)
        var text = (info.message || '') + ' ' + JSON.stringify(info.code || '')
        var credentialIssue = /sdkAppId|SDKAppID|signature|UserSig/i.test(text)
        return {
          status: credentialIssue ? BLOCKED : FAIL,
          detail: (credentialIssue ? '凭据被拒绝（检查 SDKAppID 与 UserSig 是否匹配）' : '入会失败') +
            '：' + (info.code !== undefined ? 'code=' + info.code + ' ' : '') + info.message,
          data: { error: info, params: Object.assign({}, params, { userSig: '(已隐去)' }) }
        }
      }
      entered = true
      var publishError = null
      try {
        // 真实上行：同一房间的另一个实例才能收到远端音频
        await withTimeout(
          trtc.startLocalAudio({ publish: true, audioQuality: 'speech' }),
          25000,
          'startLocalAudio'
        )
      } catch (err) {
        publishError = errInfo(err)
      }
      await sleep(o.roomStayMs || 15000)
      cleanup()
      var remoteVolumes = remote.volumes.filter(function (item) { return item.userId !== userId })
      var maxRemoteVolume = remoteVolumes.length
        ? Math.max.apply(null, remoteVolumes.map(function (item) { return item.volume }))
        : 0
      var data = {
        roomId: roomId,
        userId: userId,
        remoteUsers: remote.users,
        remoteAudioAvailable: remote.audioAvailable,
        remoteVolumeSamples: remoteVolumes.slice(0, 20),
        maxRemoteVolume: maxRemoteVolume,
        connections: remote.connections,
        publishError: publishError
      }
      try { await withTimeout(trtc.exitRoom(), 15000, 'exitRoom') } catch (err) { data.exitError = errInfo(err) }
      return {
        status: publishError ? FAIL : PASS,
        detail: publishError
          ? '已入会但上行失败：' + publishError.message
          : '入会成功（userId=' + userId + ' roomId=' + roomId + '），驻留 ' +
            Math.round((o.roomStayMs || 15000) / 1000) + 's：远端用户 ' + remote.users.length +
            ' 人，远端音轨 ' + remote.audioAvailable.length + ' 路，远端峰值音量 ' + maxRemoteVolume,
        data: data
      }
    })

    /* 双端互通结论（只依据上面跑出来的事实，不推测） */
    report({
      id: 'trtc-remote-audio',
      title: '远端音频订阅 / 双端互通',
      status: !entered ? BLOCKED : (remote.audioAvailable.length ? PASS : SKIP),
      detail: !entered
        ? '缺凭据或缺房间，无法验证'
        : remote.audioAvailable.length
          ? '已收到 ' + remote.audioAvailable.length + ' 路远端音轨，说明订阅链路通'
          : '本次单端驻留未收到远端音轨；双开执行 npm run poc -- --user poc_user_2 可验证'
    })

    /* ---------------- 11. AI 降噪插件（可选，需 assetsPath） ---------------- */
    await step('trtc-ainoiser', 'AI 降噪插件（AIDenoiser）', async function () {
      if (!trtc) return { status: BLOCKED, detail: '没有可用的 TRTC 实例' }
      if (!o.assetsPath) {
        return { status: SKIP, detail: '未提供 assetsPath，跳过（正式接入需随包分发 SDK assets）' }
      }
      try {
        await withTimeout(trtc.startLocalAudio({ publish: false, audioQuality: 'speech' }), 25000, 'startLocalAudio')
      } catch (err) {
        return { status: BLOCKED, detail: '先决条件失败（本地音频未启动）：' + errInfo(err).message }
      }
      var cred = o.credentials || {}
      var sdkAppId = Number(cred.sdkAppId || 0)
      try {
        await withTimeout(trtc.startPlugin('AIDenoiser', {
          sdkAppId: sdkAppId,
          userId: 'poc_user_1',
          userSig: cred.userSig || '',
          assetsPath: o.assetsPath
        }), 30000, 'startPlugin')
        try { await trtc.stopPlugin('AIDenoiser') } catch (e2) { /* ignore */ }
        try { await trtc.stopLocalAudio() } catch (e2) { /* ignore */ }
        return { status: PASS, detail: 'AIDenoiser 插件加载成功（assetsPath=' + o.assetsPath + '）' }
      } catch (err) {
        try { await trtc.stopLocalAudio() } catch (e2) { /* ignore */ }
        var info = errInfo(err)
        var text = (info.message || '') + ' ' + JSON.stringify(info.code || '')
        var credentialIssue = /sdkAppId|SDKAppID|signature|UserSig/i.test(text)
        var fileFetchIssue = /Failed to fetch|NetworkError|CORS/i.test(text) && /^file:/.test(String(o.assetsPath))
        return {
          status: credentialIssue ? BLOCKED : FAIL,
          detail: credentialIssue
            ? '插件拒绝凭据（需该 SDKAppID 匹配的 UserSig 才能验证）：' + (info.code !== undefined ? 'code=' + info.code + ' ' : '') + info.message
            : fileFetchIssue
              ? '插件资源加载失败：file:// 页面 fetch 本地 wasm 被拦截，assetsPath 必须走 app:// 或本地 http 服务'
              : '插件加载失败：' + (info.code !== undefined ? 'code=' + info.code + ' ' : '') + info.message,
          data: { error: info, assetsPath: o.assetsPath, sdkAppId: sdkAppId }
        }
      }
    })

    /* ---------------- 12. 必须真实凭据才能验证的能力 ---------------- */
    var blockedItems = [
      ['trtc-reconnect', '断线重连与状态机', '需要真实房间内触发网络中断，POC 无凭据'],
      ['trtc-split-track', '逐人分轨录制（云端单流录制）', '需要 TRTC 控制台开通录制 + COS + 服务端签发录制任务'],
      ['trtc-realtime-subtitle', '实时字幕 / 转写', '需要控制台开通转写能力 + 服务端回调链路']
    ]
    blockedItems.forEach(function (entry) {
      report({
        id: entry[0],
        title: entry[1],
        status: BLOCKED,
        detail: '缺凭据无法验证：' + entry[2]
      })
    })

    /* ---------------- 清理 ---------------- */
    if (trtc && typeof trtc.destroy === 'function') {
      try { await withTimeout(trtc.destroy(), 10000, 'destroy') } catch (err) {
        report({ id: 'trtc-destroy', title: '销毁实例', status: FAIL, detail: errInfo(err).message })
      }
    }

    return {
      mode: o.mode,
      perm: o.perm,
      fakeMic: !!o.fakeMic,
      source: o.source || '',
      env: env,
      startedAt: startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      results: results
    }
  }

  global.__POC_SUITE__ = { run: run }
})(window)
