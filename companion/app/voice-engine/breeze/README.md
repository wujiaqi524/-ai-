# Breeze 本地语音

当前已配置甜软固定默认音色，可选日常聊天、轻松打趣、温柔关心三种表达方式。具体操作见 [固定音色方案](FIXED-VOICE.md)。旧试听入口已撤下，旧输出目录已由用户手动删除。

双击 `breeze-preview.bat` 或 `breeze-voices.bat` 时必须已配置 `voice-selection.json` 的 `defaultVoice`；未选择会直接停止，不会重新随机设计声音。

五种风格偏好保留，原文字预设仅在显式使用 `breeze_preview.py --design --preset 名称` 时可实验，不作为固定身份。

模型与运行环境保留。版本来源见 [sources.json](sources.json)，历史性能数据见 [RESULTS.md](RESULTS.md)。本地模型及生成内容限研究和非商业使用。

在上一级 voice-engine 目录核验安装或运行脚本测试：

```powershell
./env/python.exe breeze_setup.py --verify-only
./env/python.exe -m unittest -v test_breeze
```

脚本测试不执行真实合成，固定音色的听感一致性还需参考声音就绪后验证。
