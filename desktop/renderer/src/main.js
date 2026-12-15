import TRTC from 'trtc-sdk-v5'

const host = window.__POC_HOST__ || {}
const ui = window.__POC_UI__

ui.mount({
  mode: host.mode,
  perm: host.perm,
  fakeMic: host.fakeMic,
  platform: host.platform,
  versions: host.versions
})

async function boot() {
  try {
    const report = await window.__POC_SUITE__.run({
      TRTC,
      source: 'npm:trtc-sdk-v5（Vite ESM 打包）',
      mode: host.mode,
      perm: host.perm,
      fakeMic: host.fakeMic,
      host,
      placeholder: { sdkAppId: host.sdkAppId },
      assetsPath: host.denoiserAssets,
      log: (message) => host.log && host.log(message),
      onUpdate: (results) => ui.render(results)
    })
    await host.submit(report)
  } catch (err) {
    const fatal = {
      mode: host.mode,
      perm: host.perm,
      fakeMic: host.fakeMic,
      source: 'npm:trtc-sdk-v5（Vite ESM 打包）',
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
