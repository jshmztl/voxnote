/* 声笺 VoxNote 本地语音识别宿主进程（asr-host）
 * 常驻加载 Qwen3-ASR-0.6B（transcribe.cpp C API，GGUF；优先 Vulkan GPU，失败回落 CPU），
 * 通过 stdin/stdout 的 JSON 行协议为主进程提供「滚动草稿 / 句末定稿」解码：
 *   模型只加载与预热一次，之后每次解码只传 16 kHz 单声道 PCM。
 * 启动：asr-host.exe --model <path.gguf> [--device auto|cpu|gpu] [--threads N] [--no-warmup]
 * 就绪：{"type":"ready","arch":"qwen3_asr","variant":"...","backend":"vulkan","device":"...","loadMs":..,"warmupMs":..}
 * 请求：{"id":1,"cmd":"decode","pcm":"<base64 int16le 16k mono>","vocabulary":["热词"],"prompt":"上下文"}
 * 响应：{"type":"result","id":1,"ok":true,"text":"...","ms":123,"audioMs":1500}
 * 其它：{"id":2,"cmd":"ping"} -> {"type":"pong","id":2}；{"cmd":"shutdown"} -> 退出
 * stdout 只写协议 JSON；库和调试日志全部走 stderr（主进程重定向到日志文件）。
 */
#define _CRT_SECURE_NO_WARNINGS
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <fcntl.h>
#include <io.h>
#include <cstdio>
#include <cstring>
#include <cstdint>
#include <string>
#include <vector>
#include <chrono>
#include <iostream>
#include <algorithm>

#include "transcribe.h"
#include "json.hpp"

using json = nlohmann::json;
using Clock = std::chrono::steady_clock;

static std::string g_modelPath;
static bool g_preferGpu = true;
static int g_threads = 0;
static bool g_warmup = true;

struct DevPick {
  transcribe_device_t dev = nullptr;
  std::string kind;
  std::string desc;
  int type = 0;
};
static std::vector<DevPick> g_devices;

static transcribe_model* g_model = nullptr;
static transcribe_session* g_session = nullptr;
/* 预热用语音片段（16k 单声道 float，来自同目录 warmup.pcm）：GPU 后端按多档时长预热，
 * 把 ggml-vulkan 在不同长度档位上的 pipeline 编译提前做掉，避免会中第一次说到长句时卡几秒 */
static std::vector<float> g_warmupSpeech;

/* stdout 只输出协议 JSON：每条一行 UTF-8，立即 flush，主进程逐行读取 */
static void emit_json(const json& j) {
  std::string s = j.dump(-1, ' ', false, json::error_handler_t::replace);
  fwrite(s.data(), 1, s.size(), stdout);
  fputc('\n', stdout);
  fflush(stdout);
}

static void log_cb(transcribe_log_level level, const char* msg, void* userdata) {
  (void)level;
  (void)userdata;
  if (!msg) return;
  fprintf(stderr, "[asr] %s\n", msg);
  fflush(stderr);
}

static std::string to_utf8(const std::wstring& w) {
  if (w.empty()) return std::string();
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
  std::string out(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &out[0], n, nullptr, nullptr);
  return out;
}

static std::string exe_dir_utf8() {
  wchar_t buf[MAX_PATH * 4];
  DWORD n = GetModuleFileNameW(nullptr, buf, (DWORD)(sizeof(buf) / sizeof(buf[0])));
  if (!n) return std::string();
  std::wstring path(buf, n);
  size_t pos = path.find_last_of(L"\\/");
  if (pos == std::wstring::npos) return std::string();
  return to_utf8(path.substr(0, pos));
}

static std::vector<unsigned char> b64decode(const std::string& in) {
  static signed char table[256];
  static bool ready = false;
  if (!ready) {
    memset(table, -1, sizeof(table));
    const char* alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (int i = 0; i < 64; i++) table[(unsigned char)alpha[i]] = (signed char)i;
    ready = true;
  }
  std::vector<unsigned char> out;
  out.reserve(in.size() * 3 / 4 + 3);
  int val = 0, valb = -8;
  for (unsigned char c : in) {
    if (c == '=') break;
    int d = table[c];
    if (d < 0) continue;
    val = (val << 6) + d;
    valb += 6;
    if (valb >= 0) {
      out.push_back((unsigned char)((val >> valb) & 0xFF));
      valb -= 8;
    }
  }
  return out;
}

