/* 兼容性诊断页入口（app:// 下以普通脚本运行）
 * 只做两件事：跑 desktop/poc/suite.js 的诊断项，把结果渲染到页面并打到控制台。
 * 不落盘、不上报：避免把运行环境信息与凭据痕迹留在仓库或安装目录。
 */
(function () {
  'use strict'

  var ui = window.__POC_UI__

  function fatal(message) {
    ui.render([{
      id: 'fatal',
      title: 'POC 执行',
      status: 'FAIL',
      detail: String(message)
    }])
    console.error('[poc] ' + message)
  }

  function summarize(results) {
    var counts = { PASS: 0, FAIL: 0, BLOCKED: 0, SKIP: 0, INFO: 0 }
    results.forEach(function (item) {
      counts[item.status] = (counts[item.status] || 0) + 1
    })
    console.log(
      '[poc] 通过 ' + counts.PASS + ' · 失败 ' + counts.FAIL + ' · 缺凭据 ' + counts.BLOCKED +
      ' · 跳过 ' + counts.SKIP + ' · 信息 ' + counts.INFO
    )
    results.forEach(function (item) {
      console.log('[poc] ' + String(item.status).padEnd(7) + ' ' + String(item.id).padEnd(24) + ' ' + item.detail)
    })
  }

  async function boot() {
    if (!window.voxnote || !window.voxnote.poc) {
      fatal('未检测到 preload 暴露的桌面契约，请通过 npm run poc 启动')
      return
    }

    var config = await window.voxnote.poc.getConfig()

    ui.mount({
      mode: config.mode,
      perm: config.perm,
      fakeMic: config.fakeMic,
      platform: config.platform,
      versions: config.versions,
      userId: config.userId,
      roomId: config.roomId,
      hasCredential: Boolean(config.credentials && config.credentials.sdkAppId && config.credentials.userSig)
    })

    try {
      var report = await window.__POC_SUITE__.run({
        TRTC: window.TRTC,
        source: 'UMD trtc.js（app:// 直载，未打包）',
        mode: config.mode,
        perm: config.perm,
        fakeMic: config.fakeMic,
        host: config,
        credentials: config.credentials,
        userId: config.userId,
        roomId: config.roomId,
        roomStayMs: config.roomStayMs,
        assetsPath: null,
        log: function (message) { console.log('[suite] ' + message) },
        onUpdate: function (results) { ui.render(results) }
      })
      summarize(report.results || [])
      if (config.reportPath) {
        var saved = await window.voxnote.poc.saveReport(report)
        console.log('[poc] 结果落盘：' + saved.path)
      }
    } catch (err) {
      fatal((err && err.stack) || err)
    }
  }

  boot()
})()
