"""Build a local audition index from completed runs of the default saved voice."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
from urllib.parse import quote

from breeze_setup import ROOT

CATALOG = ROOT.parent.parent / "语音试听合集.md"
LABELS = {"chat": "日常聊天", "playful": "轻松打趣", "caring": "温柔关心"}


def cell(value):
    return str(value).replace("\n", " ").replace("\r", " ").replace("|", "\\|").replace("[", "\\[").replace("]", "\\]").replace("<", "&lt;").replace(">", "&gt;")


def update_catalog(root=ROOT, catalog=CATALOG):
    root, catalog = Path(root).resolve(), Path(catalog).resolve()
    selection = json.loads((root / "voice-selection.json").read_text(encoding="utf-8"))
    try:
        chat_enabled = json.loads((root.parent.parent / "voice-chat-settings.json").read_text(encoding="utf-8")).get("enabled") is True
    except (OSError, ValueError, AttributeError):
        chat_enabled = False
    try:
        speech_approved = json.loads((root.parent.parent / "voice-profile.json").read_text(encoding="utf-8")).get("reviews", {}).get("speech", {}).get("status") == "approved"
    except (OSError, ValueError, AttributeError):
        speech_approved = False
    identity = {"id": selection.get("defaultVoice"), "sha256": selection.get("defaultVoiceSha256")}
    if not all(identity.values()):
        return False  # Keep the manually curated candidate index until a default is chosen.
    groups = []
    for summary_file in (root / "output").glob("*/summary.json"):
        if not summary_file.resolve().is_relative_to((root / "output").resolve()):
            continue
        try:
            summary = json.loads(summary_file.read_text(encoding="utf-8"))
            runs = summary.get("runs", [])
            if not summary.get("complete") or not runs or len(runs) != summary.get("expectedRuns"):
                continue
            rows = []
            for index, run in enumerate(runs, 1):
                if run.get("voiceMode") != "saved-reference" or run.get("savedVoice") != identity:
                    break
                audio = Path(run["audio"]).resolve()
                if not audio.is_relative_to(summary_file.parent.resolve()) or not audio.is_file() or audio.suffix.lower() != ".wav":
                    break
                link = quote(audio.relative_to(catalog.parent).as_posix(), safe="/")
                label = cell(run.get("auditionLabel") or LABELS.get(run.get("delivery"), f"一致性试听 {index}"))
                rows.append(f"| [{label}]({link}) | {cell(run['text'])} | {float(run['durationSeconds']):.2f} 秒 |")
            else:
                groups.append((summary_file.stat().st_mtime_ns, summary_file.parent.name, rows, cell(runs[0]['text'])))
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            continue  # A missing or malformed old result must not break the usable index.
    groups.sort(reverse=True)
    lines = ["# 语音试听合集", ""]
    if groups:
        newest = datetime.fromtimestamp(groups[0][0] / 1e9, timezone(timedelta(hours=8)))
        lines.extend([f"**最新说话试听生成时间：{newest:%Y-%m-%d %H:%M:%S}（北京时间）**", "",
                      f"**最近新增：{groups[0][3]}**", "",
                      f"当前收录 {sum(len(group[2]) for group in groups[:10])} 段说话试听；其他实验见下方。点击名称即可跳转到音频。", ""])
    lines.extend(["本文件由已完成的生成记录自动更新。只列出当前默认音色的试听；未完成、缺失或其他音色的结果不列入。", "",
             f"默认音色：`{cell(identity['id'])}`。日常聊天、轻松打趣和温柔关心均复用同一声音。", "",
             "当前说话审核：已通过；新增内容仍需核对听感。" if speech_approved else "**当前说话审核：待你确认。正在试听你选择的方案，本轮样音不会自动启用。**", ""])
    if not groups:
        lines.extend(["当前没有可用的完整试听结果。请先生成，再重新打开本文档。", ""])
    for index, (stamp, _, rows, _) in enumerate(groups[:10]):
        generated = datetime.fromtimestamp(stamp / 1e9, timezone(timedelta(hours=8)))
        lines.extend([f"## {'最新试听' if index == 0 else '此前试听'} · {generated:%m-%d %H:%M}", "",
                      "| 试听 | 内容 | 时长 |", "| --- | --- | --- |", *rows, ""])
    reference = root / "references" / identity["id"] / "reference.wav"
    if reference.is_file() and reference.resolve().is_relative_to(root / "references"):
        link = quote(reference.resolve().relative_to(catalog.parent).as_posix(), safe="/")
        lines.extend([f"[原始参考声音]({link})", ""])
    lines.extend(["[固定音色使用说明](voice-engine/breeze/FIXED-VOICE.md) · [网上风格参考](voice-engine/breeze/REFERENCE-CANDIDATES.md)", "",
                  "在 voice-engine 目录生成自定义文本：", "", "```powershell",
                  './env/python.exe breeze_preview.py --text "你回来啦，今天过得怎么样？"',
                  './env/python.exe breeze_preview.py --delivery caring --text "累了就先休息会儿，我陪你。"',
                  "./env/python.exe breeze_voices.py --suite delivery", "```", "",
                  "旧的 39 个音频所在输出目录已由用户手动删除。以后可清理 output 内的试听，保留 breeze/voices 和 breeze/references，以及模型和运行环境。", "",
                  "## 当前功能进度", "",
                  "按用户要求先固定一个音色：说话自然度审核 → 正常语音回复 → 同音色唱歌及审核 → 最后才做换音色。演唱单独审核，未审核的内容不发送。", "",
                  "已完成固定音色、本地生成排队、取消、超时，以及手动私聊语音回复代码接入。", "",
                  f"**当前手动语音回复：{'已开启' if chat_enabled else '关闭'}。** 真实 QQ 发送和播放仍需验收，不能只凭开关判断已发送成功。", "",
                  '当前先在本地听最新样音并给出审核结果。通过并重新启用后，再在 QQ 私聊里发“用语音回复我”检查实际播放。', "",
                  "自然度调音和新试听复用当前固定音色，每轮由用户确认是否通过。使用与开关说明见 [语音接口说明](voice-api.md)。", ""])
    preparation_file = root.parent / 'singing' / 'preparation-status.json'
    if preparation_file.is_file():
        try:
            preparation = json.loads(preparation_file.read_text(encoding='utf-8'))
            labels = {'download-and-verify': '模型正在下载与校验', 'load-check': '模型正在做本地加载检查',
                      'load-verified': '模型已通过加载检查，完整歌词演唱尚未完成', 'failed': '模型准备未完成，需查看错误日志'}
            label = labels.get(preparation.get('stage'), '模型准备中')
            lines.extend(['## 唱歌准备进度', '', f'**{label}。模型就绪不代表演唱审核通过。**', '',
                          '下载校验完成后自动接着检查加载；这不代表演唱已经通过审核。', '',
                          '[自动点歌方案](voice-engine/singing/自动点歌方案.md) · [准备状态](voice-engine/singing/preparation-status.json) · [下载与加载日志](voice-engine/singing/cache/preparation.log)', ''])
        except (OSError, ValueError, AttributeError):
            pass
    conversion_file = root.parent / 'singing' / 'conversion-status.json'
    if conversion_file.is_file():
        try:
            conversion = json.loads(conversion_file.read_text(encoding='utf-8'))
            audio = Path(conversion['audio']).resolve()
            singing_output = (root.parent / 'singing' / 'output').resolve()
            if conversion.get('complete') and conversion.get('technicalTest') is True and audio.is_file() and audio.is_relative_to(singing_output):
                link = quote(audio.relative_to(catalog.parent).as_posix(), safe='/')
                lines.extend(['## 歌声转换引擎技术测试（非演唱）', '',
                              f"[播放技术测试：转换后的短语音]({link})（{float(conversion['durationSeconds']):.2f} 秒）", '',
                              '输入是我们自己生成的问候短句，用来检查转换引擎能否正常输出。它不是《安静》，也不是唱歌审核样音；不会替换当前说话音色或自动发送。', ''])
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            pass
    pipeline_file = root.parent / 'singing' / 'pipeline-status.json'
    if pipeline_file.is_file():
        try:
            pipeline = json.loads(pipeline_file.read_text(encoding='utf-8'))
            audio = Path(pipeline['audio']).resolve()
            singing_output = (root.parent / 'singing' / 'output').resolve()
            if pipeline.get('complete') and pipeline.get('technicalTest') is True and audio.is_file() and audio.is_relative_to(singing_output):
                link = quote(audio.relative_to(catalog.parent).as_posix(), safe='/')
                lines.extend(['## 分离、转换和混音全流程测试（非演唱）', '',
                              f"[播放6秒全流程技术测试]({link})", '',
                              '自有问候语音加简单合成伴奏，经过人声分离、A参考音色转换再混音。该测试只验证处理流程，不是《安静》或真实演唱样音，尚未进行唱歌听感审核。', ''])
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            pass
    sections_file = root.parent / 'singing' / 'section-status.json'
    if sections_file.is_file():
        try:
            sections = json.loads(sections_file.read_text(encoding='utf-8'))
            if sections.get('technicalTest') is True and sections.get('syntheticTestPassed') is True:
                lines.extend(['## 副歌候选定位进度', '',
                              '已用自有合成音频验证：能推荐预先设置的两个重复旋律片段。结果仅为候选，主歌或间奏同样可能重复；真实歌曲副歌尚未确认。', '',
                              '[查看定位测试记录](voice-engine/singing/section-status.json)', ''])
        except (OSError, ValueError, AttributeError):
            pass
    account_file = root.parent / 'singing' / 'account-status.json'
    if account_file.is_file():
        try:
            account = json.loads(account_file.read_text(encoding='utf-8'))
            configured = account.get('localLoginConfigured') is True
            lines.extend(['## QQ音乐曲源接入', '',
                          '本地登录状态已保存；程序可复用该账号查询曲源，不需要每首手动找文件。' if configured else '正在等待官方网页登录，本地账号尚未配置完成。', '',
                          '会员权益与每首音源实际可用范围仍以平台返回及后续验证为准；账号接入不代表演唱已生成。', '',
                          '[查看账号接入状态（不含凭据）](voice-engine/singing/account-status.json)', ''])
        except (OSError, ValueError, AttributeError):
            pass
    melody_file = root.parent / 'singing' / 'original-melody-status.json'
    if melody_file.is_file():
        try:
            melody = json.loads(melody_file.read_text(encoding='utf-8'))
            audio = Path(melody['audio']).resolve()
            profile = json.loads((root.parent.parent / 'voice-profile.json').read_text(encoding='utf-8'))
            identity = melody.get('conversion', {}).get('savedVoice', {})
            if melody.get('singingReview') == 'rejected':
                lines[2:2] = ['**此前的单元音唱歌实验未通过，已撤下并停用。**', '',
                              'A的说话音色保持不变。当前没有通过审核的唱歌声音，不会自动发送演唱。', '']
            if (melody.get('singingReview') != 'rejected' and melody.get('complete') and melody.get('sourceType') == 'self-generated-original-melody' and audio.is_file()
                    and audio.is_relative_to((root.parent / 'singing' / 'output').resolve())
                    and identity.get('id') == profile.get('voice', {}).get('id')
                    and identity.get('referenceSha256') == profile.get('voice', {}).get('referenceSha256')):
                link = quote(audio.relative_to(catalog.parent).as_posix(), safe='/')
                lines[2:2] = ['**新增待审核：A音色原创无歌词旋律实验**', '',
                              f"[点此播放新旋律试听，{float(melody['durationSeconds']):.2f} 秒]({link})", '',
                              '这段用于审核声线和长音自然度，不是完整歌词演唱。你确认通过前不会发送。', '']
                lines.extend(['## 待审核：A音色原创无歌词旋律（实验）', '',
                              f"[播放原创旋律试听]({link})（{float(melody['durationSeconds']):.2f} 秒）", '',
                              '先将A的单个“啊”声按原创音符延长、调音，再经歌声转换并加简单合成伴奏。请听声音像不像A、音高变化和长音是否自然。', '',
                              '这只是无歌词的旋律实验，不代表已经支持完整歌词演唱。当前等待用户审核，不自动发送，不替换说话声音。', ''])
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            pass
    ace_root = root.parent / 'singing' / 'ace'
    try:
        audition = json.loads((ace_root / 'audition-status.json').read_text(encoding='utf-8'))
        if audition.get('singingReview') == 'rejected':
            lines[2:2] = ['**历史20秒演唱试听未通过，已撤下推荐入口。**', '',
                          '当前暂停继续生成同类试听，先按成熟翻唱项目核查制作路线；A的说话音色保持不变。', '',
                          '[查看翻唱方案对比与改正计划](voice-engine/singing/翻唱方案对比与改正.md)', '']
        elif (audition.get('complete') and audition.get('stage') == 'awaiting-review'
              and audition.get('singingReview') == 'pending'):
            audio = Path(audition['audio']).resolve()
            profile = json.loads((root.parent.parent / 'voice-profile.json').read_text(encoding='utf-8'))
            voice = audition.get('result', {}).get('conversion', {}).get('savedVoice', {})
            if (audio.is_file() and audio.is_relative_to((root.parent / 'singing' / 'output').resolve())
                    and voice.get('id') == profile.get('voice', {}).get('id')
                    and voice.get('referenceSha256') == profile.get('voice', {}).get('referenceSha256')):
                link = quote(audio.relative_to(catalog.parent).as_posix(), safe='/')
                lines[2:2] = ['**新增待审核：真实歌词演唱 → A参考音色转换**', '',
                              f'[点击播放新演唱试听]({link})', '',
                              '原创短歌，先生成演唱，再转为A参考声音。声音是否像A、咬字和旋律是否自然，需要你听过判断；不会自动发送。', '',
                              '> ' + cell(audition.get('lyrics', '')), '']
        elif audition.get('stage') == 'failed':
            lines[2:2] = ['**本轮真实演唱试验未完成，尚无新试听成品。**', '',
                          '[查看本轮运行状态](voice-engine/singing/ace/audition-status.json)', '']
        elif audition.get('stage'):
            stage_label = {'lm': '生成音乐编码', 'synthesis': '生成歌词演唱', 'convert-to-A': '转换为A参考声音'}.get(audition['stage'], audition['stage'])
            lines[2:2] = [f"**新演唱试验进行中：{cell(stage_label)}。尚无新试听成品。**", '']
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        try:
            setup = json.loads((ace_root / 'setup-status.json').read_text(encoding='utf-8'))
            lines[2:2] = ['**正在准备真实歌词演唱模型，尚无新试听成品。**', '',
                          f"准备阶段：{cell(setup.get('stage', 'unknown'))}；已校验 {len(setup.get('verified', []))}/4 个模型文件。", '']
        except (OSError, ValueError, TypeError, AttributeError):
            pass
    diagnostic_root = root.parent / 'singing' / 'diagnostics'
    try:
        diagnostic = json.loads((diagnostic_root / 'status.json').read_text(encoding='utf-8'))
        document = Path(diagnostic['comparisonDocument']).resolve()
        if diagnostic.get('stage') == 'withdrawn-language':
            lines[2:2] = ['**后续试听只用中文歌。英文对照已撤下，3B降调版本未通过。**', '',
                          '正在核对中文演唱素材，当前没有新的中文试听；3A及其他版本没有自动通过审核。', '']
        elif (diagnostic.get('complete') and diagnostic.get('recommendationEligible') is not False
                and diagnostic.get('purpose') == 'stage-comparison-not-production-approval'
                and document.is_file() and document.is_relative_to(diagnostic_root.resolve())):
            link = quote(document.relative_to(catalog.parent).as_posix(), safe='/')
            if (diagnostic.get('scoreStabilityComparison', {}).get('result', {}).get('complete')
                    and (catalog.parent / '唱歌试听.md').is_file()):
                title = '**唱歌试听：5B基准与中文清唱对照。**'
                description = '当前版本和反馈见独立试听列表；直接点击WAV，无伴奏。'
                link = quote('唱歌试听.md')
            elif diagnostic.get('scoreRhythmComparison', {}).get('result', {}).get('complete'):
                accepted = diagnostic['scoreRhythmComparison']['result'].get('singingReview') == 'acceptable-for-further-testing'
                title = '**5B清唱：用户反馈“还可以”，作为后续基准。**' if accepted else '**新增5B清唱：调整字长与句间停顿，待试听。**'
                description = ('下一步换一段中文短句验证咬字、自然度和A音色稳定性。' if accepted else '5号反馈仍有人机味；5B仅调整同一句原创词曲的节奏。') + 'A参考和当前参数保留，历史失败版本单列。'
            elif diagnostic.get('scoreSynthesisComparison', {}).get('result', {}).get('complete'):
                title = '**新增5号：按中文字音和音符直接生成的原创清唱，待试听。**'
                description = '先听固定A说话参考，再听5号“晚风轻轻吹过来，今天心情很愉快”。不使用周杰伦原唱作为发音输入，音色与咬字均未验收；历史对照单列。'
            else:
                title = '**中文清唱分步排查：当前没有通过歌声验收的版本。**'
                description = '只听无伴奏人声，咬字自然清楚，音色保持A；具体反馈与版本状态以试听页为准。'
            lines[2:2] = [title, '', f'[打开清唱试听列表]({link})', '', description, '']
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        pass
    catalog.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=catalog.parent, prefix=".voice-index-", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write("\n".join(lines))
        os.replace(temporary, catalog)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return True


def refresh_catalog():
    try:
        update_catalog()
    except (OSError, ValueError, TypeError) as error:
        print(f"试听已生成，但合集更新失败：{error}", flush=True)


if __name__ == "__main__":
    update_catalog()
