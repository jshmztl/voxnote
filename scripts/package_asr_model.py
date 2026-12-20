"""打包声笺 VoxNote 的本地语音识别模型包（按需下载，约 0.9GB）。

用法：
    python scripts/package_asr_model.py <runtime_dir> <gguf_path> <warmup_pcm> <out_zip>

<runtime_dir> 需包含：
    asr-host.exe、transcribe.dll、ggml*.dll、warmup.pcm、licenses/（见 desktop/native/asr-host/build.cmd）
<gguf_path> 为 handy-computer/Qwen3-ASR-0.6B-gguf 的 Qwen3-ASR-0.6B-Q8_0.gguf
打包完成后把 zip 的大小与 sha256 回填到 desktop/src/main/asr-model.js 的 ASR_MODEL。

注意：GGUF 用不压缩（ZIP_STORED）保存，其它小文件用 deflate，兼顾打包速度与解压速度；
Windows 10/11 自带的 tar.exe（bsdtar）与 PowerShell Expand-Archive 都能解压该 zip。
"""
import hashlib
import os
import sys
import zipfile

GGUF_NAME = "Qwen3-ASR-0.6B-Q8_0.gguf"
NOTICE = """VoxNote local speech recognition model package (qwen3-asr-0.6b)

Contents:
- asr-host.exe: VoxNote sidecar wrapper (links transcribe.cpp C API), built from desktop/native/asr-host
- transcribe.dll + ggml*.dll: transcribe.cpp v0.6.0 runtime, MIT License (https://github.com/handy-computer/transcribe.cpp)
- Qwen3-ASR-0.6B-Q8_0.gguf: quantized Qwen3-ASR-0.6B model, Apache License 2.0 (Qwen team)
- warmup.pcm: 1.2s 16 kHz mono PCM speech clip used only to warm up GPU pipelines at engine start
"""


def main():
    if len(sys.argv) != 5:
        print(__doc__)
        sys.exit(1)
    runtime_dir, gguf_path, warmup_path, out_zip = sys.argv[1:5]
    if not os.path.isfile(gguf_path):
        raise SystemExit(f"GGUF not found: {gguf_path}")
    if not os.path.isfile(warmup_path):
        raise SystemExit(f"warmup.pcm not found: {warmup_path}")

    files = []
    for name in sorted(os.listdir(runtime_dir)):
        full = os.path.join(runtime_dir, name)
        if os.path.isfile(full) and (
            name == "asr-host.exe" or name == "transcribe.dll" or (name.startswith("ggml") and name.endswith(".dll"))
        ):
            files.append((full, name))
    lic_dir = os.path.join(runtime_dir, "licenses")
    if os.path.isdir(lic_dir):
        for root, _dirs, names in os.walk(lic_dir):
            for name in sorted(names):
                full = os.path.join(root, name)
                rel = os.path.relpath(full, runtime_dir).replace("\\", "/")
                files.append((full, rel))
    files.append((warmup_path, "warmup.pcm"))

    tmp_zip = out_zip + ".tmp"
    with zipfile.ZipFile(tmp_zip, "w", allowZip64=True) as zf:
        zf.writestr("NOTICE.txt", NOTICE)
        for full, arc in files:
            # 个别许可证文件 mtime 早于 1980（zip 时间戳下限），这类小文件改用固定时间写入
            if os.path.getmtime(full) < 315532800:
                info = zipfile.ZipInfo(arc, date_time=(2026, 12, 20, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                with open(full, "rb") as fp:
                    zf.writestr(info, fp.read())
            else:
                zf.write(full, arc, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
        # 大模型文件不压缩，加快打包与解压
        zf.write(gguf_path, GGUF_NAME, compress_type=zipfile.ZIP_STORED)

    os.replace(tmp_zip, out_zip)
    size = os.path.getsize(out_zip)
    h = hashlib.sha256()
    with open(out_zip, "rb") as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b""):
            h.update(chunk)
    print(f"zip: {out_zip}")
    print(f"sizeBytes: {size}")
    print(f"sha256: {h.hexdigest()}")
    print("entries:", ", ".join(["NOTICE.txt"] + [arc for _full, arc in files] + [GGUF_NAME]))


if __name__ == "__main__":
    main()
