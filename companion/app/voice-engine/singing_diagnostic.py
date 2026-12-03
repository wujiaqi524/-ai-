"""Render stage-by-stage listening comparisons from a fixed sourced performance."""
import argparse
import html
import json
import os
from pathlib import Path
from urllib.parse import quote

from model_files import atomic_json
from singing_task import execute

ROOT = Path(__file__).resolve().parent / 'singing' / 'diagnostics'


def check_guidance_comparison(baseline, candidate):
    """Only present a candidate with the same source, voice and non-CFG settings."""
    import math
    if candidate.get('complete') is not True:
        raise ValueError('CFG comparison must be complete')
    for key in ('savedVoice', 'seed', 'steps', 'semitones'):
        if candidate.get(key) != baseline.get(key):
            raise ValueError('CFG comparison changed ' + key)
    for key, default in (('autoF0Adjust', False), ('lengthAdjust', 1.0)):
        if candidate.get(key, default) != baseline.get(key, default):
            raise ValueError('CFG comparison changed ' + key)
    if Path(candidate['source']).resolve() != Path(baseline['source']).resolve():
        raise ValueError('CFG comparison changed source')
    cfg = candidate.get('inferenceCfgRate')
    if type(cfg) not in (int, float) or not math.isfinite(cfg) or not 0 <= cfg <= 1 or cfg == baseline.get('inferenceCfgRate', .7):
        raise ValueError('CFG comparison must change only guidance within 0-1')


def check_cleanup_comparison(source, candidate):
    from singing_task import digest
    if candidate.get('complete') is not True or Path(candidate['source']).resolve() != Path(source).resolve():
        raise ValueError('Cleanup comparison must use the current separated source')
    if digest(source) != candidate.get('sourceSha256') or digest(candidate['audio']) != candidate.get('audioSha256'):
        raise ValueError('Cleanup comparison audio changed')


def check_cleanup_conversion(baseline, candidate, cleaned):
    if candidate.get('complete') is not True or candidate.get('technicalTest', False):
        raise ValueError('Expected a complete singing conversion')
    if Path(candidate['source']).resolve() != Path(cleaned['audio']).resolve():
        raise ValueError('Cleanup conversion must use the cleaned audio')
    for key, default in [('savedVoice', None), ('seed', None), ('steps', None), ('semitones', None),
                         ('inferenceCfgRate', .7), ('autoF0Adjust', False), ('lengthAdjust', 1.)]:
        if candidate.get(key, default) != baseline.get(key, default):
            raise ValueError('Cleanup conversion changed ' + key)


