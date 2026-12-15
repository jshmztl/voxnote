# TRTC Web SDK × Electron 兼容性 POC 报告

> 结论基于实机运行日志与 `desktop/reports/*.json` 原始记录，所有「未验证」项均已显式标注，没有把设计当成已实现。
>
> 关联文档：[TRTC技术实施方案.md](./TRTC技术实施方案.md)、[语音会议室架构方案对比.md](./语音会议室架构方案对比.md)

---

## 1. 结论先行

**TRTC Web SDK 能在当前 Electron 45 / Chromium 156 环境跑通音频核心链路。** 在 4 种页面加载方式（dev http、file:// UMD、file:// ESM、app:// 自定义协议）下，SDK 加载、`isSupported()`、麦克风授权、设备枚举、`startLocalAudio({publish:false})` 试音与音量回调全部实测通过，并能直接在现有 `voxnote-vue` 真实页面里注入运行。

| 问题 | 结论 |
|---|---|
| SDK 能否在 Electron 45 稳定跑通 | **能**（限已测范围：SDK 加载 + 麦克风采集 + 本地音量 + 信令调用；真实通话未验证，见 §7） |
| dev server（http://localhost:5180） | **通过**，`isSecureContext=true`，麦克风正常 |
| 生产 `file://` | **通过**（UMD 直载与 Vite ESM 产物均可运行），但**不能 fetch 本地资源**，插件类能力受限 |
| 是否需要 HTTPS / 安全上下文 | **需要"安全上下文"，不强制 HTTPS 证书**：`localhost`、`file://`、`app://` 均被 Electron 视为安全上下文；**用内网 IP 的 http 访问会直接失效**，SDK 抛 `ENV_NOT_SUPPORTED`，原文即 "please use https to deploy your page" |
| 麦克风权限在 Electron 里的表现 | **不弹系统对话框**，由主进程 `setPermissionRequestHandler` / `setPermissionCheckHandler` 决定；未注册处理器时 Electron 45 **默认自动放行**（实测），但等于全放开，不建议 |
| 必须的主进程配置 | 权限处理器（放行 `media` / `audioCapture` / `speaker-selection`）；`contextIsolation: true` + preload；生产建议 `app://` 协议（`standard + secure + supportFetchAPI`） |
| 最大风险 | **没有 SDKAppID / UserSig**：入会、双人通话、远端订阅、断线重连、分轨录制、实时转写、AI 降噪全部只能标记 BLOCKED，未取得任何成功证据 |

一句话给决策：**技术路线可行，可以进入"拿测试账号 + 双人通话"阶段；但当前证据只覆盖"客户端能不能开麦"，不覆盖"会议能不能开成"。**

---

## 2. 验证环境

| 项 | 值 |
|---|---|
| Electron | 45.7.0（npm `electron@45.7.0`） |
| Chromium | 156.0.8078.129 |
| Node（Electron 内） | 24.23.0 |
| TRTC Web SDK | `trtc-sdk-v5@5.21.3`（npm 最新稳定版，2026-12-11 发布） |
| 宿主 | Linux 容器，Xvfb `:99`，**无 `/dev/snd`（没有真实声卡）** |
| 渲染层 | 独立 POC 页面 + 真实 `voxnote-vue` 页面（dev / file:// 两套） |
| 网络 | 容器内可访问 TRTC 信令（入会请求返回服务端错误码，证明链路通） |

> 由于容器无声卡，麦克风采集用 Chromium 假设备验证：`--use-fake-device-for-media-stream` + `--use-file-for-fake-audio-capture=<3s 440Hz wav>`（POC 自动生成），并用**独立于 SDK 的 WebAudio 采样**交叉验证波形确实存在（峰值 0.31，-10.2 dBFS）。

---

## 3. 验证矩阵（10 组，全部实跑）

`npm run poc` 一次跑完，结果在 `desktop/reports/`。

