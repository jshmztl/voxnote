# 声笺 VoxNote

桌面端语音会议工具：开会时按人分轨录音、本机实时字幕，会后自动对齐成一条时间轴，校对完可直接导出 SRT / ASS / PNG / TXT / Markdown、双语字幕与原始分轨音频，还可用本机 Ollama 生成会议纪要、章节摘要与翻译。识别全程在主持人电脑上完成，不经过云端，也没有按分钟计费的增值服务。

## 它解决什么

普通会议录音是一段混在一起的音频，回听只能从头拖。声笺把「录音 → 字幕 → 校对 → 导出」做成一条可追溯的链：

- 主持人按参会者各开一路音轨，每 8 秒一片边录边传，断网只丢当前片
- 字幕在本机识别，先上屏草稿、稳定后落定，房间内实时同步
- 会后把所有分轨按录制偏移对齐，像听一场正常会议一样定位到某句话
- 对着音频逐段改稿，定稿锁定，最后导出字幕文件或字幕图片

## 核心能力

| 能力 | 说明 |
|---|---|
| 逐人分轨录音 | 一路音轨一个文件，分片直传、幂等追加、失败退避重传 |
| 本机实时字幕 | 主持人端 Qwen3-ASR-0.6B 本地模型按人分轨识别：滚动草稿 + 句末定稿，SSE 实时推送给房内所有人（含发言人自己），带发言人姓名头像；模型包由用户按界面提供的地址自行下载后导入（支持 `.gguf` 或整包 `.zip`，校验大小与 SHA-256，约 0.9GB），可删除 |
| 合流回放 | 多轨按偏移对齐，支持逐人静音、音量、拖动定位 |
| 时间轴校对 | 定稿锁定、时间微调、批量定稿、撤销重做、快捷键、说话人纠错、词表、修订历史 |
| 多格式导出 | SRT / ASS / PNG / TXT / Markdown，支持「原文 / 中→英 / 英→中」双语（译文缓存）、逐人拆分、仅导出当前段、7 天导出历史；音频导出支持 MP4（AAC）/ MKV（无损封装）/ WebM（原始分轨）与导出目录 |
| 原始分轨下载 | 主持人可下载全部音轨，参会者仅可下载本人音轨，下载写入导出历史 |
| AI 纪要与章节 | 会后自动排队调用本机 Ollama 生成摘要 / 决议 / 待办 / 关键词，主持人可重新生成、待办可勾选、可导出 Markdown；章节按话题或停顿切分，点击定位回放或时间轴；模型不可用时纪要提示失败、章节走规则兜底 |
| 跨会议搜索 | 会议列表直接搜索标题、会议号与可见会议的字幕正文（SQLite FTS5，1–2 字短词退化为逐条匹配），点击结果定位到时间轴对应片段 |
| 会中协作 | 议程与倒计时（超时提醒、结束后保留实际用时）、锁定会议、全员静音（状态落库、重连沿用、可自行解除）、开始 / 暂停 / 继续 / 停止录音提示音、录制中手动暂停 / 继续 |
| 会中可靠性 | 网络质量分级告警、断线自愈重连、设备热插拔、OBS 录制联动、空场跳过静音片；自绘玻璃标题栏，关闭时可选择最小化到托盘（可记住选择，会中退出有明确警示），会中最小化/隐藏自动呼出可置顶悬浮窗（固定 240×74，只显示优先级最高的当前发言人 + 实时音量条，纯图标操作）、托盘常驻、全局快捷键（Ctrl/Cmd+Shift+M / C / R） |
| 帮助中心与更新说明 | 应用内提供使用流程、特性导览、快捷键与常见问题，会中打开不打断会议；帮助抽屉使用不透明实底保证长文可读。更新后首次打开自动弹出当前版本更新说明，设置 → 关于与帮助底部可查看最近 5 个版本的新增 / 改进 / 修复记录 |

## 架构

```
┌──────────────────────────────┐        ┌──────────────────────────────┐
│  Electron 桌面端（Vue 3）     │        │  Node 接口服务（零依赖）      │
│  · 会议房间 / 设备 / 字幕      │  HTTP  │  · 账号与会议                 │
│  · 按人分轨录音 + 分片上传     │ ─────► │  · recording_assets / 片段    │
│  · 会后本机识别 worker         │  SSE   │  · SSE 事件流                 │
│  · 时间轴校对 / 导出 / 回放    │ ◄───── │  · SQLite（node:sqlite）      │
└──────────────────────────────┘        └──────────────────────────────┘
        │ 音频（TRTC 免费额度）                  │ 静态托管
        ▼                                        ▼
   腾讯云 TRTC 实时音视频                  产品页 + 安装包 + update.json
```