def check_score_synthesis(candidate, voice):
    from singing_task import digest
    if candidate.get('complete') is not True or candidate.get('sourceType') != 'original-lyrics-and-score-direct-SVS-not-voice-conversion':
        raise ValueError('Expected a complete independent original score synthesis')
    if candidate.get('savedVoice') != {'id': voice['id'], 'referenceSha256': voice['referenceSha256']}:
        raise ValueError('Score synthesis changed the locked A voice')
    if digest(candidate['audio']) != candidate.get('audioSha256'):
        raise ValueError('Score synthesis audio changed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--render-only', action='store_true', help='Refresh the listening page without running models again')
    args = parser.parse_args()
    source = json.loads((ROOT / 'source.json').read_text(encoding='utf-8'))
    excerpt_seconds = float(source.get('excerptSeconds', 14))
    excerpt_start = float(source.get('excerptStartSeconds', 12))
    excerpt_range = f'{excerpt_start:g}–{excerpt_start + excerpt_seconds:g}秒'
    status = ROOT / 'status.json'
    preferences_file = ROOT.parent / 'audition-preferences.json'
    preferences = json.loads(preferences_file.read_text(encoding='utf-8')) if preferences_file.is_file() else {}
    markdown_only = preferences.get('auditionFormat', 'markdown') == 'markdown'
    if preferences.get('language') == 'zh-CN' and source.get('language') not in ('zh', 'zh-CN', 'cmn'):
        previous = json.loads(status.read_text(encoding='utf-8')) if status.is_file() else {}
        notice = '按你的要求，后续只用中文歌试听。英文对照已撤下；3B降调版未通过。中文演唱素材仍在核对，当前没有新的中文试听。'
        (ROOT / '分步试听.md').write_text('# 唱歌分步排查\n\n' + notice + '\n', encoding='utf-8')
        if markdown_only:
            (ROOT / '分步试听.html').unlink(missing_ok=True)
        else:
            (ROOT / '分步试听.html').write_text('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>中文唱歌试听</title><h1>中文唱歌试听</h1><p>' + html.escape(notice) + '</p></html>', encoding='utf-8')
        atomic_json(status, {**previous, 'stage': 'withdrawn-language', 'recommendationEligible': False,
                    'requestedLanguage': 'zh-CN', 'sourceLanguage': source.get('language', 'unknown'),
                    'languageFeedback': '用户要求不要用英文歌；撤下英文入口，后续仅用中文演唱', 'qqConnected': False})
        from breeze_catalog import update_catalog
        update_catalog()
        print('English diagnostic withdrawn; Chinese source not yet ready', flush=True)
        return
    previous = json.loads(status.read_text(encoding='utf-8')) if args.render_only else {}
    if not args.render_only:
        atomic_json(status, {'complete': False, 'stage': 'processing', 'auditoryReview': 'pending'})
    try:
        if args.render_only:
            if previous.get('complete') is not True:
                raise ValueError('No complete diagnostic to render')
            result = previous['result']
        else:
            result = execute(Path(source['excerpt']), seconds=excerpt_seconds, steps=30, timeout=900)
        tracks = [
            ('1. 原始演唱片段', source['excerpt'], '先判断真实演唱的歌词和旋律是否清楚。这是原演唱者，不是A。'),
            ('2. 分离后的人声', result['separation']['vocals'], '和原始片段比较：分轨是否造成漏字、杂音或明显失真。尚未单独去混响、分离和声。'),
            ('3A. 保持原唱音高的换声', result['conversion']['audio'], '和上一步比较：是否在换声时变怪，以及听起来像不像A。相同参考文件不保证音色相同。'),
            ('4. 原调最终混音', result['audio'], '使用3A干声。和干声比较：伴奏是否盖住人声，或掩盖了换声问题。'),
        ]
        vocals_only = preferences.get('accompaniment') is False
        criteria = '咬字自然清楚即可，不要求模仿原唱；优先保持固定A音色，高音和长音也不要变成另一个声音。'
        if preferences.get('sourceArticulationAccepted') is False:
            criteria += ' 当前原唱的咬字不符合要求，去混响和换声没有解决这个问题；暂停沿这段素材继续生成近似版本。'
        if vocals_only:
            tracks = [tracks[1], tracks[2]]
        feedback = previous.get('userFeedback', {})
        if feedback.get('conversionAccepted') is False:
            label, filename, description = tracks[-1] if vocals_only else tracks[2]
            entry = (label + '（未通过，问题对照）', filename,
                     '用户反馈：声音有点怪。保留供定位问题，不作为合格演唱。' + description)
            tracks[-1 if vocals_only else 2] = entry
        comparison = previous.get('rangeComparison')
        range_rejected = bool(comparison and comparison.get('result', {}).get('singingReview') == 'rejected')
        review_notice = ('3B（降低8个半音）已按你的反馈标记为未通过，撤下播放入口。3A及其他对照仍待判断，不能据此认为已通过。'
                         if range_rejected else '')
        if comparison and not range_rejected:
            alternative = comparison['result']
            shift = alternative.get('semitones')
            if (alternative.get('complete') is not True or type(shift) is not int or not -12 <= shift <= 12
                    or alternative.get('seed') != result['conversion'].get('seed')
                    or alternative.get('savedVoice') != result['conversion']['savedVoice']
                    or Path(alternative['source']).resolve() != Path(result['separation']['vocals']).resolve()):
                raise ValueError('Range comparison must use the same source and voice')
            tracks.insert(3, (f'3B. 同一干声变调{shift:+d}个半音的换声对照', alternative['audio'],
                             '仅改变音域，检查是否更接近A；不是已确认的修复。此版本没有混入原调伴奏，避免调性不一致。'))
        guidance_comparison = previous.get('guidanceComparison')
        locked_reference = None
        if guidance_comparison:
            candidate = guidance_comparison['result']
            check_guidance_comparison(result['conversion'], candidate)
            guidance_review = ('略有改善，仍需改进' if guidance_comparison.get('auditoryReview') == 'needs-improvement' else '待试听')
            tracks.append((f'3C. 降低条件引导的清唱对照（{guidance_review}）', candidate['audio'],
                           '保持同一段人声、A参考、音高、30步与种子42；仅将联合条件引导从0.7降为'
                           f'{candidate["inferenceCfgRate"]:g}。听怪异感是否减轻、是否仍像A；这不是专用音色锁定开关，不保证改善。'))
            from singing_convert import reference_voice
            locked_reference, locked_voice = reference_voice()
            if candidate['savedVoice'] != {'id': locked_voice['id'], 'referenceSha256': locked_voice['referenceSha256']}:
                raise ValueError('Comparison no longer matches the locked A reference')
            tracks.insert(0, ('A. 固定音色说话参考（不是演唱）', str(locked_reference),
                              '先记住A的声线，再听3A和3C。说话与唱歌音高不同，判断重点是声音身份和自然度。'))
        cleanup_comparison = previous.get('cleanupComparison')
        if cleanup_comparison:
            cleaned = cleanup_comparison['result']
            check_cleanup_comparison(result['separation']['vocals'], cleaned)
            position = next(index for index, track in enumerate(tracks) if track[0].startswith('2.')) + 1
            cleanup_review = '未听出明显改善，仅留排查' if cleanup_comparison.get('auditoryReview') == 'no-perceptible-improvement' else '输入对照，待试听'
            tracks.insert(position, (f'2B. 温和去混响人声（{cleanup_review}）', cleaned['audio'],
                                    '仍是原演唱者，不是A。和2号比较：尾音与空间残留是否减少，字头、长音有没有被削坏。'
                                    '这是去混响模型，不代表已经单独剔除所有和声。先确认清理没有损伤人声，再用于换声。'))
            if cleanup_candidate := cleanup_comparison.get('conversion'):
                baseline = guidance_comparison['result'] if guidance_comparison else result['conversion']
                check_cleanup_conversion(baseline, cleanup_candidate, cleaned)
                from singing_task import digest
                if digest(cleanup_candidate['audio']) != cleanup_comparison.get('conversionAudioSha256'):
                    raise ValueError('Cleanup conversion audio changed')
                conversion_review = '仍怪异，未通过' if cleanup_candidate.get('singingReview') == 'needs-improvement' else '诊断小样，待试听'
                tracks.append((f'3D. 去混响后换声清唱（{conversion_review}）', cleanup_candidate['audio'],
                               '和3C比较：保持同一A参考、原调、30步、种子42和引导强度0.3，仅换成2B清理后的输入。'
                               '先听2与2B有没有损伤，再听3C与3D是否更自然、仍像A。清理尚未获认可，本小样不代表已采用该处理。'))
        score_comparison = previous.get('scoreSynthesisComparison')
        if score_comparison:
            from singing_convert import reference_voice
            locked_reference, locked_voice = reference_voice()
            score_result = score_comparison['result']
            check_score_synthesis(score_result, locked_voice)
            if not any(track[0].startswith('A.') for track in tracks):
                tracks.insert(0, ('A. 固定音色说话参考（不是演唱）', str(locked_reference), '先记住A的声线，再听新清唱。'))
            score_review = '仍有人机味，需要改进' if score_result.get('singingReview') == 'needs-improvement' else '原创清唱，待试听'
            tracks.insert(1, (f'5. 按字音和音符直接演唱（{score_review}）', score_result['audio'],
                             '歌词：' + score_result['lyrics'] + ' 本项目原创词曲，不是《安静》。'
                             '使用同一A参考，未经过原唱换声链路。分别听字是否清楚、声线是否仍像A。'
                             '说话参考的时间/音高标注为自动估计，未人工核实；生成成功不代表音色已经保持。'))
        rhythm_comparison = previous.get('scoreRhythmComparison')
        if rhythm_comparison and score_comparison:
            rhythm = rhythm_comparison['result']
            check_score_synthesis(rhythm, locked_voice)
            if rhythm.get('experiment', {}).get('baselineAudioSha256') != score_result.get('audioSha256'):
                raise ValueError('Rhythm comparison baseline changed')
            for key in ('savedVoice', 'seed', 'steps', 'cfg', 'pitchShift', 'autoShift', 'durationSeconds', 'lyrics', 'modelSha256'):
                if rhythm.get(key) != score_result.get(key):
                    raise ValueError('Rhythm comparison changed ' + key)
            rhythm_review = '初步可接受，后续基准' if rhythm.get('singingReview') == 'acceptable-for-further-testing' else '清唱对照，待试听'
            tracks.insert(2, (f'5B. 调整字长与句间停顿（{rhythm_review}）', rhythm['audio'],
                             '同一句原创歌词、同一A参考与音高，仅改变每字时长和两句之间的停顿，总长仍8秒。'
                             '听齐刷刷的机械节奏是否减轻，以及音色是否仍像A；不代表模型音质问题已解决。'))
        links, cards = [], []
        for label, filename, description in tracks:
            audio = Path(filename).resolve(strict=True)
            if not audio.is_relative_to(ROOT.parent.resolve()) and audio != locked_reference:
                raise ValueError('Diagnostic audio outside singing workspace')
            url = quote(Path(os.path.relpath(audio, ROOT)).as_posix(), safe='/')
            links.append(f'| [{label}]({url}) | {description} |')
            cards.append(f'<section><h2>{html.escape(label)}</h2><p>{html.escape(description)}</p>'
                         f'<audio controls preload="metadata" data-sync="{str(audio != locked_reference and not label.startswith(("5.", "5B."))).lower()}" src="{html.escape(url)}"></audio></section>')
        page = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>唱歌分步排查</title>