static void scan_devices() {
  g_devices.clear();
  int n = transcribe_device_count();
  for (int i = 0; i < n; i++) {
    transcribe_device_t d = transcribe_device_get(i);
    if (!d) continue;
    transcribe_device_info info;
    transcribe_device_info_init(&info);
    if (transcribe_device_get_info(d, &info) != TRANSCRIBE_OK) continue;
    DevPick pick;
    pick.dev = d;
    pick.kind = info.kind ? info.kind : "";
    pick.desc = info.description ? info.description : (info.name ? info.name : "");
    pick.type = (int)info.device_type;
    fprintf(stderr, "[asr] device %d: name=%s desc=%s kind=%s type=%d mem=%.0fMB free=%.0fMB\n", i,
            info.name ? info.name : "", pick.desc.c_str(), pick.kind.c_str(), pick.type,
            info.memory_total / 1048576.0, info.memory_free / 1048576.0);
    g_devices.push_back(pick);
  }
}

static bool is_gpu(const DevPick& d) {
  return d.type == TRANSCRIBE_DEVICE_TYPE_GPU || d.type == TRANSCRIBE_DEVICE_TYPE_IGPU;
}

/* 按偏好给出尝试顺序：auto/gpu 先把 GPU（含核显）排前面，再 CPU；cpu 只用 CPU；最后兜底自动选择 */
static std::vector<DevPick> attempt_order() {
  std::vector<DevPick> out;
  auto add = [&](const DevPick& d) {
    for (const auto& x : out) {
      if (x.dev == d.dev) return;
    }
    out.push_back(d);
  };
  if (g_preferGpu) {
    for (const auto& d : g_devices) {
      if (is_gpu(d)) add(d);
    }
  }
  for (const auto& d : g_devices) {
    if (d.type == TRANSCRIBE_DEVICE_TYPE_CPU) add(d);
  }
  if (out.empty()) {
    for (const auto& d : g_devices) add(d);
  }
  return out;
}

static bool warmup_decode(float seconds);