- 前端：Vue 3 + Vite，hash 路由；桌面壳 Electron（主进程负责更新、本机识别、窗口）
- 服务端：Node 内置模块 + `node:sqlite`，单进程，无第三方运行时依赖
- 实时音视频：TRTC（仅用免费额度，不启用云端录制 / 云端 ASR / TRTC 付费 AI 降噪；增强降噪走本地 WASM 模型）
- 本地 AI：会议纪要、章节与双语翻译走本机 Ollama（`OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_TIMEOUT_MS` 可配，默认 `qwen2.5:7b`）；模型未启动时纪要提示失败可重试、章节走规则兜底、翻译退回原文导出，不影响录制、字幕与原文导出
- 实时字幕识别：Qwen3-ASR-0.6B（GGUF Q8_0，Apache-2.0）+ transcribe.cpp v0.6.0 运行时（MIT，CPU / Vulkan GPU 自适应）；
  sidecar `asr-host.exe` 与运行时 DLL/预热片段随安装包分发（`desktop/resources/asr-runtime/` → 安装包 `resources/asr-runtime/`，约 55MB）；
  模型文件（`Qwen3-ASR-0.6B-Q8_0.gguf`，850,423,456 字节，sha256 `f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8`）**不再由应用下载**：
  界面提供官方 / 国内地址（Cloudflare 代理整包 zip `dl.jshmztl.de5.net`、hf-mirror 单文件 GGUF、HuggingFace 官方源），
  用户浏览器下载后在应用内点「选择模型文件」导入（支持 `.gguf` 或整包 `.zip`），校验大小与 SHA-256 后放到
  `%APPDATA%/VoxNote/models/asr/qwen3-asr-0.6b/`；历史整包 `voxnote-asr-qwen3-0.6b-q8-v1.zip` 仍托管在 GitHub Release `asr-model-qwen3-0.6b-v1`
- 会后识别：暂沿用 System.Speech（Windows，二期换本地大模型）

### 会中实时字幕链路（v0.1.8 起，v0.1.11 起改为「手动下载 + 导入模型」）

1. 主持人在会中打开「字幕」：若本机还没有模型，弹窗展示三个下载地址（国内加速 Cloudflare 代理整包 zip / 国内镜像 hf-mirror / 官方 HuggingFace），用户自行用浏览器下载后点「选择模型文件并开启」导入（进度：从 zip 提取 / 复制 / SHA-256 校验），完成后自动开启；设置页「语音识别模型」同样可复制地址、导入或删除模型（删除后实时字幕不可用，再次开启需重新导入）。
2. 主持人端对每个参会者分一路 PCM（TRTC 远端音轨 + 本机麦克风，16 kHz 单声道，320ms 一包）送主进程。
3. 主进程 `caption-engine.js` 每路独立能量 VAD 切句：说话过程中滚动解码草稿（GPU 约 0.6s 一次 / CPU 约 1.05s 一次），句末静音约 0.5s 或单句满 12s 定稿；`asr-host.exe` 常驻加载模型，GPU（Vulkan）启动时按多档长度预热。
4. 主持人端串行调用 `POST /v1/meetings/:id/caption-stream`：草稿 → 服务端只广播 `caption_draft`（不落库）；定稿 → 落库并广播 `caption`（带 `draftId`）；空结果 → `caption_discard` 撤稿。
5. 所有参会者（含发言人自己）通过 SSE 收到草稿并按 `draftId` 原地更新字幕行（带发言人姓名/头像/时间），定稿到达后原地替换为正式字幕；主持人端先把识别文本做简繁转换（OpenCC），词表（`voxnote-glossary` 的「正确词」）作为热词传给模型。

## 目录

```
server/        接口服务：路由、SQLite、导出器、限流、静态托管；管理后台 admin.js（独立进程）
voxnote-vue/   前端应用：房间、设备、字幕、校对、导出、回放、帮助中心
desktop/       Electron 壳：主进程 IPC、本机识别 engine / worker、自动更新、打包配置
landing/       产品介绍页（部署到 server 的 public 目录）
cloudflare/    Cloudflare Worker 下载代理
scripts/       发布与模型打包脚本
```