| # | 场景 | 加载方式 | 权限配置 | 麦克风 | PASS | FAIL | BLOCKED |
|---|---|---|---|---|---|---|---|
| 1 | dev-handler | http://localhost:5180 | 注册处理器并放行 | 假设备 | 9 | 0 | 7 |
| 2 | dev-lan | http://10.74.2.138:5180 | 注册处理器并放行 | 假设备 | 3 | 6 | 6 |
| 3 | dev-none | http://localhost:5180 | **不注册**任何处理器 | 假设备 | 9 | 0 | 7 |
| 4 | dev-deny | http://localhost:5180 | 显式拒绝 | 假设备 | 5 | 4 | 7 |
| 5 | dev-handler-realmic | http://localhost:5180 | 注册处理器并放行 | **真实设备（不存在）** | 5 | 4 | 7 |
| 6 | file | `file://…/static/static.html` | 注册处理器并放行 | 假设备 | 9 | 1 | 6 |
| 7 | file-esm | `file://…/dist/index.html` | 注册处理器并放行 | 假设备 | 9 | 0 | 6 |
| 8 | app | `app://voxnote-poc/index.html` | 注册处理器并放行 | 假设备 | 9 | 0 | 7 |
| 9 | app-dev | 真实应用 dev `http://localhost:5180/#/` | 注册处理器并放行 | 假设备 | 10 | 0 | 6 |
| 10 | app-file | 真实应用 `file://…/voxnote-vue/dist/index.html#/` | 注册处理器并放行 | 假设备 | 10 | 0 | 6 |

BLOCKED 全部是"缺凭据"，明细见 §7；两处 FAIL 的成因分别是：

- **#2 dev-lan**：非 localhost 的 http 不是安全上下文，`navigator.mediaDevices` 不存在（详见 §4.2）。
- **#6 file**：AI 降噪插件在 `file://` 下 `fetch` 本地 wasm 被拦截（详见 §4.7），核心音频链路本身是 PASS。

每组都有截图与原始 JSON，例如 [dev-handler 截图](./desktop/reports/shot-dev-handler.png)。

---

## 4. 关键发现（逐条带证据）

### 4.1 SDK 加载：三种方式都可行，但取舍不同

| 方式 | 实测 | 说明 |
|---|---|---|
| `npm i trtc-sdk-v5` + `import TRTC from 'trtc-sdk-v5'`，Vite 打包 | PASS | 官方推荐方式；dev 与 app:// 都正常；构建产物可直接跑 `file://` |
| UMD `trtc.js` 用 `<script>` 直载 | PASS | 官方"手动下载 SDK 包"方式；`file://` 最省事，无需打包器 |
| 真实应用页面注入 UMD | PASS | 在 `voxnote-vue` 的 dev 与 file:// 页面里都能 `TRTC.create()` 并开麦 |

`TRTC.VERSION` = `5.21.3`；`TRTC.isSupported()` 返回 `result: true`，仅 `isH265EncodeSupported` / `isH265DecodeSupported` 为 false。**纯语音场景不受影响；若后续要上视频，H.265 不可用需留意。**

