# 网上音色参考候选

查证日期：2026-11-01。用户希望先听网上现成的音色，再选择喜欢的方向做本地声音。偏好为萌妹、御姐、少女感，但三种声音都要像熟人聊天，避免正式的播音或念稿语气。

本轮只整理来源和试听链接，检查了音频 HTTP 响应、WAV 文件头、单声道和 24 kHz 采样率，没有批量保存音频，也没有开始克隆。以下风格分类根据发布方描述归纳，不代表已经人工试听确认。

| 编号 | 名称 | 定位 | 试听 | 当前使用边界 |
| --- | --- | --- | --- | --- |
| 1 | 千雪 Chelsie | 偏甜软、二次元角色感 | [播放](https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250211/vnpxgw/chelsie.wav) | 平台试听，先用于选择风格；未核实允许交给其他模型克隆 |
| 2 | 茉兔 Momo | 俏皮、撒娇、活泼 | [播放](https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20251120/rvzrcx/Momo.wav) | 同上 |
| 3 | 乖小妹 Mia | 柔和、乖巧的少女感候选 | [播放](https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20251120/gpvlix/Mia.wav) | 同上 |
| 4 | 芊悦 Cherry | 亲近、有朝气的日常女声 | [播放](https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20250211/tixcef/cherry.wav) | 同上 |
| 5 | 四月 Maia | 温柔、知性的姐姐感候选 | [播放](https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20251120/fewawx/Maia.wav) | 同上 |
| 6 | 卡捷琳娜 Katerina | 御姐感、韵律明显 | [播放](https://help-static-aliyun-doc.aliyuncs.com/file-manage-files/zh-CN/20251120/fschpb/Katerina.wav) | 同上 |
| 7 | CC0 中文合成女声 | 发布者目标为温暖、放松的成年女声 | [播放](https://huggingface.co/ExNihilus/qwen3-tts-reference-voices/resolve/5103f8988ee936525fbfb6dc10061bbabd1d584e/zh_female.wav) | 发布者明确许可编辑及声音克隆，可作为本地参考候选 |

1～6 的来源为[阿里云官方音色列表](https://help.aliyun.com/zh/model-studio/qwen-tts-voice-list)。页面提供试听和在其服务内选择音色的方法；可公开播放不等于允许把其样音交给另一个模型克隆。选中后可先按甜度、音高、气息、声线厚度和聊天节奏设计原创声音；如希望精确复用该声音，需先核实相关授权或使用该提供方支持的方式。

7 的来源为 [ExNihilus/qwen3-tts-reference-voices](https://huggingface.co/ExNihilus/qwen3-tts-reference-voices)，固定提交 `5103f8988ee936525fbfb6dc10061bbabd1d584e`。[发布者 NOTICE](https://huggingface.co/ExNihilus/qwen3-tts-reference-voices/blob/5103f8988ee936525fbfb6dc10061bbabd1d584e/NOTICE.md) 明确将合成 WAV、转录文本和原创音色描述按 CC0 发布，允许声音克隆；声明未输入真人参考录音，也未要求模仿名人。该素材为 Qwen 1.7B VoiceDesign 生成的合成声音，不是真人捐赠录音。

7 的已公开元数据：`zh_female.wav`，13.12 秒，24 kHz 单声道；SHA-256 `51c317573591f6939e45f9b7d9337cb8e83322a94f5934cd9dde5df7ba5a94ac`。原文：“早上好。阳光透过窗户照进房间，街上还很安静。我先准备一杯咖啡，然后出门和朋友们见面，一起沿着河边散步，享受清新的空气。”该段元数据可在选择后下载核验时复用。

用户已选择喜欢编号 1～5。早期五种本地文字设计样音已撤下并删除。目前先做一个甜软方向原创固定候选，最新试听见 [语音试听合集](../../语音试听合集.md)，尚未选定唯一主音色。Breeze 引擎本身的非商用许可仍独立适用。