## 本地运行

依赖 Node.js 22+（需要内置 `node:sqlite`）。

```bash
# 1) 接口服务（默认 http://127.0.0.1:8787）
cd server
npm install           # 无第三方依赖，仅初始化
node index.js

# 2) 前端开发
cd voxnote-vue
npm install
npm run dev

# 3) 桌面端
cd desktop
npm install
npm run dev
```

服务端环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8787` | 监听端口 |
| `VOXNOTE_DB` | `./voxnote.db` | SQLite 文件路径 |
| `VOXNOTE_UPLOAD_DIR` | `./uploads` | 录音分片落盘目录 |
| `VOXNOTE_PUBLIC_DIR` | `./public` | 静态目录（产品页、安装包、update.json） |
| `TRTC_SDK_APP_ID` | — | TRTC 应用 ID |
| `TRTC_SECRET_KEY` | — | TRTC 密钥，仅用于服务端签 UserSig |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | 本机 Ollama 地址（纪要 / 章节 / 双语翻译） |
| `OLLAMA_MODEL` | `qwen2.5:7b` | 纪要 / 翻译使用的本机模型 |
| `OLLAMA_TIMEOUT_MS` | `120000` | 单次本地模型调用超时 |

TRTC 凭据不要写进仓库：本地放在 `trtc.md`（已在 `.gitignore`），线上用环境变量或 systemd 环境文件注入。

首次使用直接在应用里注册账号，没有预置帐号。

### 管理后台（可选）

`server/admin.js` 是独立部署的管理进程，**只监听回环地址 `127.0.0.1:8788`，不暴露公网**，用于管理注册用户与会议状态（重置用户密码、结束 / 清理 / 删除会议、查看审计日志），不提供录音与字幕内容查看。与接口服务共用同一个 SQLite 数据库；生产环境通过 SSH 本地端口转发访问（链路全程由 SSH 加密，不要在防火墙直接放行 8788）：

```bash
cd server
ADMIN_INIT_USER=admin ADMIN_INIT_PASSWORD='<12-128 位，含字母和数字>' node admin.js --init
node admin.js
```

安全设计：
- 管理员密码 scrypt 加盐哈希；会话令牌只存 SHA-256 摘要；Cookie 为 `HttpOnly + SameSite=Strict`；写操作要求 `X-CSRF-Token`，并校验 `Host / Origin`；严格 CSP 且页面不加载任何外部资源
- 单账号登录失败 5 次锁 15 分钟；同一来源 IP 全局失败 20 次锁 15 分钟，防止换用户名绕过
- 管理员重置用户密码时会递增该用户的令牌版本号，让该用户已登录的设备全部失效、必须用新密码重新登录；管理员改密会让其它设备的管理会话失效
- 修改管理员密码要求 12-128 位且同时包含字母和数字
- ECS 上的 `voxnote-admin.service` 额外使用 systemd 沙箱（`ProtectSystem=strict`、`ProtectHome=true`、只允许写 `/opt/voxnote-server`、`RestrictAddressFamilies` 等）
- 如以后放到 HTTPS 反向代理后：通过环境变量配置 `ADMIN_PUBLIC_ORIGIN`（或 `ADMIN_ALLOWED_HOSTS` / `ADMIN_ALLOWED_ORIGINS`）、`ADMIN_COOKIE_SECURE=1`（自动给 Cookie 加 `Secure` 与 HSTS）、`ADMIN_TRUST_PROXY=1`；没有 HTTPS 与域名时保持默认的回环 + SSH 隧道方式

## 一次完整流程

1. 主持人创建会议，拿到 9 位会议号；其他人输入会议号加入
2. 主持人开启录音：本机麦克风 + 每个远端音轨各一路 `MediaRecorder`，每 8 秒切一片上传
3. 每人只识别自己的语音，结果实时写入服务端并通过 SSE 推给房内所有人
4. 结束会议后自动排队，主持人设备上的 worker 领取任务、下载音轨、本机识别并回写；识别完成后服务端自动排队生成 AI 纪要与章节（本机 Ollama 未启动时章节走规则兜底、纪要提示失败可重试）
5. 在时间轴校对：改文本、调时间、定稿锁定、纠正说话人；用会议列表搜索框跨会议定位历史字幕
6. 导出 SRT / ASS / PNG / TXT / Markdown（可双语），下载原始分轨音频，或直接进合流回放对照着听

## 数据与隐私

- 录音与字幕只存你自己的服务器，识别结果来自本机模型，语音不上传云端
- 录音按「账号保留天数」定时清理，到期后只保留会议标题、时间与成员
- 删除会议会同时删除录音文件与导出内容
- 接口按 IP 分类限流，登录有账号级与 IP 级双桶保护，响应带基础安全头

## 部署

```bash
# 前端与桌面端
cd voxnote-vue && VOXNOTE_SPA_BASE=/ npm run build
cd desktop && npm run build && npx electron-builder --win