<style>body{max-width:780px;margin:32px auto;padding:0 18px;font:17px/1.7 system-ui;background:#f5f7fa;color:#202735}section{background:white;border:1px solid #dce1e8;border-radius:12px;padding:18px;margin:16px 0}h2{font-size:20px;margin:0}audio{width:100%}a{color:#245bb5}p{margin:8px 0}</style>
<h1>同一段演唱，逐步比较</h1><p>这是定位问题的对照页，尚未通过歌声审核。重点听：歌词是否清楚、换声后是否仍像A。</p>
<p>从上往下听：哪一步开始变差，就优先修那一步。</p><label><input type="checkbox" id="sync" checked>切换音轨时尽量保持播放位置</label>'''
        if review_notice:
            page += '<p><strong>' + html.escape(review_notice) + '</strong></p>'
        page += '<p><strong>' + ('只听无伴奏人声。' if vocals_only else '') + html.escape(criteria) + '</strong></p>'
        if score_comparison:
            page = page.replace('同一段演唱，逐步比较', '中文清唱：新路线与历史对照')
            page = page.replace('从上往下听：哪一步开始变差，就优先修那一步。', '本轮先听A参考与5号：字是否自然清楚、声音是否仍像A。5号是独立原创短句，不与历史歌曲同步播放。')
            current = [card for track, card in zip(tracks, cards) if track[0].startswith(('A.', '5.', '5B.'))]
            historical = [card for track, card in zip(tracks, cards) if not track[0].startswith(('A.', '5.', '5B.'))]
            page += ''.join(current) + '<details><summary>历史排查对照（均未通过歌声验收）</summary>' + ''.join(historical) + '</details>'
        else:
            page += ''.join(cards)
        page += f'<p>{"历史片段" if score_comparison else ""}来源：<a href="{html.escape(source["page"])}">{html.escape(source["title"])}</a>；{html.escape(source["author"])}。来源说明：{html.escape(source["license"])}。改动：截取{excerpt_range}、分轨、A参考换声与混音。</p>'
        page += '''<script>let active=null;document.querySelectorAll('audio').forEach(a=>a.addEventListener('play',()=>{if(active&&active!==a){const t=active.currentTime;active.pause();if(active.dataset.sync==='true'&&a.dataset.sync==='true'&&document.getElementById('sync').checked&&Number.isFinite(a.duration))a.currentTime=Math.min(t,Math.max(0,a.duration-.05));}active=a;}));</script></html>'''
        if markdown_only:
            (ROOT / '分步试听.html').unlink(missing_ok=True)
        else:
            (ROOT / '分步试听.html').write_text(page, encoding='utf-8')
        display_links = links
        if score_comparison:
            current_links = [link for track, link in zip(tracks, links) if track[0].startswith(('A.', '5.', '5B.'))]
            history_links = [link for track, link in zip(tracks, links) if not track[0].startswith(('A.', '5.', '5B.'))]
            display_links = [*current_links, '', '**历史排查：以下版本未通过，不是本轮重点。**', '',
                             '| 对照 | 听什么 |', '| --- | --- |', *history_links]
        document = ['# 唱歌分步排查', '', '**本轮是排查对照，不是已通过审核的A演唱。**', '',
                    *([f'**{review_notice}**', ''] if review_notice else []),
                    *(['点击下方音频文件直接试听。', ''] if markdown_only else ['[打开同页对照播放器](分步试听.html)', '']),
                    ('只听无伴奏人声：比较分离人声与换声干声，旧混音与带伴奏原片段不再展示。' if vocals_only else
                     '固定同一段真实演唱，依次判断原声、分轨、换声和混音。从哪一步开始变差，就优先排查哪一步。'), '',
                    criteria, '',
                    *(['本轮听A参考、5号与已有的5B对照。原创词曲直接合成清唱，不使用原唱发音输入。5号已有“人机味”反馈时以版本标签为准；新对照仍待审核。', ''] if score_comparison else []),
                    '| 对照 | 听什么 |', '| --- | --- |', *display_links, '',
                    '咬字：注意字头是否丢失、尾音是否含糊、相邻字是否粘连。音色：和固定A说话参考比较，注意高音、长音是否变成另一个声音。当前没有通过歌声验收的版本，没有自动发送。', '',
                    f'{"历史片段" if score_comparison else ""}来源：[{source["title"]}]({source["page"]})；{source["author"]}。', '',
                    f'来源说明：{source["license"]}。截取原录音{excerpt_range}；分轨与转换为本地诊断改动，不代表原演唱者为A背书。', '']
        document.extend(['', '本轮保持原唱音高，不沿用此前英文片段的音高测量结论。固定参考与随机种子只控制输入，不能证明音色通过。',
                         '', ('此前原调与变调干声使用同一随机种子；3B降调版本现已否决。最终混音使用3A原调干声。'
                              if range_rejected else '原调与变调干声使用同一随机种子。最终混音使用原调干声；变调干声单独试听。') if comparison else ''])
        (ROOT / '分步试听.md').write_text('\n'.join(document), encoding='utf-8')
        atomic_json(status, {'complete': True, 'stage': 'awaiting-diagnostic-feedback',
                    'auditoryReview': 'needs-improvement' if feedback.get('conversionAccepted') is False else 'pending', 'purpose': 'stage-comparison-not-production-approval',
                    'sourceRecord': str(ROOT / 'source.json'), 'result': result,
                    'comparisonDocument': str(ROOT / '分步试听.md'), 'auditionFormat': 'markdown' if markdown_only else 'html',
                    **({'player': str(ROOT / '分步试听.html')} if not markdown_only else {}),
                    'qqConnected': False, **({'rangeComparison': comparison} if comparison else {}),
                    **({'userFeedback': feedback} if feedback else {}),
                    **({'guidanceComparison': guidance_comparison} if guidance_comparison else {}),
                    **({'cleanupComparison': cleanup_comparison} if cleanup_comparison else {}),
                    **({'scoreSynthesisComparison': score_comparison} if score_comparison else {}),
                    **({'scoreRhythmComparison': rhythm_comparison} if rhythm_comparison else {}),
                    **({'scoreStabilityComparison': previous['scoreStabilityComparison']} if 'scoreStabilityComparison' in previous else {}),
                    **({'scoreExpressionComparison': previous['scoreExpressionComparison']} if 'scoreExpressionComparison' in previous else {}),
                    **({'phraseDynamicsComparison': previous['phraseDynamicsComparison']} if 'phraseDynamicsComparison' in previous else {}),
                    **({'scoreLegatoComparison': previous['scoreLegatoComparison']} if 'scoreLegatoComparison' in previous else {}),
                    **({'scoreAlignmentComparison': previous['scoreAlignmentComparison']} if 'scoreAlignmentComparison' in previous else {}),
                    **({'scorePitchComparison': previous['scorePitchComparison']} if 'scorePitchComparison' in previous else {}),
                    **({'scoreSlurComparison': previous['scoreSlurComparison']} if 'scoreSlurComparison' in previous else {}),
                    **({'scoreMelodyComparison': previous['scoreMelodyComparison']} if 'scoreMelodyComparison' in previous else {}),
                    **({'scoreQualityComparison': previous['scoreQualityComparison']} if 'scoreQualityComparison' in previous else {}),
                    **({'scoreCleanupComparison': previous['scoreCleanupComparison']} if 'scoreCleanupComparison' in previous else {}),
                    **({'scorePrecisionComparison': previous['scorePrecisionComparison']} if 'scorePrecisionComparison' in previous else {}),
                    **({'scoreSongReferenceComparison': previous['scoreSongReferenceComparison']} if 'scoreSongReferenceComparison' in previous else {}),
                    **({'scoreSongVoicingComparison': previous['scoreSongVoicingComparison']} if 'scoreSongVoicingComparison' in previous else {}),
                    **({'scoreSongPhrasingComparison': previous['scoreSongPhrasingComparison']} if 'scoreSongPhrasingComparison' in previous else {}),
                    **({'scoreSongLocalRhythmComparison': previous['scoreSongLocalRhythmComparison']} if 'scoreSongLocalRhythmComparison' in previous else {}),
                    **({'scoreChatReferenceComparison': previous['scoreChatReferenceComparison']} if 'scoreChatReferenceComparison' in previous else {}),
                    **({'scoreLocalArticulationComparison': previous['scoreLocalArticulationComparison']} if 'scoreLocalArticulationComparison' in previous else {}),
                    **({'scorePhrasePerformanceComparison': previous['scorePhrasePerformanceComparison']} if 'scorePhrasePerformanceComparison' in previous else {}),
                    **({'scoreTrialHistory': previous['scoreTrialHistory']} if 'scoreTrialHistory' in previous else {}),
                    **{key: previous[key] for key in ('withdrawnRangeComparison', 'previousConversion') if key in previous}})
        from breeze_catalog import update_catalog
        update_catalog()
        print(json.dumps({'complete': True, 'comparison': str(ROOT / '分步试听.md')}, ensure_ascii=False))
    except BaseException as error:
        atomic_json(status, {**previous,'complete': False, 'stage': 'failed', 'error': str(error), 'qqConnected': False})
        raise


if __name__ == '__main__':
    main()
