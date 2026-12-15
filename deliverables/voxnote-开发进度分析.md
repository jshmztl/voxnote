# 声笺 VOXNOTE · 开发进度分析

> 分析对象：`voxnote` 仓库（GitHub `jshmztl/voxnote`，默认分支 `main`）
> 分析时点：2026-12-15，基于 `main` 最新提交 `1c1ea22 feat: 接入真实接口服务，移除前端 mock 数据`
> 对照文档：`语音会议室功能设计.md`、`语音会议室架构方案对比.md`、`TRTC技术实施方案.md`（三份均为“待评审/草案”状态）
> 分析方式：静态通读全部源码 + 实际执行 `npm install` / `npm run build` / 启动 `server` 并逐个打通接口

---

## 1. 结论摘要

1. **当前是一份“高保真前端 + 本地假后端”的可点击原型，还不是可交付的会议产品。** 界面完整度很高，7 个路由页面全部可跑，但真正落地的能力只有三类：会议 CRUD 的表层、设备检测（真实 WebAudio）、字幕文本编辑与 SRT/ASS 文本生成。
2. **核心链路（实时通话 → 分轨录音 → 双轨字幕 → 会后重识别）一行代码都没有。** 全仓库检索不到 `trtc`、`WebSocket`、`UserSig`、`devicechange`、`locked`、`consent`、`nickname`；`server/` 无数据库、无队列、无对象存储、无录制调度。
3. **“真实接口”只是把前端 mock 搬到了后端。** 提交信息说“移除前端 mock 数据”，实际是新增 `server/seed.js`（内容即原 mock），前端改为 HTTP 调用；`server/detail.js` 仍然按规律**合成**参会者、音轨资产、缺口与事件，只是合成位置从浏览器换到了 Node。
4. **功能度量（对照功能设计文档 A1–J2 共 66 项）**：已完成 17 项（26%）、原型级 20 项（30%）、未实现 29 项（44%）。若只看 P0，缺口集中在通话、录音、字幕、会后处理这四块，恰好是产品“逐人音轨是地基”的立身之本。
5. **构建状态健康**：`npm run build` 通过（Vite 8.4.3，45 个模块），产物 `JS 362.63 kB / gzip 114.79 kB`，`CSS 189.71 kB / gzip 29.86 kB`。接口服务零第三方依赖，可正常启动并返回数据。
6. **桌面端为零**：仓库内不存在 Electron/Tauri 工程、没有主进程、没有打包脚本、没有图标/签名/更新通道，`voxnote-vue/package.json` 只有 `dev/build/preview/server` 四个脚本。“桌面端应用”目前只是 UI 语言（`设置 → 关于` 写着“桌面端 v0.1.0”）。
7. **三份文档与代码的偏差较大**，且功能设计文档第 12 节“与当前原型的对应”明显高估了覆盖度（例如声称会议室已覆盖 C1–C3、C5–C11，实际 C10 断线重连、C11 会中切换设备、C12 网络告警均无实现；声称设备检测覆盖 B8 热插拔，实际无 `devicechange` 监听）。文档本身也标注“待评审”，因此**应以代码为准，先把文档校准再开工**。

---

## 2. 分析范围与方法

| 项 | 说明 |
|---|---|
| 纳入分析 | `voxnote-vue/`（Vue 3 工程）、`server/`（Node 接口服务）、根目录三份设计文档、构建与运行方式 |
| 不纳入源码 | `ui-prototype/`（冻结的静态 HTML/CSS 交互稿，仅作设计对照，不作为正式前端）、`server/data.json`（首次启动由 `seed.js` 生成的运行时数据，已 gitignore） |
| 校验动作 | `npm install`（38 包，2s）→ `npm run build` 通过；`node server/index.js` 启动 → 实测 `GET /v1/health`、`GET /v1/meetings`、`GET /v1/meetings/:id/timeline`、`POST /v1/meetings/:id/exports`（SRT 生成成功）、`PATCH /v1/segments/:id`、`POST .../exports`（PNG 返回 40001“尚未实现”） |
| 版本信息 | Node v22.23.4 / npm 10.9.9 / Vite 8.4.3 / Vue 3.5 / vue-router 4 |
| 未做的事 | 未修改任何业务代码；安装依赖产生的 `package-lock.json` 变更已还原，`dist/`、`node_modules/`、`server/data.json` 均属本地产物，不进入交付包 |