# 服务端：把 server/、构建后的前端静态资源、landing/、安装包放到同一台机器
# public/ 下需要：index.html（产品页）、assets/、update/（安装包）、update.json
# 服务端冒烟：使用临时数据库与临时静态目录，不触碰生产数据
cd server && npm test
```

`update.json` 描述最新版本、安装包地址与安装包 `sha256`，桌面端「设置 → 版本与更新」据此检查更新，并在下载后校验安装包哈希。网页版已下线，根路径现在展示产品介绍页；旧的 `/#/j/<code>` 邀请链接会 302 到 `/?join=<code>`，页面显示会议号并引导使用桌面端。

## 发布与自动更新（GitHub Actions + 腾讯 CNB）

发布流程在 `.github/workflows/release.yml`，产物与自动更新元数据同时发布到 GitHub Releases（仓库为 public，下载无需令牌）与腾讯 CNB 国内镜像（客户端首选下载 / 更新源）：`publish-cnb.yml` 与 `scripts/publish-cnb.mjs` 负责上传安装包与 `latest` 元数据，`sync-cnb.yml` 在 main 推送后自动把 main 与全部 tags 同步到 CNB。Cloudflare Worker 代理 `https://dl.jshmztl.de5.net`（源码见 `cloudflare/voxnote-cdn/`，`npx wrangler deploy` 部署，只代理本仓库 Release 下载路径并提供 `/update.json`）继续作为备用下载源。

> **推送 main 与发版的区别**：推送 main 只会自动触发 `sync-cnb.yml` 镜像源码与 tags（需仓库 Secret `CNB_TOKEN`，未配置时工作流会告警并跳过）；安装包与 `update.json` 只有在发布 Release（手动触发 `release.yml` 或推送 `v*` tag）时才会构建并自动上传到 CNB。只推代码不会更新国内用户下载的安装包，需要新版本时请触发 Release 工作流。发版前请在 `voxnote-vue/src/data/changelog.js` 最前面追加本版本的更新说明（保留最近 5 个版本），可在 `workflow_dispatch` 的 `notes` 填入摘要；更新后首次启动会自动弹出该版本说明。

**发起一次发布**

- 手动触发：仓库 Actions → Release → Run workflow。`version` 留空会自动把 `desktop/package.json` 的补丁号 +1（如 `0.1.1 → 0.1.2`），也可填指定版本（`x.y.z`）；`notes` 会写入 `update.json` 与 Release 正文。
- 或手动推 tag：先把 `desktop/package.json` 版本改好并提交，再 `git tag v0.1.2 && git push origin v0.1.2`。

**工作流做了什么**

1. `tag` 任务（仅手动触发）：跑 `server` 冒烟测试（`npm test`）→ 计算新版本 → 更新 `desktop/package.json` 与 lock → 提交 `chore(release): vX.Y.Z` → 打附注 tag `vX.Y.Z` 并推送。
2. `release` 任务（`windows-latest`）：检出 tag → 校验 `package.json` 版本与 tag 一致 → `npm ci`（`voxnote-vue`、`desktop`）→ `electron-vite build` + `electron-builder --win --publish never` → 计算安装包 SHA-256 → 生成 `update.json`（安装包地址首选 CNB 国内 CDN）→ `softprops/action-gh-release` 创建 GitHub Release，附件为 `VoxNote-<version>-x64-setup.exe` 与 `update.json`。
3. CNB 国内镜像：`release.yml` 在 GitHub Release 完成后上传安装包与 `update.json` 到 `cnb.cool/<CNB_REPO>`（`publish-cnb.yml` 可手动补发历史版本，`sync-cnb.yml` 在 main 推送后强推同步 main 与全部 tags，并维护浮动 tag `latest`）；CNB 步骤失败不影响 GitHub Release。需要仓库 Secret `CNB_TOKEN`（可选 Variable `CNB_REPO`，默认 `jshmztl/voxnote`）。
4. Cloudflare 下载代理（独立部署）：`cloudflare/voxnote-cdn/` 下是 Worker 源码与 `wrangler.toml`，`npx wrangler deploy` 后绑定自定义域 `dl.jshmztl.de5.net`。Worker 只代理 `/jshmztl/voxnote/releases/...` 下载路径（透传 Range/HEAD，流式返回）并提供 `/update.json`（读取 GitHub 最新 Release 并把安装包地址改写为代理地址）；每次发版无需改它，自动跟随最新 Release。

