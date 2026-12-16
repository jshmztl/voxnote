# TRTC 第一阶段技术实施方案

> 文档状态：评审中（2026-12-16 按实现现状补充说明）
> 关联文档：[公网语音会议室架构方案对比](./语音会议室架构方案对比.md)
> 功能规格：[声笺 VOXNOTE 功能设计说明](./语音会议室功能设计.md)
> 决策基线：Electron 客户端 · Node.js + TypeScript 后端 · 实时转录 + 会后重识别 · 第一阶段用 TRTC 托管验证，后期迁自托管
>
> **实现现状（与本文的差异，仅供迁移参考）**
> - 后端落地为 Node 内置模块 + `node:sqlite` 单进程，没有 Fastify / PostgreSQL / Redis / BullMQ；本文 4.1、4.5、5 章的表结构沿用其数据语义，实现上放在 SQLite。
> - 不使用云端录制与云端实时转录：主持人客户端按人分轨本地录（App 内 `MediaRecorder`）、参会者本机识别自己的麦克风；服务端只做存储、幂等接收与推送。因此 4.4「录制任务的两种启用方式」、4.6「实时转录」、4.7「会后重识别流水线」中的云上部分仅作迁移期参考。
> - 字幕推送由 WebSocket 改为 SSE（`GET /v1/meetings/:id/events`），断线用 `?after=` 游标补齐。
> - 录音上传为分片直传（`pid + part + seq` 幂等追加），不依赖会后一次性整段上传；`t0_ms` 取主持人点击开始的客户端计时零点。


## 0. 本阶段目标与验收标准

用 TRTC 打通"多人通话 → 逐人分轨录音 → 双重字幕 → 人工定稿 → SRT 导出"的完整链路，同时把可迁移的边界先切出来，避免后期换 LiveKit 时重写业务层。

| 验收项 | 标准 |
|---|---|
| 通话 | 10 人纯语音房连续 60 分钟不断会，重连后自动恢复订阅 |
| 分轨录音 | 每位参会者至少有 1 条音频资产；缺口必须能由 `track_event` 解释，不允许"原因不明的静音" |
| 实时字幕 | 端到端延迟 P95 < 2s，且能区分说话人 |
| 会后重识别 | 抽样 20 句人工比对，字准率明显优于实时结果，时间戳与录音偏差 < 500ms |
| 导出 | SRT 可被播放器正确加载；ASS/PNG 留出接口但可后置 |
| 成本 | 单场成本可按"RTC 分钟 + 录制分钟 + 识别分钟 + 存储"四项拆开核算 |

本阶段**不做**：手机端、视频主流程、合流回放、多机热备、字幕翻译。

## 1. 总体架构

```text
┌─────────────────────── Electron 客户端 ───────────────────────┐
│ 主进程 main            │  渲染进程 renderer                   │
│ ─ 麦克风权限           │  ─ TRTC Web SDK v5（采集/上行/播放）   │
│ ─ 设备热插拔           │  ─ AI 降噪插件（可选增强）             │
│ ─ 安全存储 UserSig     │  ─ 音量/电平、字幕、时间轴界面         │
│ ─ 自动更新             │  ─ WebSocket 订阅服务端事件            │
└───────────┬───────────────────────────┬──────────────────────┘
            │ HTTPS(业务 API)            │ TRTC 媒体(UDP)
            ▼                            ▼
   ┌─────────────────┐          ┌──────────────────┐
   │ 业务后端 Fastify │◄──回调───│ TRTC 房间（SFU）  │
   │  ├ 入会票据/UserSig│         └──────┬───────────┘
   │  ├ 会议/参会者    │                │ 单流录制
   │  ├ 录制任务编排   │          ┌─────▼──────┐
   │  ├ 回调验签/幂等  │          │ COS 私有桶  │
   │  ├ 会后处理 Worker│◄──签名URL─┤ 逐人音轨    │
   │  └ 导出服务       │          └────────────┘
   └────┬──────────┬──┘
        │          │
   PostgreSQL    Redis + BullMQ
```

关键分工：

- **TRTC 只负责实时媒体和云录制/实时转录两个托管能力**，不把它的事件对象当产品数据存。
- **所有时间轴、字幕、修订最终落在自己的库**，这是后面能换 RTC 的前提。
- 客户端不持有 `SecretId/SecretKey`，也不参与任何录音与识别调度。

