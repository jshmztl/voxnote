/* file:// 静态版入口：TRTC 由 UMD <script> 提供，这里只负责跑诊断 */
(function () {
  'use strict'

  var host = window.__POC_HOST__ || {}
  var ui = window.__POC_UI__

  ui.mount({
    mode: host.mode,
    perm: host.perm,
    fakeMic: host.fakeMic,
    platform: host.platform,
    versions: host.versions
  })

  async function boot() {
    try {
      var report = await window.__POC_SUITE__.run({
        TRTC: window.TRTC,
        source: 'UMD trtc.js（<script> 直载，未打包）',
        mode: host.mode,
        perm: host.perm,
        fakeMic: host.fakeMic,
        host: host,
        placeholder: { sdkAppId: host.sdkAppId },
        assetsPath: host.denoiserAssets,
        log: function (message) { if (host.log) host.log(message) },
        onUpdate: function (results) { ui.render(results) }
      })
      await host.submit(report)
    } catch (err) {
      var fatal = {
        mode: host.mode,
        perm: host.perm,
        fakeMic: host.fakeMic,
        source: 'UMD trtc.js（<script> 直载，未打包）',
        results: [{
          id: 'fatal',
          title: 'POC 执行',
          status: 'FAIL',
          detail: String((err && err.stack) || err)
        }]
      }
      ui.render(fatal.results)
      await host.submit(fatal)
    }
  }

  boot()
})()