---

## 3. 仓库结构与技术栈现状

```
voxnote/
├── 语音会议室功能设计.md        544 行 · 待评审 · 产品规格（A1–J2 共 66 项）
├── 语音会议室架构方案对比.md    198 行 · 草案 · TRTC 托管 vs LiveKit 自托管
├── TRTC技术实施方案.md          443 行 · 待评审 · 决策基线写的是 Electron + Fastify + PG + Redis
├── server/                      354+194+153+104+29 行 · 零依赖 Node HTTP 服务
│   ├── index.js                 路由、CORS、JSON 读写、导出编排
│   ├── seed.js                  种子数据（即原前端 mock 的搬运）
│   ├── detail.js                会议详情/音轨/事件的“合成器”
│   ├── exporters.js             SRT / ASS 文本生成（唯一真正可交付的算法）
│   └── store.js                 data.json 原子写入（临时文件 + rename）
├── voxnote-vue/                 Vue 3.5 + vue-router 4 + Vite 8 + 本地 UI 库 fluidpill
│   ├── src/views/               7 个页面：列表、详情、设备、会议室、时间轴、导出、设置
│   ├── src/data/                http.js（统一 fetch/超时/错误归一化）、api.js、session.js
│   ├── src/utils/               audio.js（设备枚举）、meeting.js（状态映射/配色/时长格式化）
│   └── vendor/fluidpill/        本地 file: 依赖，已提交 dist 产物（229 KB JS + 143 KB CSS）
└── ui-prototype/                冻结的静态原型（4 个 HTML + api/mock/app.js + styles.css）
```

**分层判断**

| 层 | 现状 | 评价 |
|---|---|---|
| 展示层（Vue） | 7 页齐全，玻璃拟态视觉体系完整，含空态/错误态/加载态/动效 | 完成度高，可直接复用到正式版 |
| 接口层（前端） | `http.js` 统一基址、10s 超时、`ApiError` 归一化、健康检查 ping、文本下载 | 设计合理，`VITE_API_BASE` 可覆盖，具备生产雏形 |
| 服务层（Node） | 单文件路由 + JSON 文件存储 + 同步 I/O | 仅供本地演示；无鉴权、无并发控制、无事务 |
| 媒体层（RTC） | 不存在 | 产品核心，完全空白 |
| 桌面外壳 | 不存在 | 需从零起 |

---

## 4. 模块进度总表（对照功能设计文档 A1–J2）

| 模块 | 编号范围 | 项数 | 已完成 | 原型级 | 未实现 |
|---|---|---:|---:|---:|---:|
| A 入口与生命周期 | A1–A5 | 5 | 2 | 1 | 2 |
| B 设备 | B1–B8 | 8 | 3 | 3 | 2 |
| C 会中 | C1–C12 | 12 | 2 | 5 | 5 |
| D 录音 | D1–D7 | 7 | 0 | 3 | 4 |
| E 字幕 | E1–E4 | 4 | 1 | 0 | 3 |
| F 会后 | F1–F4 | 4 | 0 | 1 | 3 |
| G 校对 | G1–G13 | 13 | 4 | 2 | 7 |
| H 导出 | H1–H7 | 7 | 3 | 3 | 1 |
| I 设置 | I1–I4 | 4 | 1 | 1 | 2 |
| J 系统 | J1–J2 | 2 | 0 | 0 | 2 |
| **合计** | | **66** | **17** | **20** | **29** |

三档定义：

- **已完成**：端到端可用，数据真实（不依赖合成），无阻断性缺口。允许存在文档里的次要子项未做，但会在“差距”列写明。
- **原型级**：界面与交互在，但数据是合成/内存态，或缺少关键闭环（不落库、不校验、不同步），能演示不能交付。
- **未实现**：仓库内无对应代码。

