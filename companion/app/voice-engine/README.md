> 最新状态（2026-11-01）：固定A说话音色已通过用户试听，语音服务与QQ接口在线；中文演唱四步对照已生成，咬字和音色待试听。后文包含早期阶段记录，当前结论与下一步见 [语音现状与完善计划](语音现状与完善计划.md)。入口见 [试听合集](../语音试听合集.md) 和 [固定音色方案](breeze/FIXED-VOICE.md)。

# 免费本地语音试听

已生成语音的统一点击入口：[语音试听合集](../语音试听合集.md)。最新五种风格放在最前面，历史 Breeze、Qwen 样音也可直接跳转。

此目录独立于 QQ 聊天，暂不支持唱歌。当前先验证 Qwen3-TTS 0.6B 的中文预设声音。

2026-11-01：按用户要求新增 [Breeze 独立试验](breeze/README.md)及[实施方案](breeze/PLAN.md)，使用配套 Windows Vulkan 运行时和量化模型进行本机验证。原 Qwen 流程保留；试验是否已准备完成、是否有真实样音，以 `breeze/setup-status.json` 为准。

整体接入安排、唱歌路线和验收条件见 [PLAN.md](PLAN.md)。

## 使用（依赖、模型安装完成后）

- 先检查：在本目录执行 `./env/python.exe preflight.py`。它只检查本机环境和模型摘要，不联网、不安装，也不发 QQ 消息；`ready: true` 表示可以尝试生成，仍不代表音质验收通过。
- 恢复下载：执行 `./env/python.exe download_model.py`，已有文件和分块会复用。成功获取的固定版本文件清单保存到 `cache/model-tree.json`；后续默认使用缓存，避免每次启动依赖清单接口。需要重新获取清单时加 `--refresh-tree`；仅离线核验模型时加 `--verify-only`。
- 双击 `preview.bat`：生成默认中文短句，音频和耗时、显存数据保存到 `output/`。
- 双击 `start-preview.bat`：启动官方试听页面，在浏览器访问 `http://127.0.0.1:9530`，选择中文和音色。
- 试听页面仅监听本机，禁止公开分享；并发设为 1，避免同时占用显存。
- 0.6B 的指令控制未列入官方能力表，不据页面有指令框就认为可控制情绪。
- 自定义文本：在本目录终端执行 `./env/python.exe preview.py --speaker Vivian --text "鱼片，你回来啦。"`。
- 首次生成包含模型加载时间；不建议与生图同时运行。关闭试听窗口或按 Ctrl+C 可停止页面服务。
- 命令行和页面启动前都会校验模型；缺少或损坏的模型会阻止加载，并提示恢复下载。命令行短句限制为 1～300 字符，样音文件名包含唯一编号。

生成文件检查只能确认非空、非静音、数值有效，不能证明发音正确、音色好听或具有真人感。每个样音的 `auditoryReview` 在人工试听前保持 `pending`。

## 音色与连续生成对比

本机首轮对比的可播放样音与测量结果见 [COMPARISON.md](COMPARISON.md)。

在本目录运行：

```powershell
./env/python.exe -u preview.py --speakers Vivian Serena --repeats 2 --seed 20261101
```

此命令仅加载一次模型，按 Vivian、Serena、Vivian、Serena 的顺序串行生成相同中文文本，每次重置相同随机种子。结果单独保存在 `output/comparison-日期时间-编号/`，不会覆盖此前样音；`summary.json` 随每次成功生成更新，`complete: true` 才表示本轮全部生成完成。

每份样音记录首轮推理、模型是否复用、独立生成耗时、音频时长、耗时与音频时长之比，以及该次推理的显存峰值。汇总中的连续生成中位数排除整个进程的第一次推理；不同音色分别统计，并记录参与统计的次数。模型加载时间单独记录，统计不包含 Python 导入、预检及文件保存耗时；少量样本仅用于本机初步比较。固定种子不承诺不同设备得到相同文件。

音频还会检查是否为有效的非静音单声道，并记录峰值、平均能量和接近 PCM16 上下限的样本数。这些数值不能判断错字、停顿和听感，人工试听状态仍为 `pending`。现阶段比较进程退出后会释放模型，没有新增后台常驻服务。

## 来源与验证

- 官方代码：https://github.com/QwenLM/Qwen3-TTS （Apache-2.0）
- 固定模型版本：https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice/tree/85e237c12c027371202489a0ec509ded67b5e4b5
- 官方分发源：https://modelscope.cn/models/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice
- `download_model.py` 用分段请求恢复中断的下载，下载到 `.part` 和 `.ranges`；用固定版本的 LFS SHA-256 或 Git blob SHA-1 核验后才改为最终文件名。全部成功后写 `model-manifest.json`。
- PyTorch 安装包从阿里云镜像下载，用官方 PyTorch 索引提供的 SHA-256 校验；普通 Python 依赖使用阿里云 PyPI 镜像，仅对本次安装生效，不修改全局源设置。
- `setup-status.json` 记录当前安装阶段和已暂存字节数；暂存数据还未必通过完整校验。详细安装日志在 `logs/`。`finish-setup.ps1` 在下载结束后继续安装、验证并生成样音，出错会记录为 `failed`。
- 安装或生成失败时，状态中的 `failedStage` 指出失败步骤，`log` 指向该步骤日志；日志保留具体错误。文件清单请求最多尝试 3 次；无有效缓存且获取失败时保留已有模型分块，等待下次恢复。
- Python 环境在 `env/`，模型在 `models/`，依赖缓存放 `cache/`；这些大文件不纳入版本管理。

## 安装步骤

使用独立 Python 3.12 环境。PyTorch 使用官方 CUDA 12.6 构建，首次安装命令：

```powershell
./env/python.exe download_wheels.py
$voiceWheels = @(Get-ChildItem ./cache/wheels -Filter '*.whl' | ForEach-Object FullName)
./env/python.exe -m pip install @voiceWheels --index-url https://mirrors.aliyun.com/pypi/simple/
./env/python.exe -m pip install -r requirements.txt --no-build-isolation --index-url https://mirrors.aliyun.com/pypi/simple/
./env/python.exe download_model.py
```

下载器只下载模型，安装步骤单独执行。Windows 首轮使用 SDPA，官方页面使用 `--no-flash-attn`，不依赖本机编译 FlashAttention。

## 离线回归验证

执行 `./env/python.exe -m unittest -v test_model_files test_preview`，验证文件清单缓存、有限重试、限流等待、版本与路径检查、缺失和损坏模型识别、异常音频拒绝及首轮推理排除规则。已有续传行为用 `./env/python.exe check_download.py` 验证；这些测试不请求外部模型服务。
