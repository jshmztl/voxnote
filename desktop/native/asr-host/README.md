# asr-host（本地语音识别 sidecar）

`asr-host.exe` 是声笺本地语音识别宿主进程，会中实时字幕与会后识别共用：常驻加载 Qwen3-ASR GGUF 模型（0.6B / 1.7B 由运行时按模型路径识别，transcribe.cpp C API），
通过 stdin/stdout 的 JSON 行协议接收 16 kHz 单声道 PCM，返回识别文本。源码见 `asr-host.cpp`。

- `transcribe.h` / `json.hpp`：随源码携带的头文件（transcribe.cpp 为 MIT，nlohmann/json 为 MIT）。
- 运行时 DLL（`transcribe.dll`、`ggml*.dll`、Vulkan 后端）来自 transcribe.cpp v0.6.0 Release
  的 `transcribe-native-0.6.0-windows-x86_64-cpu-vulkan.tar.gz`，与 `asr-host.exe` 放在同一目录即可。

## 重新编译（Windows + VS 2022 Build Tools）

1. 解压上面提到的 transcribe.cpp Windows 运行时压缩包，得到 `transcribe.dll` 所在目录（下称 `<runtime>`）。
2. 用 `dumpbin /exports <runtime>\transcribe.dll` 导出 `transcribe_*` 函数名，写到 `transcribe.def`（`LIBRARY transcribe.dll` + `EXPORTS`）。
3. 在 “x64 Native Tools Command Prompt for VS 2022”（或先 `call vcvars64.bat`）里执行：

```bat
lib /nologo /def:transcribe.def /machine:x64 /out:transcribe.lib
cl /nologo /O2 /EHsc /std:c++17 /utf-8 /I . asr-host.cpp /Fe:asr-host.exe /link transcribe.lib shell32.lib
```

4. 把 `asr-host.exe` 复制到 `<runtime>` 目录；再放一个 `warmup.pcm`（1.2 秒 16 kHz 单声道 PCM16 语音片段，用于 GPU 启动预热），
   用 `scripts/package_asr_model.py` 与 GGUF 一起打包成模型包。

## 协议速览

- 启动参数：`--model <gguf> [--device auto|cpu|gpu] [--threads N] [--no-warmup]`
- 就绪输出：`{"type":"ready","ok":true,"arch":"qwen3_asr","variant":"qwen3-asr-0.6b","backend":"vulkan","device":"...","loadMs":..,"warmupMs":..}`
- 预热（仅 GPU）：`{"type":"warming","step":1,"total":6,"seconds":1.5}` …
- 解码请求：`{"id":1,"cmd":"decode","pcm":"<base64 int16le 16k mono>","vocabulary":["热词"],"prompt":"..."}`
- 解码响应：`{"id":1,"type":"result","ok":true,"text":"...","ms":123,"audioMs":1500}`
- 其它：`{"id":2,"cmd":"ping"}` → `pong`；`{"cmd":"shutdown"}` → 退出。

> 说明：GPU（Vulkan）首次遇到新的音频长度档位会编译一次 pipeline（数秒，之后由显卡驱动缓存），
> 所以 GPU 模式下启动时用 `warmup.pcm` 按 1.5/4/8/12/16/20 秒预热；CPU 模式只做一次 1.2 秒静音预热。