## 2. 技术选型

| 层 | 选型 | 说明 |
|---|---|---|
| 客户端壳 | Electron（Chromium ≥ 120） | 官方有 [Electron 集成文档](https://cloud.tencent.com/document/product/647/116549)，渲染进程直接跑 Web SDK |
| 实时 SDK | `trtc-sdk-v5` | 提供 `startLocalAudio({ publish:false })` 试音、`enableAudioVolumeEvaluation` 音量回调 |
| 降噪增强 | `rtc-ai-denoiser` 官方插件 | 通过 `trtc.startPlugin('AIDenoiser', { assetsPath })` 启用，资源随 Electron `extraResources` 打包 |
| 后端 | Node.js 22 + TypeScript + Fastify | 轻量、与 TRTC/ASR 官方 Node SDK 同语言 |
| ORM/DB | Prisma + PostgreSQL 16 | JSONB 存回调原文，关系表存业务字段 |
| 队列 | Redis 7 + BullMQ | 录制后处理、ASR、导出都走队列，失败可重试 |
| 对象存储 | 腾讯云 COS（私有读） | 录制直接写入，读取用短时预签名 URL |
| 校验 | Zod | 请求体与回调 payload 双向校验，共享类型放 `packages/shared` |

## 3. 客户端设计（Electron）

### 3.1 进程职责

- **main**：麦克风权限申请（macOS `systemPreferences.askForMediaAccess`）、设备热插拔监听、窗口与托盘、自动更新；UserSig 只存内存 + 系统安全存储，不落明文文件。
- **preload**：用 `contextBridge` 暴露最小 API（`getDevices`、`askMicPermission`、`getAppConfig`），渲染进程禁用 `nodeIntegration`。
- **renderer**：唯一个持 TRTC 实例的地方，负责入会、采集、事件上报、字幕渲染。

**加载协议**：生产不要用 `file://` 加载页面，否则 `navigator.mediaDevices` 可能不可用。注册自定义 `app://` 协议并声明 `{ standard: true, secure: true, supportFetchAPI: true }`，开发期用 `http://localhost`。

### 3.2 音频处理链

```text
麦克风 → Web SDK 3A（AEC / AGC / ANS）→ [可选] AIDenoiser → RTC 上行
                                                        ├─ 其他参会者收听
                                                        ├─ 云端单流录制
                                                        └─ 云端实时转录
```

约束：

- 3A 用 SDK 内置，**不要再叠一层系统级降噪**，否则断字、发闷。
- `startLocalAudio` 使用 `audioQuality: 'speech'`，语音场景不需要音乐音质。
- AIDenoiser 默认关闭，会议设置里可切换；切换时上报 `track_event(type='denoiser_mode')`，便于事后对比录音差异。
- 切换麦克风 = `stopLocalAudio` → 以新 `microphoneId` 重新 `startLocalAudio` → 上报 `track_event(type='device_change')`。这会打断录制片段，后台必须能靠这条事件解释音轨缺口。

### 3.3 入会时序

```text
1. 客户端带邀请码调用 POST /meetings/:id/join
2. 服务端校验身份与会议状态 → 生成 roomId、userId、UserSig（有效期 1h）
3. 客户端 TRTC.enterRoom({ scene:'rtc', ... }) → startLocalAudio
4. 上报 participant.joined → 服务端记 join_time
5. 服务端在"主持人开始会议"时启动录制任务与实时转录任务
```

- `userId` 用业务 `participant_id` 派生（如 `p_<8位>`），保证与录制文件名能反查。
- 入会失败要区分三类：`RoomNotExist` / `UserSig 过期` / 网络不可达，提示文案不同。

### 3.4 断线重连

- 监听 `TRTC.EVENT.CONNECTION_STATE_CHANGED`，指数退避重连（1s/2s/4s/8s，上限 30s）。
- 重连期间本地静音 UI 置灰并提示"重连中"，不要静默。
- 每次重连成功都上报 `track_event(type='reconnect')`，记录 `from_state/to_state/gap_ms`。
- UserSig 过期导致的失败要重新拉票据，不能死循环重连。

### 3.5 麦克风测试

不依赖会议：进首页即可 `TRTC.create()` → `startLocalAudio({ publish:false })` → `enableAudioVolumeEvaluation(200)` → 订阅 `EVENT.AUDIO_VOLUME`（`userId === ''` 为本地）画电平条。**这条链路必须在 Phase 0 实测**，它是"没声音"类问题的第一道自检。

### 3.6 本地事件上报

客户端只上报"人能观察到的事实"，不做推断：

| type | 触发点 | 关键字段 |
|---|---|---|
| `join` / `leave` | 入会/退会 | `participant_id`, `ts` |
| `publish` / `unpublish` | 开始/停止上行 | `ts` |
| `mute` / `unmute` | 用户操作 | `ts`, `by` |
| `device_change` | 切设备 | `from`, `to` |
| `reconnect` | 连接状态变化 | `from_state`, `to_state`, `gap_ms` |
| `denoiser_mode` | 切换降噪 | `mode` |

## 4. 服务端设计

### 4.1 模块划分

```text
src/
├─ modules/
│  ├─ auth/          登录、邀请码、一次性入会票据
│  ├─ meeting/       会议生命周期、参会者
│  ├─ rtc/           UserSig 签发、房间管理（RtcProvider 实现）
│  ├─ recording/     CreateCloudRecording 编排、录制回调、资产登记
│  ├─ transcription/ CreateCloudTranscription 编排、回调、实时字幕推送
│  ├─ asr/           会后重识别（极速版）、结果对齐入库
│  ├─ export/        SRT / ASS / PNG 生成
│  └─ timeline/      分段拼接、缺口计算
├─ workers/          BullMQ 消费者：post-process、asr、export
├─ providers/        rtc / recorder / asr / storage 四个适配层
└─ shared/           zod schema、时间轴工具、日志
```

### 4.2 鉴权与 UserSig

- 用官方 `tls-sig-api-v2`（Node）在服务端签发，`expire` 取 3600s。
- **禁止**把 SecretKey 打到客户端；SDKAppID 可以给客户端。
- 入会票据一次性（Redis SETNX，TTL 5min），换取 UserSig 时核销，防止邀请链接被无限复用。
- 回调接口用 TRTC 控制台的签名 key 校验 `Sign` 头，并校验时间戳漂移（> 5min 直接拒）。

### 4.3 会议生命周期

| 状态 | 触发 | 服务端动作 |
|---|---|---|
| `created` | 创建会议 | 生成 roomId、邀请码 |
| `live` | 主持人开始 | 启动实时转录任务（可选启动录制） |
| `recording` | 主持人开始录音 | `CreateCloudRecording`，落 `recording_task` |
| `ended` | 主持人结束或全员退出 | 停止录制/转录 → 入队 post-process |
| `processing` | 后处理中 | 拉文件、转码、重识别、对齐 |
| `ready` | 后处理完成 | 开放编辑与导出 |

**T0 定义**：优先取录制回调 301（录制模块启动成功）的 `EventMsTs`；无录制时取主持人点击开始的服务器时间。T0 一旦确定写入 `meeting.t0_ms`，后续所有相对时间都以它为准，不再重算。

### 4.4 录制任务的两种启用方式

| 方式 | 做法 | 优点 | 代价 |
|---|---|---|---|
| 控制台自动录制 | 控制台开"单流 + 纯音频 + AAC" | 零代码，每主播直接一个 AAC 文件 | 无法按会议启停；房间内任何人上行即触发；只对新房间生效 |
| 手动 API 录制 | 调 `CreateCloudRecording` | 按会议启停、可指定订阅白名单、有 TaskId 可关联 | 产出 M3U8/TS，需要业务侧合并转码 |

**建议**：Phase 0 用自动录制快速验证"分轨到底能不能拿到"；正式产品走手动 API，因为费用和文件归属都要跟会议对齐。

手动录制的关键参数：

```json
{
  "SdkAppId": 1400xxxxxx,
  "RoomId": "m_20261214_xxx",
  "RoomIdType": 0,
  "UserId": "rec_m_20261214_xxx",
  "UserSig": "<服务端签发>",
  "RecordParams": { "RecordMode": 1, "MaxIdleTime": 30, "StreamType": "<纯音频枚举，以官方文档为准>" },
  "StorageParams": { "CloudStorage": { "Vendor": 0, "Region": "ap-guangzhou", "Bucket": "xxx", "AccessKey": "***", "SecretKey": "***" } }
}
```

注意：单任务最多订阅 25 路；接口 20 QPS、6s 超时、默认 100 并发。10 人房完全够用，但**必须实现指数退避重试**，否则遇到 `InternalError` 会直接丢整场录音。

### 4.5 回调处理原则

录制回调（EventGroupId=3）与转录回调都要满足：

1. **先验签、后落库**：验签失败直接 403 且不写库。
2. **幂等**：以 `(EventType, TaskId, EventMsTs)` 做唯一键，重复投递只更新状态不新增行。
3. **快速应答**：5 秒内返回 `{"code":0}`，重活扔队列。回调失败会以 10s 间隔重试 1 分钟，所以处理必须够快。
4. **原文留档**：回调 body 存 `callback_log.raw`（JSONB），排障时不用猜。

需要消费的事件：

| 事件 | 用途 |
|---|---|
| 301 `RECORDER_START` | 确认录制启动，确定 T0，`Status=1` 立即告警 |
| 302 `RECORDER_STOP` | 记录 `LeaveCode`（0 正常、99 空房超时、3 被踢） |
| 304 `FILE_INFO` | 拿到 M3U8 路径，登记 `recording_asset` |
| 305 `UPLOAD_STOP` | 该路音轨上传完成，触发后处理 |
| 306 `FAILOVER` | 高可用迁移，记 `ha1/2/3` 前缀，防止文件覆盖误判 |
| 310/311/312 | MP4/VOD 相关，本方案用 COS 时一般不涉及 |

**文件名解析**：单流录制文件名形如 `<Prefix>/<TaskId>/<SdkAppId>_<RoomId>__UserId_s_<base64(UserId)>__UserId_e_<MediaId>_<Type>.m3u8`。`UserId` 经过"特殊 base64 处理"，Phase 0 必须用真实 TaskId 验证解码规则；兜底方案是拿本会议已知的 `userId` 集合预生成编码结果做反查字典，不依赖算法猜测。

### 4.6 实时转录

2026-03-17 起新用户使用 2.0 接口 `CreateCloudTranscription`（旧版 `StartAITranscription` 仅存量用户可用）。

关键参数：

| 参数 | 取值 | 说明 |
|---|---|---|
| `TranscriptionParams.UserId/UserSig` | 独立机器人 ID | 不能和真人冲突，否则会互踢 |
| `SubscribeUids` | 本会议参会者 | 白名单模式，避免把测试音轨也转录 |
| `AsrParam.Lang` | `bigmodel-zh` | 会议/语聊场景推荐大模型引擎，噪声与远场表现更好 |
| `AsrParam.VadSilenceTime` | 600–800ms | 断句灵敏度，过小会把一句话切碎 |
| `SendCustomMode` | 服务端回调优先 | 客户端只做展示，权威数据走服务端 |

限制：单应用默认 100 路并发任务、20 QPS、接口超时 6s。

**字幕分发路径**：TRTC 回调 → 服务端验签落库 → WebSocket 推给房间内客户端。不要依赖客户端直收 SDK 消息，否则重连就会丢字幕。

### 4.7 会后重识别流水线

```text
meeting.ended
  → 等待 305 UPLOAD_STOP（全部音轨上传完成，最长 10min 兜底）
  → 下载 M3U8 + TS → ffmpeg 合并 → 转 16k 单声道 AAC 32kbps
  → 调用录音文件识别极速版（同步，30min 音频约 10s 返回）
  → 句子时间戳 + asset.offset_ms → 会议绝对时间轴
  → 写入 transcript_segment(source='post', revision+1)
```

为什么用极速版而不是异步 `CreateRecTask`：同步返回、无需公网可访问 URL、句子级时间戳直接可用，代码量最小。

限制与对策：

- 单文件 ≤ 100MB、≤ 2 小时 → 32kbps AAC 一小时约 14MB，安全；超过 2 小时的会议按 25 分钟切片分别识别再偏移拼接。
- 大模型引擎免费并发只有 5 → 队列并发设 4，10 人会议分三轮左右跑完。
- 引擎选 `16k_zh_en`（大模型，抗噪与口音更强）；实时侧仍用 `bigmodel-zh`，两者结果不同属正常，靠 `source` 区分。
- 字幕质量相关参数：`word_info=3`（标点分段 + 段级时间戳）、`sentence_max_length≈20`、`hotword_list` 传会议专有词表。

### 4.8 导出

- **SRT**：从 `final_text || corrected_text || raw_text` 取值，按时间排序输出，允许重叠片段（多人同时说话）。
- **ASS**：先说清 PlayResX/Y，再把字体、颜色、边距、位置写进 `[V4+ Styles]`。
- **PNG**：渲染层与预览共用同一套布局参数，避免"预览和导出不一样"。首版可在客户端 canvas 渲染，服务端渲染留到有批量导出需求时再做。

## 5. 数据模型

在对比文档的 6 张表基础上补两张任务表，字段上做最小扩展：

| 表 | 关键字段 |
|---|---|
| `meeting` | `id`, `room_id`, `t0_ms`, `status`, `started_at`, `ended_at`, `recording_consent` |
| `participant` | `id`(业务稳定 ID), `meeting_id`, `trtc_user_id`, `display_name`, `join_at`, `leave_at` |
| `track_event` | `meeting_id`, `participant_id`, `type`, `ts`, `payload`(JSONB) |
| `recording_task` | `meeting_id`, `trtc_task_id`, `mode`, `status`, `started_at`, `stopped_at`, `last_event_at` |
| `recording_asset` | `id`, `meeting_id`, `participant_id`, `trtc_user_id`, `task_id`, `object_key`, `format`, `offset_ms`, `duration_ms`, `ha_index`, `status`, `checksum` |
| `transcript_segment` | `meeting_id`, `participant_id`, `asset_id?`, `source`(realtime/post/manual), `start_ms`, `end_ms`, `raw_text`, `corrected_text`, `final_text`, `confidence`, `revision`, `time_source` |
| `asr_job` | `meeting_id`, `asset_id`, `engine`, `status`, `request_id`, `error`, `cost_ms` |
| `export_profile` | `meeting_id`, `type`, `canvas`, `font`, `color`, `position`, `margin` |

### 5.1 时间轴拼接规则（补对比文档的缺口）

1. **绝对时间**：`abs_ms = asset.offset_ms + 文件内相对毫秒`。
2. **offset 计算**：`offset_ms = 该路首个 TS 的 UTC 起始时间 − meeting.t0_ms`。304/307 回调与对象 key 中带 UTC，取最早一片。
3. **多段合并**：同一 `participant_id` 因重连/切设备产生多条 asset 时，按 `offset_ms` 升序拼接，转码后逐段 `ffprobe` 校验时长；若 `前一段 offset+时长 < 后一段 offset`，差值为 `gap_ms`，写一条 `track_event(type='recording_gap')`。
4. **缺口判定**：`recording_gap` 必须能对上一条 `reconnect` 或 `device_change` 事件；对不上就是真故障，进告警。
5. **实时字幕的时间**：转录回调如果没给出相对任务起点的时间戳，就用"服务端收到回调的时间 − T0"近似，`time_source='callback_rx'`；**会后重识别结果是权威时间轴**，`time_source='asr_file'`。
6. **两套结果关系**：不覆盖、不合并成一条。UI 默认展示 `post`，可逐句对比 `realtime`；人工定稿写 `final_text` 并置 `locked=true`，后续自动流程一律跳过已锁定片段。

## 6. 接口契约

### 6.1 REST

```
POST   /v1/auth/login                      {inviteCode | account} → session
POST   /v1/meetings                        {title} → {meetingId, inviteCode, roomId}
POST   /v1/meetings/:id/join               → {userId, userSig, roomId, t0Hint, wsUrl, ttl}
POST   /v1/meetings/:id/leave
POST   /v1/meetings/:id/recording/start    (host) → {trtcTaskId}
POST   /v1/meetings/:id/recording/stop     (host)
POST   /v1/meetings/:id/transcription/start(host) → {taskId}
GET    /v1/meetings/:id/timeline           ?source=post|realtime
PATCH  /v1/transcripts/:segmentId          {finalText, revision} → 409 表示版本冲突
POST   /v1/meetings/:id/asr/rerun          {assetIds?, engine?}
POST   /v1/meetings/:id/exports            {type:'srt'|'ass'|'png', profileId?} → {exportId}
GET    /v1/exports/:exportId               → {status, signedUrl}
POST   /v1/callbacks/trtc/recording        验签 + 幂等
POST   /v1/callbacks/trtc/transcription    验签 + 幂等
```

`PATCH /transcripts/:segmentId` 必须带 `revision` 做乐观锁：多人同时修同一句时，后提交者收到 409 并拉取最新版本，不能静默覆盖。

### 6.2 WebSocket 事件

```
participant.joined   {participantId, displayName, at}
participant.left     {participantId, at}
track.changed        {participantId, type, at}
recording.state      {status, taskId}
transcript.delta     {segmentId, participantId, text, startMs, endMs}   // 实时草稿
transcript.final     {segmentId, text, startMs, endMs}
asr.progress         {meetingId, done, total}
export.ready         {exportId}
```

## 7. 迁移到自托管的边界

业务层只依赖四个接口，TRTC 与 LiveKit 各自实现：

```ts
interface RtcProvider {
  issueJoinCredential(meetingId: string, participantId: string): Promise<{ roomId: string; userId: string; credential: string; ttl: number }>;
  listRoomUsers(roomId: string): Promise<RoomUser[]>;
  removeUser(roomId: string, userId: string): Promise<void>;
}

interface RecorderProvider {
  startSession(input: { meetingId: string; roomId: string; userIds: string[] }): Promise<{ taskId: string }>;
  stopSession(taskId: string): Promise<void>;
  // 统一成"某位参会者的一段音频资产就绪"，差异在实现里消化
  onAssetReady(cb: (asset: AssetReadyEvent) => void): void;
}

interface AsrProvider {
  startRealtime(input: { meetingId: string; userIds: string[] }): Promise<{ taskId: string }>;
  stopRealtime(taskId: string): Promise<void>;
  transcribeFile(input: { assetId: string; audioUrl: string; language: string; hotwords?: string[] }): Promise<AsrResult>;
}

interface StorageProvider {
  put(key: string, body: Buffer | NodeJS.ReadableStream, contentType: string): Promise<void>;
  getSignedUrl(key: string, expiresSec: number): Promise<string>;
  delete(key: string): Promise<void>;
}
```

映射关系：

| 能力 | TRTC 实现 | 自托管实现 |
|---|---|---|
| 入会凭证 | UserSig | LiveKit AccessToken（JWT） |
| 房间用户管理 | TRTC REST（DescribeRoomInfo 等） | LiveKit RoomService API |
| 分轨录制 | CreateCloudRecording（单流） | LiveKit Egress TrackEgress / RoomComposite |
| 实时转录 | CreateCloudTranscription 回调 | LiveKit Agents 或自接流式 ASR WebSocket |
| 会后识别 | 腾讯云录音文件识别极速版 | FunASR / Whisper 自托管 |
| 存储 | COS | MinIO / S3 |

**这些会变，所以不要泄漏到业务代码**：房间事件格式、音轨 ID 命名、录制文件名规则、回调 payload。业务侧只认 `AssetReadyEvent { meetingId, participantId, objectKey, offsetMs, durationMs }`。

无法消除的迁移成本：客户端 SDK 调用方式（TRTC Web SDK ↔ LiveKit Client SDK）、订阅模型（同样支持分轨，但 API 不同）、以及 TURN/端口运维。这部分接受重写，不做过度抽象。

## 8. 部署与云资源清单

| 资源 | 建议 | 备注 |
|---|---|---|
| TRTC 应用 | 1 个 SDKAppID，开启录制、AI 转录 | 控制台配回调域名与签名 key |
| COS | 私有读写桶，录制前缀 `recordings/`，生命周期 90 天 | 需给录制服务写权限 |
| CVM | 起步 2C4G，Docker Compose 跑 API + Worker + PG + Redis | 单点是可接受的验证期风险 |
| 域名/证书 | 回调必须公网 HTTPS；大陆主机需备案 | 回调不通 = 录音链路全断 |
| 密钥 | CAM 子账号，仅授权 TRTC + ASR + COS 最小权限 | SecretKey 只进服务端环境变量 |
| 语音识别 | 开通录音文件识别（极速版） | 与 TRTC 的 AI 转录是两个计费项 |

环境变量基线：

```text
TRTC_SDK_APP_ID=
TRTC_SECRET_ID=
TRTC_SECRET_KEY=
TRTC_CALLBACK_SIGN_KEY=
COS_BUCKET=
COS_REGION=
ASR_SECRET_ID=
ASR_SECRET_KEY=
DATABASE_URL=
REDIS_URL=
```

## 9. 费用估算口径

只给公式，单价一律按官网实时核价，不在此处固化：

```text
RTC 分钟费   = 参会者数 × 会议分钟数 × 语音单价
录制费       = 参会者数 × 录制分钟数 × 录制单价（按音频时长计）
实时转录费   = 参会者数 × 会议分钟数 × 转录单价（按模型版本分档）
会后识别费   = 音频总时长 × 识别单价（极速版按音频时长计）
存储/流量   = 32kbps × 时长 × 人数 + 导出下载量
```

10 人 60 分钟的一场会议：RTC 用量约 600 参会者分钟，按对比文档引用的 ¥7/千分钟约 ¥4.2；录制约 600 分钟音频；实时转录约 600 分钟。**结论是后两项往往比 RTC 本身贵，验证期必须先看账单再决定是否默认开转录。**

## 10. Phase 0 技术验证清单

按顺序做，任何一项不通过都要先停下来改方案：

1. Electron 渲染进程内 `TRTC.isSupported()`、设备枚举、热插拔、`publish:false` 试音是否正常。
2. 自定义 `app://` 协议下 `getUserMedia` 是否可用；不行就改本地 HTTP 服务。
3. 两端通话 30 分钟，听感与 AEC 表现；外放场景是否还能听清。
4. 10 人房并发上行，观察客户端 CPU 与上行带宽。
5. 开自动录制，确认**每位主播各得一个音频文件**，且不含机器人自身。
6. 期间让一人断网 20s 再重连，检查录制是否裂成两个文件、时间戳是否连续。
7. 用真实 TaskId 验证录制文件名的 UserId 解码规则。
8. 发起 `CreateCloudTranscription`，15s 后 `DescribeCloudTranscription` 应为非 Idle；确认回调字段里到底有没有句子起止时间。
9. 拿一段真实会议音频跑极速版，对比 `16k_zh` 与 `16k_zh_en` 的字准率。
10. 跑通一次完整后处理：下载 → 合并 → 转码 → 识别 → 对齐，检查 offset 误差。
11. 出一次真实账单，核对上述四项费用是否与估算量级一致。

## 11. 里程碑

1. **M0 环境打通**：TRTC 应用、COS、回调域名、UserSig 签发，两人能通话。
2. **M1 会议闭环**：邀请码入会、10 人房、静音、重连、设备切换、事件上报。
3. **M2 录音闭环**：录制任务启停、回调消费、资产登记、缺口判定。
4. **M3 字幕闭环**：实时转录接线、WS 推送、会后重识别、两套结果对比。
5. **M4 编辑与导出**：人工定稿与锁定、SRT 导出、ASS/PNG 预留。
6. **M5 迁移准备**：Provider 接口全部落地，写一个 LiveKit 空实现验证抽象是否够用。

## 12. 参考资料

- [服务端接入 AI 转录/翻译（2.0）](https://cloud.tencent.com/document/product/647/131290)
- [AI 转录/翻译回调说明](https://cloud.tencent.com/document/product/647/131295)
- [云端录制功能概述](https://trtc.io/zh/document/45169)
- [CreateCloudRecording](https://trtc.io/zh/document/46960)
- [云端录制与页面录制回调](https://trtc.io/zh/document/54914)
- [AI 降噪插件（Web）](https://cloud.tencent.com/document/product/647/112562)
- [TRTC Web SDK API](https://trtc.io/zh/document/41664)
- [TRTC Electron 集成](https://cloud.tencent.com/document/product/647/116549)
- [录音文件识别极速版](https://cloud.tencent.com/document/product/1093/52097)
- [实时音视频数据结构](https://cloud.tencent.com/document/api/647/44055)