---

## 5. 分模块明细

### 5.1 A 入口与会议生命周期

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| A1 | 创建会议 | 已完成 | `MeetingListView.createMeeting` → `POST /v1/meetings`；`server/index.js:112` 生成 `id`、`roomId`、6 位 `inviteCode`；标题空则回退“未命名会议” | `roomId` 为 `m_` + 时间戳后 6 位（如 `m_0912`），非文档要求的 `m_yyyyMMdd_xxxx`；无 30 字标题上限、无 4 小时时长上限；创建后状态是 `scheduled`，**没有“开始会议”接口把它推到 `live`** |
| A2 | 邀请链接入会 | 原型级 | `POST /v1/meetings/join` 仅做 `inviteCode`/`id` 字符串匹配 | 无昵称输入、无录音告知勾选与 `consent_at`、无 10 人上限、无过期校验、无重名后缀；入会后直接跳设备页，不校验会议状态 |
| A3 | 会议列表 | 已完成 | `GET /v1/meetings` + 全部/我主持/我参与三段筛选 + 标题搜索 + 状态标签 + 空态 | 状态枚举与文档状态机不一致（见 6.1） |
| A4 | 链接有效期 | 未实现 | 文案写“24 小时内有效”，代码无 `expiresAt` 字段、无过期判定 | 需要服务端时间字段 + 入会校验 + 过期提示 |
| A5 | 等待室 | 未实现 | — | P2，暂缓 |

### 5.2 B 会前设备检测

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| B1 | 麦克风枚举与选择 | 已完成 | `utils/audio.js` `enumerateDevices` + `DeviceView` 选择后 `getUserMedia({ deviceId: { exact } })` 重开；设备消失时回退第一个 | “记住上次选择”未生效：`SettingsView` 存了 `settings.mic`，但 `DeviceView` 从不读取 |
| B2 | 权限申请与失败引导 | 原型级 | 区分 `NotAllowedError/SecurityError` 与“环境不支持”，给出“请用 localhost 或 HTTPS”提示 | 未区分“设备被占用（NotReadableError）”“无设备（NotFoundError）”；无跳转系统设置的指引 |
| B3 | 电平与波形 | 已完成 | WebAudio `AnalyserNode` + `requestAnimationFrame`，30 段电平条 + 64 段波形 + 真实 dBFS + 底噪 10 分位采样 | 无“持续 5s 为 0”判定，也没有文档的 -30~-12 dBFS 区间提示 |
| B4 | 3A（AEC/AGC/ANS） | 已完成 | `getUserMedia` 约束 + `track.applyConstraints` 实时切换，三项独立开关 | 依赖 WebView 的 3A 实现，Tauri 下需实测（见规划文档） |
| B5 | 降噪三档 | 原型级 | `off/basic` 真实映射到 `noiseSuppression`；`ai` 档只弹 toast 说明“需 rtc-ai-denoiser” | 增强降噪未接插件；“关闭/基础/增强”单选与 ANS 开关存在双入口，状态可能不同步 |
| B6 | 网络检测 | 原型级 | `API.ping()` 测到本地接口的 HTTP RTT，分“良好/一般/较差” | 无丢包、无抖动、无 RTC 链路质量；RTT 只是到本机 8787 的往返，不代表公网质量 |
| B7 | 扬声器测试 | 未实现 | — | P1 |
| B8 | 热插拔监听 | 未实现 | 全仓库无 `devicechange` 监听；只在“重新检测”时重新枚举 | **与功能设计文档第 12 节自述不符**，该节声称 B8 已覆盖 |