**前置设置**：仓库 Settings → Actions → General → Workflow permissions 需要选择 **Read and write permissions**（`GITHUB_TOKEN` 要能提交版本号、推 tag、创建 Release）；并配置 `CNB_TOKEN` Secret 用于发布 / 同步 CNB。

**桌面端如何更新（多源测速择优）**（`desktop/src/main/update.js` + `ipc.js`）

- `update:check` 并发读取四个来源的 `update.json`：腾讯 CNB Release（`https://cnb.cool/jshmztl/voxnote/-/releases/download/latest/update.json`）、GitHub 最新 Release（`https://github.com/jshmztl/voxnote/releases/latest/download/update.json`）、Cloudflare 下载代理（`https://dl.jshmztl.de5.net/update.json`）与自建接口服务 `/update.json`；取版本号更高者，版本相同优先 CNB，其次 GitHub。单个来源超时 8 秒。
- 每次检查返回安装包候选下载列表 `mirrors`：主地址、CNB 规范地址（`https://cnb.cool/jshmztl/voxnote/-/releases/download/v<版本>/<文件名>`）、GitHub 规范地址与 Cloudflare 代理地址（`${UPDATE_CDN_BASE}/jshmztl/voxnote/releases/download/v<版本>/<文件名>`）。更新请求统一走 Electron `net.fetch`，会自动遵循系统代理。
- `update:install` 先对每个候选发 256 KB 的 Range 探测、按吞吐排序，CNB 探测成功时优先；下载中若 15 秒后平均速度仍低于 60 KB/s 会自动中止并切到下一个候选源；每个源下载完成后都校验 `sha256`，全部候选都失败才报错。`update.json` 缺失或格式不符的哈希会被拒绝安装。**不再使用 ECS 作为安装包镜像**（仅保留少量历史安装包与 `/update.json` 回退）。
- 仓库地址可用环境变量 `VOXNOTE_UPDATE_REPO=owner/repo` 覆盖，默认 `jshmztl/voxnote`；CNB 仓库用 `VOXNOTE_UPDATE_CNB` 覆盖；代理地址用 `VOXNOTE_UPDATE_CDN` 覆盖，默认 `https://dl.jshmztl.de5.net`。
- 落地页 `landing/index.html` 的下载按钮依次读取同域 `/update.json`（每次发版同步，安装包地址指向 CNB 国内 CDN）、GitHub 最新 Release 的 `update.json` 与 Cloudflare 代理的 `/update.json`，下载地址自动落到可用的源。
- 历史实测（国内家用宽带直连）：GitHub 约 23 KB/s；Cloudflare 代理约 260 KB/s；走系统代理的 GitHub 约 0.5–2.4 MB/s；v0.1.12 起默认优先走腾讯 CNB 国内 CDN。

## 已知限制

- Windows 安装包未做代码签名，安装时会提示「未知发布者」
- 单实例部署：限流计数存在进程内存，重启清零
- 默认明文 HTTP，公网使用时建议在前置反向代理上启用 HTTPS
- 多端同时编辑同一段字幕的实时提示尚未实现，冲突以版本号 409 拦截
- 会议纪要、章节与双语翻译依赖本机运行的 Ollama（默认 `qwen2.5:7b`），未安装或未启动时相关功能降级
- 会后识别仍使用 Windows `System.Speech`，与实时字幕的 Qwen3-ASR 模型是两套链路

## 许可

本项目采用 [No Claude License](./LICENSE)。除 Claude / Anthropic 相关产品与服务外，可自由使用、修改与分发本项目；禁止 Claude 或任何 Anthropic 产品、服务、模型、Agent 使用本项目，也禁止将本项目用于 Claude 或 Anthropic 的训练、微调、评测或生成内容。
