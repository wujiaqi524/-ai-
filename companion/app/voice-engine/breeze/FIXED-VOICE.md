# 固定音色方案

> 2026-11-30 更新：用户要求优先可爱声音并开放切换，当前已默认“可爱轻甜”，管理页可切“可爱活泼”和原 A。权威选择改为 `companion/app/voice-profile.json` schema 2；下面保留原 A 的制作和审核历史，不再表示必须固定 A。当前使用方式见 [音色切换方案](../../../../docs/review-20261129/voice-switch/可爱音色与切换实施方案.md)。

当前试听采用用户明确选择的 A：同一保存音色、空语气指令、seed42。十段自然情绪与口语表达样音已获用户认可；语音回复已恢复。继续保持A的音色与生成参数，唱歌另行审核。

语气词不设固定词表。“呀、啊、耶、哦、嗯～、欸、咦、哇、唔”等只作示例；根据情境表达亲近、疑惑、思考、惊喜、关心或打趣，也可以不使用语气词。不每句硬加，不固定口头禅，不为卖萌刻意拖长尾音。当前通过不同台词试听这些表达，保持 A 的音色和生成参数不变。

2026-11-01：甜软原创音色 `sweet-20261101-120902-1b99` 已设为本地默认。最新三种语气及前一轮两句试听见 [语音试听合集](../../语音试听合集.md)。三种语气的人工听感仍待确认。

## 当前怎么用

在 voice-engine 目录运行：

```powershell
./env/python.exe breeze_preview.py --text "欸，你今天过得怎么样呀？"
./env/python.exe breeze_preview.py --delivery playful --text "你是不是又偷偷去吃好吃的啦？"
./env/python.exe breeze_preview.py --delivery caring --text "累了就歇会儿，慢慢说，我在听呢。"
./env/python.exe breeze_voices.py --suite delivery
```

`chat` 为默认日常聊天，`playful` 为轻松打趣，`caring` 为温柔关心。它们使用同一个保存的音色，只调整表达方式；不自动根据文字切换情绪。

双击上一级 `breeze-preview.bat` 可生成默认短句；`breeze-voices.bat` 生成两句一致性对比，也可在命令行传入 `--suite delivery` 生成三种语气。

## 怎样固定声音

参考录音及文字保存在 `references/sweet-20261101-120902-1b99/`，编码后的音色在 `voices/`。本轮使用本地原创参考，没有将网上试听录音用于克隆。原五种偏好仍作风格参考。

`voice-selection.json` 保存默认音色名和 SHA-256；若同名声音文件改变，生成会停止。缺失时也停止，不自动退回文字设计。每段结果记录声音身份、校验值、语气、输入文本及音频检查数据。

文字设计仅保留显式实验入口，例如 `./env/python.exe breeze_preview.py --design --preset 甜软`，它会产生新的声音，不应当作当前固定身份使用。

## 更换参考声音

如以后选择其他参考录音，使用新的名称保存，保留原 WAV 和准确转录文字。保存示例（路径和文字需替换为实际内容）：

```powershell
$cli = './breeze/runtime/v0.1.6/breeze-tts-2-v0.1.6-windows-x64-vulkan/breeze-cli.exe'
$model = './breeze/models/breeze-tts-2-q8_0.gguf'
& $cli $model --ref-audio 'reference.wav' --ref-text '录音中实际说出的文字' --voices-dir './breeze/voices' --save-voice other
./env/python.exe breeze_voices.py --voice other
```

试听后再更新默认名称和对应 SHA-256，不覆盖当前音色文件。

旧 39 个音频所在的两个输出目录已由用户手动删除。新试听会重新创建 `breeze/output/` 子目录；以后可清理试听结果，但保留 `breeze/voices`、`breeze/references`、模型和运行环境。

## 试听文档自动更新

默认音色的生成完成后，单句和批量脚本都会自动刷新 [语音试听合集](../../语音试听合集.md)。合集只收录完整生成、音频存在且音色身份与默认设置一致的结果，最新批次在前，最多列十批。文字设计实验不列入当前默认音色合集。

删除试听后可运行 `./env/python.exe breeze_catalog.py` 刷新，已删除文件的链接会撤下。未设置默认音色时保留手动维护的候选文档。

## 应用调用

Node 应用可复用本地 [语音调用接口](../../voice-api.md)。已完成排队、取消、超时和失败恢复测试，并通过真实模型生成一条 4.08 秒语音；音色身份符合默认设置，无削波。当前只生成并返回文件路径，聊天发送尚未接入。