### 5.3 C 会中

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| C1 | 席位视图 | 原型级 | `RoomView` 按 `participants` 数组渲染磁贴 | 顺序来自服务端数组（seed 顺序），未实现“自己→主持人→入会时间”；“自己”固定取 `participants[0]` |
| C2 | 发言高亮与音量条 | 原型级 | `volTick` 每 160ms 自增，用取模公式伪造 7 根音量条起伏 | 无真实音量事件、无 300ms/600ms 阈值与持续时间判定 |
| C3 | 静音/取消静音 | 原型级 | 只改本地 `participants[0].muted`，toast 提示 | 不调用服务端、无 500ms 回执校正、无音轨停止（因为没有音轨） |
| C4 | 主持人管理他人 | 未实现 | — | 静音他人、移出房间均无入口 |
| C5 | 实时字幕面板 | 原型级 | 每 5s 轮询 `GET /v1/meetings/:id/subtitles?after=cursor`，渲染说话人/时间/文本，超 40 条截断 | 数据源是 `seed.js` 里 5 条固定字幕，不会增长；无草稿→落定节奏（400ms/1.2s）、无延迟提示、无重连补拉 |
| C6 | 参会者列表 | 已完成 | 同一面板的“参会者”页签，含角色与静音图标，数据来自 `/v1/meetings/live` | 静音态不可操作（见 C3/C4） |
| C7 | 录音状态与计时 | 原型级 | 顶部“录音中”标签 + 1s 计时器 + 本地 `recording` 开关 | 无录音任务、无暂停/失败/已停止状态机 |
| C8 | 邀请 | 已完成 | 弹窗展示邀请链接 + `navigator.clipboard` 复制 + 失败回退提示 | 二维码（P1）未做；链接由前端拼 `https://voxnote.app/j/<roomId>`，未使用服务端 `invite` |
| C9 | 离开与结束 | 原型级 | 二次确认弹窗，确认后 `router.push('/')` | 不调用 `leave`/`end` 接口；主持人离开不会结束会议；参会者离开不影响任何服务端状态 |
| C10 | 断线重连 | 未实现 | — | 无连接状态机、无退避重连 |
| C11 | 会中切换设备 | 未实现 | “设备”按钮只弹 toast“会记录一次音轨事件” | 无切换流程，也不产生 `track_event` |
| C12 | 网络告警 | 未实现 | — | P1 |

### 5.4 D 录音与资产

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| D1 | 逐人分轨录制 | 未实现 | 无 RTC、无录制调度、无对象存储 | 产品地基，完全空白 |
| D2 | 录音告知与同意 | 未实现 | 仅“加入会议”弹窗一句文案 | 无 `consent_at` 记录，未勾选不禁用入会 |
| D3 | 资产登记 | 原型级 | `server/detail.js:60-92` 按成员数合成 `assets`：`offsetMs`、`durationMs`、`size`（按 32kbps 估算）、`key`（`recordings/<mid>/p1_1.m4a`） | 没有任何真实文件；数值来自公式而非录音回调 |
| D4 | 缺口判定 | 原型级 | `detail.js:65` 固定让第 6 位成员断成两段、造 3.2s 缺口，并补一条 `reconnect` 事件 | 不是判定，是写死；无 1.5s 规则，无事件匹配失败告警 |
| D5 | 暂停/继续 | 原型级 | 控制栏 `toggleRecording` 改本地布尔值并弹 toast | 不产生新资产段，不落库 |
| D6 | 录音失败告警 | 未实现 | — | 无 15s 无文件回调判定 |
| D7 | 合流回放 | 未实现 | 详情页“试听”按钮只弹 toast“需接入录音回放” | P1 |

### 5.5 E 字幕

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| E1 | 逐人实时识别 | 未实现 | 无 ASR、无转录任务、无回调 | 核心能力 |
| E2 | 草稿与落定 | 未实现 | `subtitles` 有 `draft` 字段但恒为 `false`，无刷新节奏 | 需要 ASR 侧配合 |
| E3 | 延迟提示 | 未实现 | — | 5s / 15s 两档提示 |
| E4 | 个人字幕开关 | 已完成 | `RoomView.captions` 切换，关闭后列表替换为空态提示，轮询与数据不受影响 | 与“记住偏好”未打通（见 I2） |