static bool load_model_and_session(json& ready, std::string& err) {
  transcribe_log_set(log_cb, nullptr);
  /* 先按 exe 所在目录扫描动态后端（ggml-vulkan.dll / ggml-cpu-*.dll 与 transcribe.dll 同目录） */
  std::string dir = exe_dir_utf8();
  if (!dir.empty()) {
    FILE* wf = fopen((dir + "\\warmup.pcm").c_str(), "rb");
    if (wf) {
      fseek(wf, 0, SEEK_END);
      long sz = ftell(wf);
      fseek(wf, 0, SEEK_SET);
      if (sz > 0 && sz < 16 * 1024 * 1024) {
        std::vector<int16_t> raw((size_t)sz / 2);
        size_t got = fread(raw.data(), 2, raw.size(), wf);
        raw.resize(got);
        g_warmupSpeech.reserve(raw.size());
        for (int16_t s : raw) g_warmupSpeech.push_back((float)s / 32768.0f);
      }
      fclose(wf);
    }
  }
  transcribe_status init_st = TRANSCRIBE_OK;
  if (!dir.empty()) {
    init_st = transcribe_init_backends(dir.c_str());
    fprintf(stderr, "[asr] init_backends(%s) -> %s\n", dir.c_str(), transcribe_status_string(init_st));
  }
  if (init_st != TRANSCRIBE_OK) {
    transcribe_status def_st = transcribe_init_backends_default();
    fprintf(stderr, "[asr] init_backends_default -> %s\n", transcribe_status_string(def_st));
  }
  scan_devices();

  std::string loadErr;
  std::vector<DevPick> order = attempt_order();
  bool any = false;
  auto tLoad0 = Clock::now();
  for (const auto& d : order) {
    transcribe_model_load_params lp;
    transcribe_model_load_params_init(&lp);
    lp.device = d.dev;
    lp.backend = TRANSCRIBE_BACKEND_AUTO;
    transcribe_model* model = nullptr;
    transcribe_status st = transcribe_model_load_file(g_modelPath.c_str(), &lp, &model);
    fprintf(stderr, "[asr] load on %s (%s) -> %s\n", d.kind.c_str(), d.desc.c_str(), transcribe_status_string(st));
    if (st == TRANSCRIBE_OK && model) {
      g_model = model;
      ready["backend"] = d.kind;
      ready["device"] = d.desc;
      any = true;
      break;
    }
    loadErr = std::string(transcribe_status_string(st)) + " on " + d.kind + "/" + d.desc;
  }
  if (!any) {
    /* 兜底：交给库自动选设备 */
    transcribe_model* model = nullptr;
    transcribe_status st = transcribe_model_load_file(g_modelPath.c_str(), nullptr, &model);
    fprintf(stderr, "[asr] load auto -> %s\n", transcribe_status_string(st));
    if (st == TRANSCRIBE_OK && model) {
      g_model = model;
      ready["backend"] = "auto";
      ready["device"] = "auto";
      any = true;
    } else if (loadErr.empty()) {
      loadErr = transcribe_status_string(st);
    }
  }
  if (!any) {
    err = "模型加载失败：" + loadErr;
    return false;
  }
  double loadMs = std::chrono::duration<double, std::milli>(Clock::now() - tLoad0).count();

  transcribe_session_params sp;
  transcribe_session_params_init(&sp);
  sp.n_threads = g_threads;
  transcribe_status st = transcribe_session_init(g_model, &sp, &g_session);
  if (st != TRANSCRIBE_OK || !g_session) {
    err = std::string("会话初始化失败：") + transcribe_status_string(st);
    return false;
  }

  const transcribe_model* m = transcribe_get_model(g_session);
  ready["arch"] = m ? std::string(transcribe_model_arch_string(m)) : "";
  ready["variant"] = m ? std::string(transcribe_model_variant_string(m)) : "";
  ready["loadMs"] = (int)loadMs;

  double warmupMs = 0;
  if (g_warmup) {
    auto t0 = Clock::now();
    std::string backend = ready.value("backend", "");
    bool gpu = (backend != "cpu" && backend != "accel" && backend != "auto");
    if (gpu && g_warmupSpeech.size() >= 8000) {
      /* GPU：用真实语音按 1.5 / 4 / 8 / 12 / 16 / 20 秒预热，覆盖各长度档位的 shader 编译 */
      const float lengths[] = {1.5f, 4.0f, 8.0f, 12.0f, 16.0f, 20.0f};
      const int total = (int)(sizeof(lengths) / sizeof(lengths[0]));
      for (int i = 0; i < total; i++) {
        json w;
        w["type"] = "warming";
        w["step"] = i + 1;
        w["total"] = total;
        w["seconds"] = lengths[i];
        emit_json(w);
        warmup_decode(lengths[i]);
      }
    } else {
      warmup_decode(1.2f);
    }
    warmupMs = std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
  }
  ready["warmupMs"] = (int)warmupMs;
  return true;
}

static transcribe_status do_run(const float* pcm, int n, const json* req, double* ms_out) {
  transcribe_run_params rp;
  transcribe_run_params_init(&rp);
  std::vector<std::string> vocab;
  std::vector<const char*> vocabPtrs;
  std::string prompt, lang;
  if (req) {
    if (req->contains("vocabulary") && (*req)["vocabulary"].is_array()) {
      for (const auto& v : (*req)["vocabulary"]) {
        if (v.is_string() && vocab.size() < 256) vocab.push_back(v.get<std::string>());
      }
      for (auto& s : vocab) vocabPtrs.push_back(s.c_str());
      if (!vocabPtrs.empty()) {
        rp.vocabulary = vocabPtrs.data();
        rp.n_vocabulary = (int32_t)vocabPtrs.size();
      }
    }
    if (req->contains("prompt") && (*req)["prompt"].is_string()) {
      prompt = (*req)["prompt"].get<std::string>();
      if (!prompt.empty()) rp.prompt = prompt.c_str();
    }
    if (req->contains("language") && (*req)["language"].is_string()) {
      lang = (*req)["language"].get<std::string>();
      if (!lang.empty()) rp.language = lang.c_str();
    }
  }
  auto t0 = Clock::now();
  transcribe_status st = transcribe_run(g_session, pcm, n, &rp);
  if (ms_out) *ms_out = std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
  return st;
}