> 注意：仓库《TRTC技术实施方案.md》引用的官方 Electron 文档（[647/116549](https://cloud.tencent.com/document/product/647/116549)）讲的是**原生 `trtc-electron-sdk`**（需要 `trtc_electron_sdk.node`、`native-ext-loader`、`path-browserify`、webpack externals）。POC 走的是**渲染进程 Web SDK**，两者工程配置完全不同。方案选择的 Web SDK 在 Electron 下**没有官方专门文档**，兼容性只能靠这类 POC 自证 —— 本报告就是这份证据。

### 4.2 安全上下文：需要"安全上下文"，不需要证书

| 页面地址 | `isSecureContext` | `navigator.mediaDevices` | 结果 |
|---|---|---|---|
| `http://localhost:5180/` | true | 有 | 全链路 PASS |
| `http://10.74.2.138:5180/`（内网 IP + http） | **false** | **不存在** | 采集失败 |
| `file:///…/index.html` | **true** | 有 | 全链路 PASS |
| `app://voxnote-poc/index.html` | **true** | 有 | 全链路 PASS |

内网 IP + http 那组，SDK 自己给出的错误最直接：

```text
ENV_NOT_SUPPORTED: http protocol does not support the ability to capture microphone,
camera and screen. please use https to deploy your page.
```

**结论：**
1. 开发期 `http://localhost` 完全够用，不需要给开发机配证书；
2. 生产**不要**用内网 IP + http 打开页面（比如把 dist 丢到某台机器用 IP 访问）—— 麦克风会直接不可用；
3. 真正要避免的是"非安全上下文"，而不是"必须 HTTPS"。Electron 里 `file://` 与 `app://` 都满足要求，所以**"必须上 HTTPS"这个说法对桌面端不成立**，但对任何 http 局域网访问成立。

### 4.3 麦克风权限：Electron 不弹系统框，全看主进程

实测三组对照：

| 主进程配置 | `TRTC.getPermissions({request:true})` | `getUserMedia` | SDK `startLocalAudio` |
|---|---|---|---|
| 注册 `setPermissionRequestHandler` 放行 media / audioCapture | `granted` | 成功 | 成功，有音量 |
| **完全不注册**处理器 | `granted` | 成功 | 成功，有音量 |
| 注册处理器但 `callback(false)` | `denied` | `NotAllowedError: Permission denied` | `DEVICE_ERROR: NotAllowedError, you have disabled microphone access…` |

**要点：**
- Electron 不会像 Chrome 那样弹权限气泡，**没有"用户点允许"这一步**；页面能不能拿麦克风完全由主进程决定。
- 不注册处理器时 Electron 45 **自动放行**（所以"不配置也能用"是真的），但这也意味着摄像头、屏幕、扬声器选择等一律放行，属于安全隐患。**建议显式配置，按需放行。**
- `speaker-selection` 必须一起放行，否则 `TRTC.setCurrentSpeaker()` 切扬声器会被拒绝（POC 首轮就撞到，日志里是 `check permission=speaker-selection → deny`）。
- 系统层授权是另一回事：macOS 需要 `systemPreferences.askForMediaAccess('microphone')` + `Info.plist` 的 `NSMicrophoneUsageDescription`；Windows 受"设置 → 隐私 → 麦克风"总开关约束，Electron 无对应申请 API，只能 `getMediaAccessStatus` 查询。**这两条在本 Linux 容器里无法验证**（`getMediaAccessStatus` 在本平台直接不可用）。

### 4.4 设备枚举：未授权时看不到名字

- 授权后：3 个 `audioinput`（1 个 default + 2 个 fake），`label` 可见；TRTC `getMicrophoneList({requestPermission:true})` 返回同批设备。
- 拒绝授权后：只剩 1 个 `audioinput` 且 `label` 为空 —— 和现有 `DeviceView.vue` 里 `listAudioInputs()` 的降级逻辑（`麦克风 ${index+1}`）能对上，但**真实设备名必须在授权之后取**，否则界面上只能显示占位名。

### 4.5 试音链路（方案 3.5 的 Phase 0 自检）：可用

`TRTC.create()` → `enableAudioVolumeEvaluation(200)` → `startLocalAudio({ publish:false, audioQuality:'speech' })` 在 4 种加载方式下全部成功，2.8 秒内收到 13~14 次音量回调，峰值 13~24。

回调结构实测为：

```json
{ "result": [ { "userId": "", "volume": 17, "floatVolume": 0.166 } ] }
```

不是文档示例里的顶层 `{userId, volume}` 也不是数组，**接入时按 `event.result[]` 解析**，否则会像 POC 第一版那样"事件收到了但音量为 0"。

另有一项独立验证：`getUserMedia` 拿到的音轨直接接 WebAudio Analyser，峰值 0.31（-10.2 dBFS），证明**波形真的在流动**，不是假的 PASS。

### 4.6 信令：确实连到了 TRTC 服务端

占位 `SDKAppID=1400000000` + 占位 UserSig 的入会请求返回：

```text
code=5400 SERVER_ERROR
'enterRoom' got server error: Failed to join room - Invaild parameters(SDKAppID=1400000000).
Please make sure that all required fields are filled with acceptable and accurare data. code: 70020
```

这说明：**信令链路（DNS/TLS/WebSocket）通，参数校验发生在服务端**，即"换真凭据就能进房"的前置条件成立。但**这不能当成入会成功**，成功路径仍未验证。

### 4.7 AI 降噪（AIDenoiser）：两个硬约束

1. **需要登录态凭据**：`startPlugin('AIDenoiser', { sdkAppId, userId, assetsPath })` 会先校验，缺 `sdkAppId`/`userId`/`userSig` 依次报 `INVALID_PARAMETER`，给了占位 userSig 后报 `Init RTCAIDenoiser failed. Reason: Client Verify userSigFaild.` → **无凭据无法验证**。
2. **资源必须可 fetch**：`assetsPath` 指向 `file://…/trtc-assets` 时直接 `Failed to fetch`（`file://` 页面不能 fetch 本地文件）。所以正式打包要么用 `app://`，要么把 assets 放 `extraResources` 并通过可 fetch 的 URL 暴露；**不能留在 asar 内**（asar 路径无法被 fetch 读取，该场景 POC 未验证）。

### 4.8 `file://` 的真实边界（修正方案文档的一个假设）

方案文档 3.1 写"生产不要用 `file://` 加载页面，否则 `navigator.mediaDevices` 可能不可用"。**Electron 45 实测：`file://` 是安全上下文，`mediaDevices` 存在，麦克风可用，Vite 的 ESM 产物也能正常加载**（`isSecureContext=true`）。

但 `file://` 仍有明确边界：

- 不能 `fetch`/`XHR` 本地资源（AIDenoiser 已实证）；
- Service Worker、部分 Worker/Worklet 场景受限；
- 多页面/资源路径依赖 `base: './'`，容易踩坑；
- asar 打包后路径行为需单独验证。

**建议仍是 `app://` 作为生产加载协议**（POC 已验证该协议下 ESM 产物、麦克风、SDK 全部正常），但理由从"file:// 不能用"改为"file:// 能力受限、不可控"。

### 4.9 现有应用未被影响

- `desktop/` 是独立 npm 工程，不进入 `voxnote-vue` 构建；未改 7 个页面、路由、`data/api.js`、`server/` 接口契约。
- 仓库改动只有：新增 `desktop/`、`.gitignore` 增加 desktop 生成物忽略。
- 真实应用页面在 dev 与 file:// 下都能正常渲染（`#app` 有内容、会议列表"共 7"条），接口 `http://127.0.0.1:8787` 因 `Access-Control-Allow-Origin: *` 从 `file://` 也能访问。

---

## 5. 正式接入所需的主进程配置（可直接抄）

```js
// 1) 麦克风权限：Electron 不弹窗，必须主进程决定
const ALLOW = ['media', 'audioCapture', 'speaker-selection']
session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
  callback(ALLOW.includes(permission))
})
session.defaultSession.setPermissionCheckHandler((wc, permission) => {
  return ALLOW.includes(permission)
})

// 2) 生产用 app:// 加载（file:// 也能跑，但 fetch 资源受限）
protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
}])
app.whenReady().then(() => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url)
    const file = path.join(DIST, decodeURIComponent(url.pathname))
    return net.fetch(pathToFileURL(file).toString())
  })
  // win.loadURL('app://voxnote/index.html')
})

// 3) 窗口安全基线
new BrowserWindow({
  webPreferences: {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true
  }
})
```

其它平台项（POC 未验证，接入时必须补）：

- macOS：`Info.plist` 加 `NSMicrophoneUsageDescription`，首启 `systemPreferences.askForMediaAccess('microphone')`；
- Windows：引导用户检查系统麦克风隐私开关，用 `systemPreferences.getMediaAccessStatus('microphone')` 做自检提示；
- 打包：TRTC `assets/`（降噪 wasm 等）走 `extraResources` 或 `asarUnpack`，不要留在 asar 内；
- Debug：`TRTC.setLogLevel(2)` 收噪音，排障时临时提到 0/1。

---

## 6. 与现有方案的差异，需要评审时修订

| 现有表述 | POC 实测 | 建议 |
|---|---|---|
| 引用 [Electron 集成文档](https://cloud.tencent.com/document/product/647/116549) 支持"渲染进程直接跑 Web SDK" | 该文档是**原生 SDK** 的接入说明 | 文档里改标注：原生 SDK 与 Web SDK 是两条路，本方案走 Web SDK，无官方 Electron 文档，以 POC 为准 |
| "生产不要用 `file://`，否则 `mediaDevices` 可能不可用" | `file://` 下 `mediaDevices` 可用、SDK 可跑 | 改为"`file://` 可用但 fetch 资源受限，生产统一 `app://`" |
| `startPlugin('AIDenoiser', { assetsPath })` | 还必须有 `sdkAppId` / `userId` / `userSig` | 补全参数；并写明 assets 必须可 fetch、不能进 asar |
| 音量回调"`userId === ''` 为本地" | 结构是 `{ result: [{ userId, volume, floatVolume }] }` | 接入时按 `result[]` 解析 |
| 麦克风权限"主进程申请" | Linux 无 `getMediaAccessStatus`；Electron 不弹系统框，默认放行 | 明确：权限处理器是必需项（安全），系统授权是 macOS 额外项 |

---

## 7. 未验证项（BLOCKED，禁止当成"已支持"）

| 能力 | 为什么不能验证 | 需要什么 |
|---|---|---|
| 有效凭据入会 | 无 SDKAppID / UserSig | TRTC 应用 SDKAppID + 服务端签发 UserSig |
| 远端音频订阅 / 双人互通 | 无有效房间、无第二个客户端 | 两个测试账号 + 房间号 |
| 断线重连与状态机 | 无真实房间可断 | 有效凭据 + 可控网络中断 |
| 逐人分轨录制 | 需控制台开通单流录制、COS | 录制开通 + COS 桶 + 服务端调 `CreateCloudRecording` |
| 实时字幕 / 转写 | 需控制台开通转写 + 回调 | 转写开通 + 公网 HTTPS 回调域名 |
| AI 降噪实际效果 | 插件校验凭据后才加载 | SDKAppID + UserSig + 可 fetch 的 assets |
| 真实麦克风采集质量 | 容器无 `/dev/snd` | Windows/macOS 真机 + 真实耳麦 |
| 系统权限弹窗（macOS/Windows） | Linux 无该 API | 真机验证 |
| 10 人 / 60 分钟稳定性、内存 350MB | 无凭据无法开长会 | 测试账号 + 压测脚本 |
| asar 打包后 SDK 资源加载 | 未打安装包 | electron-builder 产物验证 |

---

## 8. 正式接入前还缺什么

**凭据 / 账号（阻塞项）**

1. TRTC 应用 **SDKAppID**（客户端可见）+ **SecretId / SecretKey**（只放服务端）；
2. UserSig 签发能力：服务端接口或 `tls-sig-api-v2`，明确有效期与刷新策略；
3. 控制台开通：**云端录制（单流）**、**实时转写**，配置回调域名（公网 HTTPS，大陆需备案）；
4. COS 私有桶：录制写入权限、前缀、生命周期；
5. ASR（录音文件识别极速版）的 SecretId/Key 与并发配额；
6. 两个测试账号（双人通话）+ 一套 10 人压测账号。

**工程（不阻塞，但接入前要定）**

7. 主进程权限处理器、`app://` 协议、preload 最小 API（`getDevices` / `askMicPermission`）；
8. SDK 依赖固定版本 + `assets` 随包分发策略；
9. Windows/macOS 打包与签名（NSIS/MSI、公证）、真机权限自检；
10. 建会链路：邀请码 → 入会票据 → UserSig，客户端不接触 SecretKey。

---

## 9. 如何运行 POC

```bash
cd desktop
npm install                 # 内网环境需给 electron 下载配代理或 ELECTRON_MIRROR
npm run poc                 # 一次跑完 10 组，写入 desktop/reports/
npm run poc:dev             # 单组：dev + 权限处理器 + 假麦克风
npm run poc:file            # file:// + UMD
npm run poc:file-esm        # file:// + Vite ESM 产物
npm run poc:app             # app:// 自定义协议
npm run poc:app-dev         # 真实应用 dev server（会起 5180 + 8787）
npm run poc:app-file        # 真实应用 file://（需先构建 voxnote-vue）
npm run start               # 交互式窗口，人工点看
```

参数：`--mode=…`、`--perm=handler|none|deny`、`--realmic`（不开假设备）、`--interactive`（跑完不退出）。

目录：

```text
desktop/
├─ main.js                 # 实验台主进程：加载方式 / 权限 / app:// / 报告落盘
├─ preload.cjs             # contextBridge 暴露最小 API
├─ vite.config.js          # POC 独立构建（root=renderer，端口 5180）
├─ renderer/
│  ├─ index.html           # ESM 入口（dev / app://）
│  ├─ static.html          # file:// 用：普通脚本 + UMD
│  ├─ src/main.js          # import trtc-sdk-v5 并跑诊断
│  └─ public/              # suite.js（诊断套件）、ui.js、boot-umd.js、styles.css
├─ scripts/
│  ├─ run.mjs              # 模式编排：起服务 / 构建 / 拉 Electron / 收集报告
│  ├─ prepare-static.mjs   # 生成 file:// 静态目录 + vendor/trtc.js + trtc-assets
│  └─ make-fake-audio.mjs  # 生成 3s 440Hz wav（假麦克风输入）
├─ reports/                # 每次运行的 JSON + 截图（已 gitignore）
└─ static/ dist/           # 生成物（已 gitignore）
```

报告字段说明：`status` 有 `PASS / FAIL / BLOCKED / SKIP / INFO` 五种，**`BLOCKED` 只表示"缺凭据/缺环境"，永远不计入通过**；`console` 保留渲染进程最后 80 条日志用于复盘。

---

## 10. 声明

- 本报告所有 PASS 都对应 `desktop/reports/*.json` 里的原始返回值与截图，未做人工修饰。
- 所有涉及真实通话、录制、转写、降噪效果的结论均标记为 BLOCKED，**没有用占位凭据伪造成功**。
- 容器环境（无声卡、Linux、Xvfb）与目标平台（Windows 首发）存在差异，真机结论需按 §7 补测。