### 5.6 F 会后处理

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| F1 | 自动后处理 | 未实现 | `processing` 状态只存在于 seed 与详情页文案 | 无队列、无 ffmpeg、无入库 |
| F2 | 会后重识别 | 原型级 | `POST /v1/meetings/:id/asr/rerun` 返回 `job_<ts>` 与 `queued: 参会者数` | 返回即结束，无任务、无进度、无结果写回 |
| F3 | 失败重试 | 未实现 | — | 3 次退避、单轨重跑 |
| F4 | 完成通知 | 未实现 | 只有 toast 文案 | 需系统通知能力（桌面端） |

### 5.7 G 时间轴校对

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| G1 | 逐人时间轴 | 已完成 | `TimelineView` 按 `pid` 分轨、`scale = 1720 / duration` 定位、5 分钟刻度、横向滚动、重叠片段并存 | 标尺固定 300s 一档，长会议会很稀；片段宽度最小值 22px 会掩盖短句 |
| G2 | 片段选择与编辑 | 已完成 | 三层文本（识别原文只读 / 自动校正可编辑 / 人工定稿可编辑）；`PATCH /v1/segments/:id` 写回 `final` 与 `revision` | “自动校正”改了之后不保存（只提交 `finalText`） |
| G3 | 定稿锁定 | 原型级 | 保存后 toast 说“已定稿并锁定”，但服务端无 `locked` 字段 | 无锁定语义：可继续编辑，`asr/rerun` 理论上会覆盖 |
| G4 | 时间微调 | 原型级 | `applyTime` 校验 `mm:ss` 与先后顺序，改的是内存里的 `selected.start/end` | 不落库；导出仍按旧时间；刷新即丢失 |
| G5 | 低置信度筛选 | 已完成 | `lowOnly` + `conf < 0.85` | 阈值在多处硬编码（0.82/0.85），需收敛成常量 |
| G6 | 说话人筛选 | 已完成 | 顶部色块 chips，`speaker === 'all'` 或 `pid` | — |
| G7 | 全文搜索 | 已完成 | 同时匹配 `post + realtime + final`，命中片段保留轨道 | 无高亮、无结果计数 |
| G8 | 批量定稿 | 未实现 | — | P1 |
| G9 | 撤销/重做 | 未实现 | — | P1，本地 20 步 |
| G10 | 快捷键 | 未实现 | 无键盘监听 | J/K、Enter、Ctrl+Z |
| G11 | 说话人纠错 | 未实现 | — | 片段改派 + 修订历史 |
| G12 | 专有词表 | 未实现 | 界面写“专有词表 v3 · 未被人工覆盖”，实际无词表模块 | 纯装饰文案 |
| G13 | 修订历史 | 未实现 | `revision` 仅自增，无历史表、无回滚 | 审计与回滚都缺 |
| — | 时间轴试听 | 原型级 | `schedulePlay` 每 500ms 推进 0.5s 播放头 | 没有任何音频播放，只是进度动画 |

### 5.8 H 导出

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| H1 | SRT | 已完成 | `server/exporters.js:buildSrt`，`HH:MM:SS,mmm`、UTF-8、允许重叠、可选说话人前缀 | 无 BOM 选项（部分老播放器需要）；行宽不折行 |
| H2 | ASS | 已完成 | `buildAss` 输出 `[Script Info]/[V4+ Styles]/[Events]`，PlayRes 1920×1080，`Dialogue` 带姓名 | 样式写死，未接 `export_profile` |
| H3 | PNG | 未实现 | `POST .../exports {type:'png'}` 直接返回 `40001 PNG 导出尚未实现`；前端只有 CSS 预览 | 需 canvas 渲染（客户端或服务端二选一） |
| H4 | 导出范围 | 原型级 | `range=all` 按时间排序；`range=one` 取**第一段**；`range=per` 按参会者排序后**仍合成一个文件** | 与文档不符：`one` 应取“当前选中段”，`per` 应“每人一个文件 + zip 打包” |
| H5 | 内容策略 | 已完成 | `final`（定稿优先回落校正）/`finalonly`（空则跳过）/`raw`（附实时原文） | `raw` 的拼接形式是 `正文 （实时：…）`，语义偏怪，建议改为独立附注块 |
| H6 | 样式与预览 | 原型级 | 字号 24–72、三色、上中下位置、说话人开关、阴影开关，全部只作用于 PNG 的 DOM 预览 | 样式不参与 SRT/ASS 生成，不持久化 |
| H7 | 历史与下载 | 原型级 | 导出记录写 `data.json` 的 `exports`，`exportFiles` 存正文，`GET /v1/exports/:id/download` 可下载；前端只显示最近 3 条 | 无 `expires_at`、无 7 天过期与清理；`exportFiles` 全量塞进 JSON，长期会膨胀 |