static bool warmup_decode(float seconds) {
  if (!g_session) return false;
  int n = (int)(16000 * seconds);
  std::vector<float> pcm(n, 0.0f);
  if (!g_warmupSpeech.empty()) {
    size_t m = g_warmupSpeech.size();
    for (int i = 0; i < n; i++) pcm[i] = g_warmupSpeech[(size_t)i % m];
  }
  transcribe_status st = do_run(pcm.data(), n, nullptr, nullptr);
  fprintf(stderr, "[asr] warmup (%.1fs %s) -> %s\n", seconds, g_warmupSpeech.empty() ? "silence" : "speech",
          transcribe_status_string(st));
  return st == TRANSCRIBE_OK;
}

int main() {
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);

  int argc = 0;
  LPWSTR* argvW = CommandLineToArgvW(GetCommandLineW(), &argc);
  for (int i = 1; argvW && i < argc; i++) {
    std::string arg = to_utf8(argvW[i]);
    if (arg == "--model" && i + 1 < argc) {
      g_modelPath = to_utf8(argvW[++i]);
    } else if (arg == "--device" && i + 1 < argc) {
      std::string v = to_utf8(argvW[++i]);
      std::transform(v.begin(), v.end(), v.begin(), ::tolower);
      g_preferGpu = (v != "cpu");
    } else if (arg == "--threads" && i + 1 < argc) {
      g_threads = atoi(to_utf8(argvW[++i]).c_str());
    } else if (arg == "--no-warmup") {
      g_warmup = false;
    }
  }
  if (argvW) LocalFree(argvW);

  if (g_modelPath.empty()) {
    std::string dir = exe_dir_utf8();
    if (!dir.empty()) g_modelPath = dir + "\\Qwen3-ASR-0.6B-Q8_0.gguf";
  }

  json ready;
  ready["type"] = "ready";
  ready["ok"] = false;
  ready["sampleRate"] = 16000;
  ready["pid"] = (int)GetCurrentProcessId();
  std::string err;
  if (!load_model_and_session(ready, err)) {
    ready["error"] = err;
    emit_json(ready);
    return 2;
  }
  ready["ok"] = true;
  emit_json(ready);

  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.empty()) continue;
    json req;
    try {
      req = json::parse(line);
    } catch (const std::exception& e) {
      json r;
      r["type"] = "error";
      r["ok"] = false;
      r["error"] = std::string("bad json: ") + e.what();
      emit_json(r);
      continue;
    }
    std::string cmd = req.value("cmd", "");
    json resp;
    resp["id"] = req.contains("id") ? req["id"] : json(nullptr);
    if (cmd == "decode") {
      resp["type"] = "result";
      auto bytes = b64decode(req.value("pcm", ""));
      int n = (int)(bytes.size() / 2);
      std::vector<float> pcm(n);
      for (int i = 0; i < n; i++) {
        int16_t s = (int16_t)((uint16_t)bytes[i * 2] | ((uint16_t)bytes[i * 2 + 1] << 8));
        pcm[i] = (float)s / 32768.0f;
      }
      double ms = 0;
      if (n < 160) {
        resp["ok"] = false;
        resp["error"] = "audio too short";
        emit_json(resp);
        continue;
      }
      transcribe_status st = do_run(pcm.data(), n, &req, &ms);
      if (st != TRANSCRIBE_OK) {
        resp["ok"] = false;
        resp["error"] = std::string(transcribe_status_string(st)) + " (" + std::to_string((int)st) + ")";
        resp["ms"] = (int)ms;
      } else {
        const char* txt = transcribe_full_text(g_session);
        resp["ok"] = true;
        resp["text"] = txt ? txt : "";
        resp["ms"] = (int)ms;
        resp["audioMs"] = n / 16;
      }
      emit_json(resp);
    } else if (cmd == "ping") {
      resp["type"] = "pong";
      emit_json(resp);
    } else if (cmd == "shutdown") {
      resp["type"] = "bye";
      emit_json(resp);
      break;
    } else {
      resp["type"] = "error";
      resp["ok"] = false;
      resp["error"] = "unknown cmd";
      emit_json(resp);
    }
  }

  if (g_session) transcribe_session_free(g_session);
  if (g_model) transcribe_model_free(g_model);
  return 0;
}