### 5.9 I 设置

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| I1 | 主题 | 已完成 | `fluidpill` 的 `theme` 响应式，写 `fluidpill-theme`，`index.html` 首屏内联脚本防闪烁 | 深色材质在 `app.css` 里维护了两份变量，后续易漂移 |
| I2 | 默认字幕开关 | 原型级 | `localStorage` 存 `defaultRecording/defaultCaptions/...` | 无任何页面读取这些默认值（新建会议表单也不读） |
| I3 | 提示音 | 未实现 | 只有开关 | 无音频资源与播放逻辑 |
| I4 | 诊断日志导出 | 未实现 | `exportDiagnostics` 只弹 toast“已导出到下载目录” | 无日志采集与文件写出 |
| — | 保留策略、清理缓存、检查更新 | 原型级 | 三个控件都只弹 toast（“已清理 128 MB”“当前已是最新版本 0.1.0”） | 无对应实现 |

### 5.10 J 系统能力

| 编号 | 功能 | 状态 | 现状证据 | 差距 |
|---|---|---|---|---|
| J1 | 数据保留策略 | 未实现 | 文档/界面均写“录音与原文 90 天、导出 7 天” | 无过期字段、无清理任务、无到期前 3 天提醒 |
| J2 | 自动更新 | 未实现 | 设置页有开关与“检查更新”按钮 | 无更新源、无签名校验 |

### 5.11 文档未覆盖但产品必需的能力（全部缺失）

| 能力 | 状态 | 说明 |
|---|---|---|
| 桌面外壳（窗口/托盘/权限/更新/单实例） | 未实现 | 无 Electron/Tauri 工程 |
| 认证与权限（主持人/参会者/未入会） | 未实现 | 权限矩阵 11 条规则一条未落地；`role` 是种子数据里的字符串 |
| 服务端推送（WebSocket） | 未实现 | 目前靠 5s 轮询；文档明确要求 WS，避免重连丢字幕 |
| 数据层（PG/SQLite + 队列 + 对象存储） | 未实现 | 单文件 JSON，同步读写 |
| 工程化（lint / 单测 / CI / .env.example） | 未实现 | 只有 `npm run build` 能作为编译校验 |
| 错误上报与诊断包 | 未实现 | — |

---

## 6. 与三份文档的偏差

### 6.1 功能设计文档（`语音会议室功能设计.md`）

1. **状态机不一致**：文档 6.1 定义 `created → live → ended → processing → ready / partial_ready / expired`；代码实际用 `scheduled / live / processing / ready / expired`，没有 `created`、`ended`、`partial_ready`，也没有任何接口驱动状态迁移（`live` 只能来自种子数据）。
2. **第 12 节“与当前原型的对应”高估覆盖度**：
   - 声称“设备检测覆盖 B1–B6、B8”，实际 B8 热插拔未做；
   - 声称“会议室覆盖 C1–C3、C5–C11”，实际 C10 断线重连、C11 会中切换设备、C12 网络告警均未实现，C4 主持人管理也未做；
   - 声称“时间轴覆盖 G1–G7”，实际 G3 锁定、G4 时间微调都只是内存态；
   - 声称“导出覆盖 H1 预览、H4–H7”，实际 H4 的逐人轨与当前段语义不符，H7 无 7 天过期；
   - “设置仅主题”这一条倒是准确的。
3. **第 7 节数据表约束一条未落地**：`recording_enabled` 创建后不可改、`t0_ms` 确定后不变、`locked` 禁止覆盖、409 冲突、`participant.consent_at` 必填，全部缺失。
4. **性能指标（第 9 节）从未测量**：内存 ≤ 350MB、会议页 CPU ≤ 25%、时间轴首屏 ≤ 500ms 等，仓库内无任何埋点或报告。
5. **交付形态描述偏乐观**：“点击、状态切换、异步 loading 已按本文规则实现，可直接作为对接蓝本”——作为蓝本成立，但大量规则（延迟提示、缺口归因、409）在代码里没有对应实现。

### 6.2 架构方案对比文档

- 文中“统一数据模型”的 6 张表（`meeting/participant/track_event/recording_asset/transcript_segment/export_profile`）在代码里不存在，只有 `seed.js` 里的扁平 JSON（`meetings/participants/segments/subtitles/exports/currentMeeting`）。
- 文档推荐的 Provider 适配层（RTC/Recorder/ASR/Storage）没有任何接口定义落地。
- 结论本身（先 TRTC 验证、再决定自托管）合理，可作为技术决策依据继续沿用。

### 6.3 TRTC 技术实施方案

- **决策基线与现状差两个代际**：文档写 “Electron 客户端 · Node.js + TypeScript 后端 · Fastify · Prisma + PostgreSQL 16 · Redis 7 + BullMQ · COS · Zod”，代码是 “纯 JS + Node 内置 http + JSON 文件”。若按文档推进，服务端等于重写。
- **Phase 0 技术验证清单 11 项，完成度 0**：`TRTC.isSupported()`、`app://` 下 `getUserMedia`、10 人并发、自动录制分轨、文件名 UserId 解码、转录回调时间戳、极速版字准率、offset 误差、真实账单——全部未开始。
- **接口契约只落地了 6/17**：已实现 `POST /v1/meetings`、`POST /v1/meetings/join`、`GET /timeline`、`PATCH /v1/transcripts|segments/:id`、`POST /exports`、`GET /exports/:id`,以及文档外的 `health/detail/live/subtitles/asr.rerun`；未实现 `leave`、`recording/start|stop`、`transcription/start`、两个 `callbacks/trtc/*`、`/v1/exports/:exportId`（状态+签名 URL）。
- **鉴权完全缺失**：无 `UserSig` 签发、无一次性入会票据、无回调验签、无幂等键。
- 文档对 Electron 的加载协议提醒（生产别用 `file://`，因为 `navigator.mediaDevices` 可能不可用）非常关键，**这一点同样适用于 Tauri**，落地时必须用自定义协议或本地 HTTP。

---

## 7. 已发现的缺陷与风险（只记录，本次不修改）

按影响面排序：

| # | 位置 | 问题 | 影响 |
|---|---|---|---|
| 1 | `server/index.js:307-319` | `PATCH /v1/segments/:id` 不校验 `revision`，重复提交同一 revision 直接覆盖（实测：`revision:1` 连提两次，第二次仍返回 1 并覆盖内容） | 多人校对会静默丢改动，直接违反文档 5.6 的 409 约定 |
| 2 | `server/index.js:73-75` | `segmentsOf` 只对 `data.currentMeeting.id` 返回片段，新建会议的 `durationSec` 也回落到 `currentMeeting` | 新建会议的时间轴恒为空，且时长取错对象 |
| 3 | `server/index.js:161-171` | `join` 只匹配 code，不校验状态/人数/过期，也不写入参会者 | 邀请链接可无限复用，会议人数无约束 |
| 4 | `server/detail.js` 全文 | 详情页的参会者、音轨、缺口、事件全部按公式合成（含写死的第 6 人断线） | 界面看起来“有数据”，实际无法用于验收，容易误判进度 |
| 5 | `server/exporters.js:37-39` | `range='one'` 取的是 `list.slice(0,1)`，不是“当前选中段” | 导出“仅当前段”结果错误 |
| 6 | `server/exporters.js:36-50` | `range='per'` 只改变排序，输出仍是单个文件 | 逐人导出（文档要求每人一个文件 + zip）未实现 |
| 7 | `src/views/RoomView.vue:127-136` | 静音只改本地数组第一个元素，且把 `participants[0]` 当“自己” | 多端不同步；非主持人视角会认错自己 |
| 8 | `src/views/RoomView.vue:61-68` | 音量条用 `(volTick*7 + index*13) % 10` 伪造 | 演示可信度低，且掩盖了真实音量链路缺失 |
| 9 | `src/views/DeviceView.vue:207-217` | `denoise='ai'` 只提示不生效；同时存在 ANS 开关与三档单选两个入口 | 状态易矛盾 |
| 10 | `src/views/TimelineView.vue:114-126` | 时间微调不落库 | 用户以为改成功，导出与刷新后丢失 |
| 11 | `src/views/ExportView.vue:90-122` | 预览的前后端两套格式化函数（`srtTime/assTime`）与 `server/exporters.js` 重复实现且不完全等价（预览取整到秒、服务端 `,000`） | 预览与真实文件可能不一致，违背“所见即所得” |
| 12 | `src/styles/app.css` | 全站 `backdrop-filter: blur(26px/40px)` + 多色径向渐变光斑 + 大量 `reveal` 动画 | 低端机 GPU 与内存压力大，与“低资源占用”目标冲突（详见规划文档第 6 节） |
| 13 | `src/data/session.js:30-54` | 没有路由参数时按“最后打开/第一场有数据”兜底 | 多会议场景下时间轴/导出可能操作到非预期会议 |
| 14 | `server/store.js:13-26` | 每个请求 `read()` 全量解析 JSON、写操作同步落盘 | 数据量增长后阻塞事件循环；`exportFiles` 会把 JSON 撑大 |
| 15 | `src/views/SettingsView.vue` | 几乎所有设置项不生效（默认录音/字幕、麦克风、保留策略、自动更新、诊断导出、清理缓存） | 设置页是“看起来能用”的假面板，验收时需逐项确认 |

---

## 8. 可复用资产与技术债

**可复用（正式版可直接继承）**

1. 视觉体系与 7 个页面骨架（`AppShell` + `PageHeader` + 玻璃卡片 + 状态/空态规范），设计一致性远超一般原型。
2. `src/data/http.js`：基址覆盖、超时、错误归一化、健康检查、文本下载，稍加扩展即可用于正式 API。
3. `src/utils/audio.js` + `DeviceView` 的 WebAudio 电平/波形/底噪采样，是真实的本地能力。
4. `server/exporters.js`：SRT/ASS 生成规则正确（时间格式、重叠、内容策略），可直接迁到正式后端。
5. `server/store.js` 的“临时文件 + rename”原子写，思路可保留（换成 SQLite 后依然适用）。
6. `ui-prototype/` 作为设计基线保留，但**不再开发**。

**技术债（按偿还优先级）**

1. 合成的“真实数据”（`detail.js`、`seed.js`）必须替换为真实表与真实回调，否则所有验收都不可信。
2. 前后端双份时间轴/字幕类型定义，无共享 schema；一旦接入 TS + Zod，需要一次性收敛。
3. 状态枚举、阈值（0.82/0.85）、颜色映射散落在多文件，缺常量层。
4. 无测试、无 lint、无 CI；任何重构都缺少安全网。
5. `fluidpill` 以 `file:` 方式内联 229KB JS + 143KB CSS，且已随仓库提交产物；升级与体积优化都要人工处理。
6. CSS 体积 189.71 kB（gzip 29.86 kB）偏大，其中大部分是未被使用的组件样式。

---

## 9. 一句话结论

**这个仓库的价值在“产品与交互已经想清楚、页面已经做出来”，而不在“功能已经实现”。** 下一步必须先做两件事：把三份文档按代码现状校准（尤其是第 12 节的覆盖度表和 Electron 基线），然后补上 RTC/录音/字幕这条真正的主干链路；在此之前，任何“完成度”百分比都只代表界面完成度。
