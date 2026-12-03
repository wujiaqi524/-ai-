"""Publish a concise local Markdown-only singing audition list."""
import json
from pathlib import Path
from urllib.parse import quote

from singing_convert import reference_voice
from soulx_audition import ENGINE, digest, conditioning_reference


def main():
    app = ENGINE.parent
    status = json.loads((ENGINE / 'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    reference, voice = reference_voice()
    expected_voice = {'id': voice['id'], 'referenceSha256': voice['referenceSha256']}
    reconstruction=None
    self_reconstruction=None
    self_reconstruction_file=ENGINE/'singing/soulx/audit/self-reconstruction/latest.json'
    if self_reconstruction_file.is_file():
        self_reconstruction=json.loads(self_reconstruction_file.read_text(encoding='utf-8'))
        if self_reconstruction.get('complete')is not True or self_reconstruction.get('purpose')!='diagnostic-only-not-A-audition' or self_reconstruction.get('AReferenceSha256')!=voice['referenceSha256']:
            raise ValueError('Invalid isolated singing reconstruction control')
        for file_key,sha_key in [('reference','referenceSha256'),('vocoderRoundtrip','vocoderRoundtripSha256'),('audio','audioSha256')]:
            if digest(self_reconstruction[file_key])!=self_reconstruction[sha_key]:raise ValueError('Self reconstruction control audio changed')
    reconstruction_file=ENGINE/'singing/soulx/audit/vocoder-roundtrip/latest.json'
    if reconstruction_file.is_file():
        reconstruction=json.loads(reconstruction_file.read_text(encoding='utf-8'))
        if reconstruction.get('complete')is not True or reconstruction.get('lockedAReferenceSha256')!=voice['referenceSha256']:
            raise ValueError('Incomplete reconstruction audit or changed A')
        for pair in reconstruction['reports']:
            for file_key,sha_key in [('source','sourceSha256'),('input','inputSha256'),('roundtrip','roundtripSha256')]:
                if digest(pair[file_key])!=pair[sha_key]:raise ValueError('Reconstruction audit audio changed')

    def link(file):
        path = Path(file).resolve(strict=True)
        if not path.is_relative_to(app.resolve()):
            raise ValueError('Audition file outside application workspace')
        return quote(path.relative_to(app).as_posix(), safe='/')

    rows = []
    baseline = status['scoreRhythmComparison']['result']
    candidate = status['scoreStabilityComparison']['result']
    expression = status.get('scoreExpressionComparison', {}).get('result')
    dynamics = status.get('phraseDynamicsComparison', {}).get('result')
    withdrawn = [name for name, result in [('6B',expression),('6C',dynamics)] if result and result.get('singingReview') == 'rejected']
    if expression and expression.get('singingReview') == 'rejected':
        expression = None
    if dynamics and dynamics.get('singingReview') == 'rejected':
        dynamics = None
    legato = status.get('scoreLegatoComparison', {}).get('result')
    aligned = status.get('scoreAlignmentComparison', {}).get('result')
    pitch_candidate = status.get('scorePitchComparison', {}).get('result')
    slur_candidate = status.get('scoreSlurComparison', {}).get('result')
    slur_not_helpful=status.get('scoreSlurComparison',{}).get('auditoryReview')=='no-perceptible-improvement'
    melody_candidate=status.get('scoreMelodyComparison',{}).get('result')
    quality_candidate=status.get('scoreQualityComparison',{}).get('result')
    cleanup_candidate=status.get('scoreCleanupComparison',{}).get('result')
    cleanup_unrecommended=status.get('scoreCleanupComparison',{}).get('recommendationEligible') is False
    if cleanup_unrecommended:
        cleanup_candidate=None
    precision_candidate=status.get('scorePrecisionComparison',{}).get('result')
    song_candidate=status.get('scoreSongReferenceComparison',{}).get('result')
    song_voicing=status.get('scoreSongVoicingComparison',{}).get('result')
    song_phrasing=status.get('scoreSongPhrasingComparison',{}).get('result')
    local_rhythm=status.get('scoreSongLocalRhythmComparison',{}).get('result')
    chat_reference=status.get('scoreChatReferenceComparison',{}).get('result')
    local_articulation=status.get('scoreLocalArticulationComparison',{}).get('result')
    # The raw whole-phrase resynthesis is diagnostic only. Publish after local packaging.
    if local_articulation and not local_articulation.get('localDelivery'):
        local_articulation=None
    if local_articulation:
        if not chat_reference or local_articulation.get('complete')is not True:
            raise ValueError('Local articulation trial needs completed 7E baseline')
        for key in ('savedVoice','reference','conditioningReferenceSha256','lyrics','durationSeconds','seed','steps','cfg','control','precision','modelSha256'):
            if local_articulation.get(key)!=chat_reference.get(key):
                raise ValueError('Local articulation changed '+key)
        if digest(local_articulation['audio'])!=local_articulation['audioSha256']:
            raise ValueError('Local articulation audio changed')
        for result in (chat_reference,local_articulation):
            for name,sha in result['inputHashes'].items():
                if digest(Path(result['inputSnapshot'])/name)!=sha:
                    raise ValueError('Local articulation inputs changed')
        if local_articulation['inputHashes']['prompt.json']!=chat_reference['inputHashes']['prompt.json']:
            raise ValueError('Local articulation changed reference annotations')
        from soulx_local_articulation_prepare import repair_local_boundaries
        old_target=json.loads((Path(chat_reference['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        new_target=json.loads((Path(local_articulation['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        if new_target!=repair_local_boundaries(old_target)[0]:
            raise ValueError('Local articulation changed more than the selected timing')
        local_delivery=local_articulation.get('localDelivery')
        if not local_delivery or local_delivery['baselineAudioSha256']!=chat_reference['audioSha256'] or local_delivery['sourceGeneratedAudioSha256']!=local_articulation['audioSha256']:
            raise ValueError('Local articulation delivery source changed')
        if digest(local_delivery['audio'])!=local_delivery['audioSha256']:
            raise ValueError('Local articulation delivered audio changed')
        for clip in local_delivery['clips']:
            if digest(clip['audio'])!=clip['sha256']:
                raise ValueError('Local articulation excerpt changed')
    chat_route_paused=status.get('scoreChatReferenceComparison',{}).get('routePaused')is True
    style_edit=None
    withdrawn_style_edit=None
    style_edit_file=ENGINE/'singing/ace/style-edit/latest.json'
    if style_edit_file.is_file():
        record=json.loads(style_edit_file.read_text(encoding='utf-8'))
        if record.get('auditoryReview')=='user-reported-stuttering':
            withdrawn_style_edit=record
        if (record.get('complete')is True and record.get('recommendationEligible')is True
                and not record.get('routePaused') and record.get('auditoryReview', 'pending')=='pending'):
            if not chat_reference or record.get('sourceSha256')!=chat_reference['audioSha256']or record.get('sourceSavedVoice')!=expected_voice:raise ValueError('Style edit source identity changed')
            for field,sha in [('source','sourceSha256'),('reference','referenceSha256'),('audio','audioSha256')]:
                if digest(record[field])!=record[sha]:raise ValueError('Style edit audio changed')
            if digest(Path(record['resultFile']).parent/'request.json')!=record['requestSha256']:raise ValueError('Style edit request changed')
            style_edit=record
    items = [('5B · 基准', baseline, '用户反馈：还可以'), ('6 · 原版', candidate,
             '节奏、气口和语气停顿不足' if candidate.get('singingReview') == 'needs-improvement' else '待试听')]
    if expression:
        for key in ('savedVoice', 'seed', 'steps', 'cfg', 'modelSha256', 'lyrics', 'durationSeconds'):
            if expression.get(key) != candidate.get(key):
                raise ValueError('Phrasing comparison changed ' + key)
        if expression.get('experiment', {}).get('baselineAudioSha256') != candidate['audioSha256']:
            raise ValueError('Phrasing baseline changed')
        items.append(('6B · 句内停顿与收尾对照', expression, '待试听'))
    if dynamics:
        if not expression or dynamics.get('sourceSha256') != expression['audioSha256']:
            raise ValueError('Dynamics comparison changed source')
        items.append(('6C · 句内轻重与渐收对照', dynamics, '待试听'))
    if legato:
        for key in ('savedVoice','seed','steps','cfg','modelSha256','lyrics','durationSeconds'):
            if legato.get(key) != candidate.get(key):
                raise ValueError('Legato comparison changed ' + key)
        if legato.get('experiment',{}).get('baselineAudioSha256') != candidate['audioSha256']:
            raise ValueError('Legato baseline changed')
        items.append(('6D · 两句连贯演唱对照', legato, '待试听'))
    if aligned:
        if not legato or aligned.get('experiment',{}).get('baselineAudioSha256') != legato['audioSha256']:
            raise ValueError('Alignment comparison baseline changed')
        for key in ('savedVoice','seed','steps','cfg','modelSha256','lyrics','durationSeconds'):
            if aligned.get(key) != legato.get(key):
                raise ValueError('Alignment comparison changed ' + key)
        if aligned['inputHashes']['target.json'] != legato['inputHashes']['target.json']:
            raise ValueError('Alignment comparison changed target score')
        items.append(('6E · 参考字音与停顿重新对齐', aligned, '待试听'))
    if pitch_candidate:
        if not aligned or pitch_candidate.get('experiment',{}).get('baselineAudioSha256') != aligned['audioSha256']:
            raise ValueError('Reference pitch baseline changed')
        for key in ('savedVoice','seed','steps','cfg','modelSha256','lyrics','durationSeconds'):
            if pitch_candidate.get(key) != aligned.get(key):
                raise ValueError('Pitch comparison changed '+key)
        if pitch_candidate['inputHashes']['target.json'] != aligned['inputHashes']['target.json']:
            raise ValueError('Pitch comparison changed target score')
        items.append(('6F · 参考音高标注对照', pitch_candidate, '待试听'))
    if slur_candidate:
        if not pitch_candidate or slur_candidate.get('experiment',{}).get('baselineAudioSha256')!=pitch_candidate['audioSha256']:
            raise ValueError('Slur baseline changed')
        for key in ('savedVoice','seed','steps','cfg','modelSha256','lyrics','durationSeconds'):
            if slur_candidate.get(key)!=pitch_candidate.get(key):
                raise ValueError('Slur comparison changed '+key)
        if slur_candidate['inputHashes']['prompt.json']!=pitch_candidate['inputHashes']['prompt.json']:
            raise ValueError('Slur comparison changed reference annotation')
        items.append(('6G · 句尾同音连音对照',slur_candidate,'用户反馈：差别不大或仍很人机；路线暂停' if slur_not_helpful else '待试听'))
    if melody_candidate:
        if not pitch_candidate or melody_candidate.get('experiment',{}).get('baselineAudioSha256')!=pitch_candidate['audioSha256']:
            raise ValueError('Melody comparison baseline changed')
        for key in ('savedVoice','seed','steps','cfg','modelSha256','lyrics','durationSeconds'):
            if melody_candidate.get(key)!=pitch_candidate.get(key):
                raise ValueError('Melody comparison changed '+key)
        if melody_candidate.get('control')!='melody':
            raise ValueError('Melody comparison is not using melody control')
        melody_review='待试听'
        check_file=ENGINE/'singing/soulx/audit/melody-content-check/results.json'
        if check_file.is_file():
            check=json.loads(check_file.read_text(encoding='utf-8'))
            current=next((r for r in check['reports'] if r['label']=='6H' and r['audioSha256']==melody_candidate['audioSha256']),None)
            if current and current['characterEditDistance']:
                melody_review='待试听；自动识别有字音差异，需核对'
        if melody_candidate.get('singingReview')=='acceptable-direction-needs-cleanup':
            melody_review='用户认可唱法方向；声音瑕疵待清理'
        items.append(('6H · 连续音高模式对照',melody_candidate,melody_review))
    if quality_candidate:
        if not melody_candidate or quality_candidate.get('experiment',{}).get('baselineAudioSha256')!=melody_candidate['audioSha256']:
            raise ValueError('Quality comparison baseline changed')
        for key in ('savedVoice','seed','cfg','modelSha256','lyrics','durationSeconds','control'):
            if quality_candidate.get(key)!=melody_candidate.get(key):
                raise ValueError('Quality comparison changed '+key)
        for name in ('prompt.json','target.json'):
            if quality_candidate['inputHashes'][name]!=melody_candidate['inputHashes'][name]:
                raise ValueError('Quality comparison changed '+name)
        items.append(('6H2 · 50步合成细节对照',quality_candidate,'用户反馈：仍不干净；停止增加步数' if quality_candidate.get('singingReview')=='needs-improvement' else '待试听'))
    if cleanup_candidate:
        if not melody_candidate or cleanup_candidate.get('sourceSha256')!=melody_candidate['audioSha256']:
            raise ValueError('Cleanup comparison source changed')
        if cleanup_candidate.get('durationSeconds')!=melody_candidate['durationSeconds']:
            raise ValueError('Cleanup changed duration')
        items.append(('6H3 · 温和高频清理对照',cleanup_candidate,'待试听'))
    if precision_candidate:
        if not melody_candidate or precision_candidate.get('experiment',{}).get('baselineAudioSha256')!=melody_candidate['audioSha256']:
            raise ValueError('Precision comparison baseline changed')
        for key in ('savedVoice','seed','steps','cfg','modelSha256','lyrics','durationSeconds','control'):
            if precision_candidate.get(key)!=melody_candidate.get(key):
                raise ValueError('Precision comparison changed '+key)
        for name in ('prompt.json','target.json'):
            if precision_candidate['inputHashes'][name]!=melody_candidate['inputHashes'][name]:
                raise ValueError('Precision comparison changed '+name)
        if precision_candidate.get('precision')!='float32' or precision_candidate.get('autocastEnabled') is not False:
            raise ValueError('Expected full-precision comparison')
        items.append(('6H4 · 全精度合成对照',precision_candidate,'待试听'))
    if song_candidate:
        song_request=json.loads((Path(song_candidate['inputSnapshot'])/'request.json').read_text(encoding='utf-8'))
        song_source=song_request['songReference']
        if song_source['song']['id']!='003MASv802hpJ7' or song_candidate.get('control')!='melody':
            raise ValueError('Wrong song reference or control mode')
        if song_candidate['inputHashes']['prompt.json']!=melody_candidate['inputHashes']['prompt.json']:
            raise ValueError('Song trial changed A reference annotations')
        for name,checksum in song_candidate['inputHashes'].items():
            if digest(Path(song_candidate['inputSnapshot'])/name)!=checksum:
                raise ValueError('Song input snapshot changed')
        if digest(song_source['excerpt'])!=song_source['excerptSha256']:
            raise ValueError('Song reference excerpt changed')
        song_review='待试听：断句、A声线与金属/电音感'
        report_file=ENGINE/'singing/soulx/audit/song-content-check/results.json'
        if report_file.is_file():
            report=json.loads(report_file.read_text(encoding='utf-8'))
            current=next((r for r in report['reports'] if r['label']=='7A' and r['audioSha256']==song_candidate['audioSha256']),None)
            if current and current['characterEditDistance']:
                song_review='待试听；自动转写有字音差异，需核对咬字'
        if song_candidate.get('singingReview')=='acceptable-for-further-testing-needs-naturalness':
            song_review='用户反馈：还可以，但仍怪、不像真人唱的'
        items.insert(0,('7A · 我们俩 · A声线清唱',song_candidate,song_review))
    if song_voicing:
        if not song_candidate or song_voicing.get('experiment',{}).get('baselineAudioSha256')!=song_candidate['audioSha256']:
            raise ValueError('Song voicing baseline changed')
        for key in ('savedVoice','seed','steps','cfg','precision','modelSha256','lyrics','durationSeconds','control'):
            if song_voicing.get(key)!=song_candidate.get(key):
                raise ValueError('Song voicing changed '+key)
        if song_voicing['inputHashes']['prompt.json']!=song_candidate['inputHashes']['prompt.json']:
            raise ValueError('Song voicing changed A reference')
        for name,sha in song_voicing['inputHashes'].items():
            if digest(Path(song_voicing['inputSnapshot'])/name)!=sha:
                raise ValueError('Song voicing input snapshot changed')
        original=json.loads((Path(song_candidate['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        revised=json.loads((Path(song_voicing['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        if {k:v for k,v in original.items() if k!='f0'}!={k:v for k,v in revised.items() if k!='f0'}:
            raise ValueError('Song voicing changed timing or lyrics')
        items.insert(1,('7B · 我们俩 · 气声处音高对照',song_voicing,'待试听；仅处理局部可疑音高'))
    if song_phrasing:
        if not song_candidate or song_phrasing.get('experiment',{}).get('baselineAudioSha256')!=song_candidate['audioSha256']:
            raise ValueError('Song phrasing baseline changed')
        for key in ('savedVoice','seed','steps','cfg','precision','modelSha256','lyrics','durationSeconds','control'):
            if song_phrasing.get(key)!=song_candidate.get(key):raise ValueError('Song phrasing changed '+key)
        if song_phrasing['inputHashes']['prompt.json']!=song_candidate['inputHashes']['prompt.json']:raise ValueError('Song phrasing changed A reference')
        for name,sha in song_phrasing['inputHashes'].items():
            if digest(Path(song_phrasing['inputSnapshot'])/name)!=sha:raise ValueError('Song phrasing inputs changed')
        old=json.loads((Path(song_candidate['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        new=json.loads((Path(song_phrasing['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        if old['f0']!=new['f0']:raise ValueError('Song phrasing changed continuous F0')
        def syllables(meta):
            return [(t,p,n,k)for t,p,n,k in zip(meta['text'].split(),meta['phoneme'].split(),meta['note_pitch'].split(),meta['note_type'].split())if t!='<SP>']
        if syllables(old)!=syllables(new):raise ValueError('Song phrasing changed sung syllables or note labels')
        phrasing_review='待试听：连贯、气口与咬字'
        report_file=ENGINE/'singing/soulx/audit/song-phrasing-content-check/results.json'
        if report_file.is_file():
            report=json.loads(report_file.read_text(encoding='utf-8'))
            current=next((r for r in report['reports'] if r['label']=='7C' and r['audioSha256']==song_phrasing['audioSha256']),None)
            if current and current['characterEditDistance']:
                phrasing_review='待试听；自动转写有较多差异，重点核对咬字'
        if song_phrasing.get('singingReview')=='partial-breath-improvement-rhythm-and-timbre-needs-work':
            phrasing_review='用户反馈：气口好一点；不太敢节奏不对、音色仍人机'
        items.insert(1,('7C · 我们俩 · 乐句与字头对齐',song_phrasing,phrasing_review))
    if local_rhythm:
        if not song_phrasing or local_rhythm.get('experiment',{}).get('baselineAudioSha256')!=song_phrasing['audioSha256']:raise ValueError('Local rhythm baseline changed')
        for key in ('savedVoice','seed','steps','cfg','precision','modelSha256','lyrics','durationSeconds','control'):
            if local_rhythm.get(key)!=song_phrasing.get(key):raise ValueError('Local rhythm changed '+key)
        if local_rhythm['inputHashes']['prompt.json']!=song_phrasing['inputHashes']['prompt.json']:raise ValueError('Local rhythm changed A reference')
        for name,sha in local_rhythm['inputHashes'].items():
            if digest(Path(local_rhythm['inputSnapshot'])/name)!=sha:raise ValueError('Local rhythm inputs changed')
        old=json.loads((Path(song_phrasing['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        new=json.loads((Path(local_rhythm['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
        if {k:v for k,v in old.items()if k!='duration'}!={k:v for k,v in new.items()if k!='duration'}:raise ValueError('Local rhythm changed other target fields')
        items.insert(2,('7D · 我们俩 · 不太敢节奏对照',local_rhythm,'待试听；音色人机感尚未解决'))
    if chat_reference:
        if not local_rhythm or chat_reference.get('experiment',{}).get('baselineAudioSha256')!=local_rhythm['audioSha256']:raise ValueError('Chat reference baseline changed')
        for key in ('savedVoice','seed','steps','cfg','precision','modelSha256','lyrics','durationSeconds','control'):
            if chat_reference.get(key)!=local_rhythm.get(key):raise ValueError('Chat reference changed '+key)
        if chat_reference['inputHashes']['target.json']!=local_rhythm['inputHashes']['target.json']:raise ValueError('Chat reference changed target song')
        for name,sha in chat_reference['inputHashes'].items():
            if digest(Path(chat_reference['inputSnapshot'])/name)!=sha:raise ValueError('Chat reference snapshot changed')
        chat_request=json.loads((Path(chat_reference['inputSnapshot'])/'request.json').read_text(encoding='utf-8'))
        chosen=conditioning_reference(chat_request,reference,voice)
        if chosen!=Path(chat_reference['reference']).resolve() or digest(chosen)!=chat_reference['conditioningReferenceSha256']:raise ValueError('Chat conditioning waveform changed')
        chat_review='用户反馈：声线像A，唱法仍太正式；参考替换路线暂停'if chat_route_paused else'待试听：是否少些正式唱腔、是否仍为A'
        items.insert(3,('7E · 我们俩 · 日常A参考对照',chat_reference,chat_review))
    for label, result, review in items:
        if result.get('complete') is not True or result.get('savedVoice') != expected_voice or digest(result['audio']) != result['audioSha256']:
            raise ValueError('Incomplete audition, changed audio or mismatched A voice')
        lyrics = result['lyrics'].replace('|', '\\|').replace('\n', ' ')
        rows.append(f'| [{label}]({link(result["audio"])}) | {lyrics} | {result["durationSeconds"]:.1f}秒 | {review} |')
    for key in ('savedVoice', 'seed', 'steps', 'cfg', 'modelSha256'):
        if candidate[key] != baseline[key]:
            raise ValueError('Phrase stability comparison changed ' + key)
    display_rows=rows
    historical_rows=[]
    if slur_candidate:
        active_labels=('5B','6H','6H4') if precision_candidate else ('5B','6H','6H3') if cleanup_candidate else ('5B','6H','6H2') if quality_candidate else ('5B','6F','6H') if melody_candidate else ('5B','6F','6G')
        if song_candidate:
            active_labels=('7D','7E') if chat_reference else ('7C','7D') if local_rhythm else ('7A','7C') if song_phrasing else ('7A','7B') if song_voicing else ('7A','6H')
        display_rows=[row for (label,_,_),row in zip(items,rows) if label.split(' · ')[0] in active_labels]
        historical_rows=[row for (label,_,_),row in zip(items,rows) if label.split(' · ')[0] not in active_labels]
    tail_review=ENGINE/'singing/soulx/audit/slur-review/results.json'
    if style_edit:
        display_rows=[row for(label,_,_),row in zip(items,rows)if label.split(' · ')[0]=='7E']
        display_rows.append(f'| [{style_edit["label"]} · 唱法编辑试验，声线待核对]({link(style_edit["audio"])}) | {chat_reference["lyrics"]} | {style_edit["seconds"]:.1f}秒 | 待试听：是否更随口、是否仍像A |')
        historical_rows=[row for(label,_,_),row in zip(items,rows)if label.split(' · ')[0]!='7E']
    if local_articulation:
        clips=local_delivery['clips']
        local_accepted=local_delivery.get('articulationReview')=='accepted-by-user'
        display_rows=[f'| [7E · 全段对照]({link(chat_reference["audio"])}) | {chat_reference["lyrics"]} | {chat_reference["durationSeconds"]:.2f}秒 | 原对照，声线认可、唱法仍正式 |',
                      f'| [9A · 局部修正后全段]({link(local_delivery["audio"])}) | {local_articulation["lyrics"]} | {local_delivery["seconds"]:.2f}秒 | '+('用户反馈：可以；局部咬字修正获认可'if local_accepted else'局部修正待试听')+' |']
        historical_rows=[row for(label,_,_),row in zip(items,rows)if label.split(' · ')[0]!='7E']
    tail_links=[]
    if slur_candidate and not slur_not_helpful and not melody_candidate and tail_review.is_file():
        tails=json.loads(tail_review.read_text(encoding='utf-8'))
        source_hashes={'6F':pitch_candidate['audioSha256'],'6G':slur_candidate['audioSha256']}
        for record in tails['reports']:
            if record['sourceSha256']!=source_hashes.get(record['label']) or digest(record['excerpt'])!=record['excerptSha256']:
                raise ValueError('Tail review source or excerpt changed')
            tail_links.append(f'[{record["label"]}句尾 · {record["excerptSeconds"]:.1f}秒]({link(record["excerpt"])})')
    lines = ['# 唱歌试听', '', '中文清唱，无伴奏。直接点击音频名称播放。', '',
             '**目标：像女朋友平时在身边放松地唱给你听，保留A日常说话的声线。** [查看唱法目标与验收重点](voice-engine/singing/日常陪伴唱法目标.md)。这是目标，不代表当前版本已经实现。', '',
             *(['**咬字修正说明：** 9A沿用7E的A参考，把这句附近错位的字音起点重新对齐，再只替换4.08–6.12秒这一句；其他部分与7E逐采样一致。按“太短了”的反馈，下面改为12.52秒全段试听，方便判断整句连贯性。', '',
                '[查看“第一张”排查与短段对照](voice-engine/singing/第一张咬字排查.md)', '']if local_articulation else []),
             *(['**声线参照：7E声线像A，但唱法仍太正式。** 保留这段声线方向，暂停继续替换说话参考；正式唱腔仍需独立解决。', '']if chat_route_paused else []),
             *(['**8B已撤下：你反馈“一卡一卡”。** 歌词和平均音高粗检没有发现这类问题，不能代替连贯度试听。7E仅保留为声线参照，唱法仍待改善。', '',
                '[查看8B卡顿排查及下一步](voice-engine/singing/唱法编辑路线与检查结果.md)', '']if withdrawn_style_edit else []),
             *(['**这次比较7E → '+style_edit['label']+'：尝试直接编辑唱法。** 以你认可声线的7E同时作音频输入与音色参考，使用已有另一引擎，明确要求轻松、口语化、克制的随口唱。未更换正式A配置，也没有随机生成另一首歌。', '',
                '第一版8A的歌词检查严重偏离，已撤下。8B加强原音频结构保留后，歌词与音高粗检可交付试听；这些检查不能证明更自然或声线一定保持。没有再经过原歌声生成器，以免重新带回原唱腔。', '',
                '8B已提取人声，没有混回伴奏；分离处理仍可能留下瑕疵。重点听“是不是没那么端着唱、是否仍为A”，而不是只听有没有变轻、变暗或变干净。参考输入保留A不等于编辑后的声线必然通过。', '',
                '[查看唱法编辑路线与检查结果](voice-engine/singing/唱法编辑路线与检查结果.md)', '']if style_edit else []),
             *([f'**这次比较7D → 7E：目标是接近日常说话的发声，少些端着唱的感觉。** 7E只换成此前获认可的同A日常聊天录音作参考，目标歌词、节奏、音高及推理参数不变。先听[本轮日常A说话参考]({link(chat_reference["reference"])})，再听下面的清唱。', '',
                '当前歌声模型没有“随口唱”的独立文字开关；本次用声音参考检验能否带出更放松的发声。参考仍是合成说话录音，字音对齐自动估计，不保证唱腔一定改变。正式A配置未改，但成品声线仍需核对，跑偏就撤回。没有调低音量、加气声滤波或改变旋律来冒充放松。', '',
                '你反馈上一轮三步诊断听不出区别，已记录，未当成每一环都通过。现在重点听：是否更像A随口唱、字是否清楚、声线有没有变。', ''] if chat_reference and not chat_route_paused else []),
             *([f'**本轮补充模型能力排查：** [原曲人声 → 声音还原 → 歌声生成 · 三步试听（非A）]({link(self_reconstruction["document"])})。只用于定位人机感，不能替代A声线成品；7D及既有反馈未改。', ''] if self_reconstruction and not chat_reference else []),
             *([f'[声音还原环节 · A说话与原曲人声的两组对照]({link(reconstruction["document"])})。未据技术结果排除声码器问题。', ''] if reconstruction and not chat_reference else []),
             '[真人演唱八点参考与下一步计划](voice-engine/singing/真人演唱参考与执行清单.md)', '',
             f'[先听 A 的说话参考]({link(reference)})', '',
             *(['**这次比较7C → 7D，重点听“不太敢”。** 你反馈7C气口好一点，但这三个字节奏不对、音色仍人机。7D保留其他气口，只重分“不、太、敢”及相邻“亲”的字头时间。', '',
                '7C把“太”挤到0.10秒；7D根据原人声的能量和送气线索，将“太”恢复到0.34秒，并缩短“不”拖占的时段。该局部声学估计仍需试听确认，不要求模仿原唱咬字。', '',
                '歌词、连续音高、A参考和推理参数保持不变，无伴奏、滤波或额外吸气音效。此版只验证节奏，音色的人机感仍未解决；其他输入不变也不保证重新合成后的其余声音逐样本相同。', ''] if local_rhythm and not chat_reference else []),
             *(['**这次比较7A → 7C：《我们俩》同一段，约12.5秒，无伴奏。** 7A保留原始时序；7C结合五个乐句的声学证据，只调整句首字头和前面的休止，重点避免把字分到气声上。', '',
                '定位参考了人声的稳定发声位置和粗略歌词时间戳，给不同字头保留起音余量。必要时重分句首两个字，其余字音边界和句尾保持原样。字头余量仍是启发式设置，未经人工听觉核准，不能保证正确。', '',
                '保持7A的连续音高、歌词与音符标签、A参考和推理设置不变，没有叠加7B的音高修改、吸气音效或音量包络。重点听词有没有连起来、句首是否赶字、换气是否顺，以及A声线和金属感。7B仍待反馈，不因本轮继续就判定失败。', ''] if song_phrasing and not local_rhythm else []),
             *(['**这次比较7A → 7B，同一段《我们俩》，均约12.5秒、无伴奏。** 7A获反馈“还可以，但仍怪、不像真人唱的”，保留作基准。', '',
                '7B只修改15个可疑音高帧，共0.30秒：它们接近原曲线的突兀跳变，另一种测法判断更接近气声/无声。将这些位置从有音高改为无音高，其余音高数值、歌词时序、A参考及推理设置都不变，没有整段平滑或后期滤波。', '',
                '两种测法不一致不能证明原来测错，这只是局部假设验证。重点比较字头、短促颤抖和尾音有没有顺一些，以及是否损伤咬字或A声线；不预先认定更像真人。', ''] if song_voicing and not song_phrasing else []),
             *(['**这次先听7A：《我们俩》开头约12.5秒，A声线清唱，无伴奏。** 按你确认的郭顶《微微》专辑版本寻找音源，使用项目已有QQ音乐账号取得同名同专辑录音；未逐样本确认它与汽水音乐的母带完全相同。', '',
                '从实际人声提取旋律和逐字时序，再用固定A参考与明确歌词重新合成。没有把原唱声音用于身份参考，也没有混回伴奏；没有添加吸气音效或滤波。自动标注可能仍有错误，音高条件也会带入部分原唱的滑音和颤音。', '',
                '重点听：断句和节奏是否顺、字是否清楚、声线是否保持A、金属感/电音感/颤抖是否仍明显。6H仅作既有声线与唱法参考，两段旋律不同，不能据此单独归因音质变化。', '',
                '[原曲试听 · 郭顶《我们俩》](https://www.douyin.com/qishui/song/7631943856258566161) · [本轮方案与记录](voice-engine/singing/我们俩参考试听方案.md)', ''] if song_candidate and not song_voicing else []),
             *(['**先集中听句尾：** '+' → '.join(tail_links), '',
                '这两段截取自相同位置，保留原音量与PCM样本；不是新的合成版本。听完再用下表完整音频判断整体。', ''] if tail_links else []),
             '| 音频 | 歌词 | 时长 | 状态 |', '| --- | --- | --- | --- |', *display_rows, '',
             *(['**本轮比较6H→6H4的金属感、电音感或颤抖。** 6H4保持原6H的32步、曲线、时序、A参考及参数，仅改为FP32全精度推理，并关闭自动半精度和TF32。没有滤波降噪。', '',
                '这只是检验数值精度是否影响瑕疵，不认定FP16是原因，也不保证更干净。听瑕疵是否减少，以及唱法和A声线有没有变差。', ''] if precision_candidate and not song_candidate else []),
             *(['6H3高频滤波已撤下推荐：它未对准用户明确的金属/电音/颤抖问题；没有将这解释为用户试听否决6H3。', ''] if cleanup_unrecommended else []),
             *(['**本轮只比较6H→6H3。** 6H2增加步数后仍不干净，已停止该方向。6H3直接使用原6H音频，只轻压高频，最大2.5分贝；平均音量尽量匹配，唱法、音高、时长不变。', '',
                '这是一份“减少尖锐/沙粒感”的温和滤波候选，不是已确认的噪声修复。高频气息与辅音也可能被削弱，不能只听是否更暗；请同时听字头、气息和A声线。若无改善或变闷，就撤回。', ''] if cleanup_candidate else []),
             *(['**本轮比较6H→6H2的声音干净程度。** 6H唱法方向已获初步认可，6H2保持同一参考、曲线、时序和参数，只把采样步数从32改为50。没有降噪、均衡或音色后期。', '',
                '6H没有削波，句间底噪很低；瑕疵来源尚未查明，增加步数只是检验合成细节，不能保证更干净。听沙粒感/毛刺是否减少，同时字头、气息和A声线有没有变差。', ''] if quality_candidate and not cleanup_candidate and not precision_candidate else []),
             *(['**历史反馈：6F/6G“差别不大或仍很人机”。** 句尾连音未显示明确收益，停止扩展该路线；6F不视为自然度通过。' +
                ('6H后续获用户认可唱法方向，现重点检查声音干净度。' if melody_candidate and melody_candidate.get('singingReview')=='acceptable-direction-needs-cleanup' else '6H是独立试验，仍待试听且需核对“晚安”咬字。'), ''] if slur_not_helpful else []),
             *(['**最新比较6F→6H。** 6F按离散音符唱；6H从6F提取连续音高，并带着明确歌词重新合成。保持同一A录音、歌词时序、休止、seed和模型参数。', '',
                '没有使用周杰伦原唱。6H只取6F的F0曲线，不把6F音频送入换声链路；不是真人唱法参考，也无法补出6F本身没有的表达，可能继承音高提取误差。', '',
                '重点听连贯性、音符过渡和A声线；这是控制模式对照，不是已确认的人机味修复。',''] if melody_candidate and not quality_candidate else []),
             *(['**本轮只比较6F→6G的最后一个“呀”。** 6G把原0.85秒“呀”改为0.55秒歌词音符＋0.30秒同音高延续音符，显式使用模型的连音条件。', '',
                '歌词仍是一个“呀”，总字长和目标音高轨迹不变，不加停顿或音量后期。听它是否更连贯、有没有又起一次字头；其他部分的随机声学变化不能全归因于句尾。', '',
                '这是输入连音条件的诊断，不代表模型一定能唱自然或保持A；新版本仍待试听。',''] if slur_candidate and not slur_not_helpful and not melody_candidate else []),
             *(['**最新先听6E→6F。** 目标旋律、字长、停顿、A录音和模型参数均不变，6F只替换参考录音的音高标注。', '',
                '新标注按同一段参考音频测量，仍是自动候选，不能当作准确答案。听声线是否更稳定、机械感是否减少；若无改善，不继续堆参数。', ''] if pitch_candidate and not slur_candidate else []),
             *(['**这次先听6D，再听6E。** 同一A录音、同一谱子、相同参数；6E只调整参考录音的字音时间与停顿标注。', '',
                '旧参考标注有字音挤在一起、静音分给相邻字的问题。6E逐字重新对齐，并用低能量区间辅助标出7处停顿。新标注仍是自动估计，未人工听觉核准；不保证人机味已经改善。', ''] if aligned and not slur_candidate else []),
             *(['已撤下'+ '、'.join(withdrawn)+'：用户反馈太死板、人机味重、断句怪。文件保留排查，不再推荐。',''] if withdrawn else []),
             *(['**本轮比较6号与6D。** 分句为“抬头看看星光亮 / 轻轻说声晚安呀”，每句连续唱，只在完整句子之间留停顿。', '',
                '保持同一A参考、原歌词和音高，仅调整字长与句间停顿；没有使用6C的音量包络。这只是纠正断句，尚未确认自然度改善。', ''] if legato and not slur_candidate else []),
             *(['**本轮先比较6B与6C。** 6C在同一份6B音频上加入温和的起句、推进与句尾渐收，平均音量尽量匹配。音高、时长和停顿不变。', '',
                '这是音量层次的后期对照，尚未改变声带发声、真实呼吸或情绪；并不保证听起来更自然。', ''] if dynamics else []),
             *([] if legato else [('本轮比较6号与6B：同一句歌词、同一A参考和音高，只调整字长与句内停顿，总长仍8秒。' if expression else
              '建议先听5B，再听6号。6号沿用5B的音高、字长与停顿方式，使用同一A参考和生成参数，只换了原创歌词。'), '']),
             *(['6B分句：**抬头看看 / 星光亮 // 轻轻说声 / 晚安呀**。句内短停，句间稍长，句尾拉开收住。', '',
                '这次改变的是谱子时值与休止，不是加吸气音效；尚未实现独立的轻重、情绪或气息控制，不能保证模型会唱出自然呼吸。', ''] if expression else []),
             '重点听三件事：字是否清楚、是否仍有人机味、声音是否还是A。5B的认可不自动代表6号通过。', '',
             ('下一步：先确认“不太敢”的节奏；音色另按模型发声与A歌声参考条件排查，不能把时序修订当作音色修复。' if local_rhythm else '下一步：先听7A/7C的字头、连读和乐句气口。若仍全程一个劲或像播报，转查模型的发声表达及A歌声参考条件；不靠随机走音、重复吸气或规则颤音补效果。' if song_phrasing else '下一步：先比较7A/7B；若局部修订无明显收益则撤回该候选，再核对逐字时序与原曲乐句边界，随后评估模型发声局限，不继续磨平整段音高。' if song_voicing else '下一步：先试听7A的断句、A声线及金属/电音/颤抖；按具体问题复查目标时序或音高，不先扩成长曲。' if song_candidate else '下一步：先判断分句是否更自然；若节奏改善但语气和气息仍平，再检查参考标注及模型支持的表达控制，避免靠加空白或吸气音效冒充自然演唱。'), '',
             *(['## 历史对照', '', '| 音频 | 歌词 | 时长 | 状态 |','| --- | --- | --- | --- |',*historical_rows,''] if historical_rows else []),
             '[查看历史排查记录](voice-engine/singing/diagnostics/分步试听.md)', '']
    lines.extend(['[查看自然演唱实施方案与进度](voice-engine/singing/自然演唱实施方案-20261102.md)', '',
                  ('已完成参考自动重对齐候选并生成6E，下一步试听判断；不叠加气口或力度后期效果。' if aligned else
                   '当前先复核A参考的自动字音标注，再做标注对照；暂不继续叠加气口或力度后期效果。'), ''])
    content_report = ENGINE/'singing/soulx/audit/content-check/歌词检查.md'
    if content_report.is_file():
        lines.extend(['[查看成品歌词检查](voice-engine/singing/soulx/audit/content-check/歌词检查.md)', '',
                      '自动转写仅用于排查错漏字，不代表自然度、气口或A音色已通过。', ''])
    if (ENGINE/'singing/soulx/audit/slur-content-check/歌词检查.md').is_file():
        lines.extend(['[查看6F/6G歌词检查](voice-engine/singing/soulx/audit/slur-content-check/歌词检查.md)', '',
                      '转写可能将重复字头合并，不能仅凭识别正确就认定连音没有重起音；最终仍需听句尾。', ''])
    assessment=ENGINE/'singing/表达能力与A素材评估-20261102.md'
    if assessment.is_file():
        lines.extend(['[查看表达能力与A素材评估](voice-engine/singing/表达能力与A素材评估-20261102.md)', '',
                      ('7E声线获认可但唱法太正式；停止参考替换路线，正式A配置未改。'if chat_route_paused else
                       '最新目标为接近日常A说话的发声；7E参考条件候选待试听，正式A配置未改。' if chat_reference else
                       '7C气口稍改善，但局部节奏不对且音色仍人机；7D局部节奏候选待试听。' if local_rhythm else
                       '7C气口稍改善，但“不太敢”节奏不对、音色仍人机。' if song_phrasing and song_phrasing.get('singingReview')=='partial-breath-improvement-rhythm-and-timbre-needs-work' else
                       '7A反馈还可以但仍不像真人；7C为字音时序对照，7B局部音高对照也仍待反馈。' if song_phrasing else
                       '6H唱法方向获认可；7A反馈还可以但仍不像真人，7B局部音高对照待试听。' if song_voicing else
                       '6H唱法方向获认可；7A反馈还可以但仍不像真人，自然度尚未通过。' if song_candidate and song_candidate.get('singingReview')=='acceptable-for-further-testing-needs-naturalness' else
                       '6H唱法方向获认可，音质瑕疵待处理；7A为指定歌曲的新试听，尚未通过听感验收。' if song_candidate else
                       '6H唱法方向获认可，声音瑕疵仍待处理。' if melody_candidate and melody_candidate.get('singingReview')=='acceptable-direction-needs-cleanup' else
                       '已生成6H连续音高模式对照，当前6F/6H均待试听。' if melody_candidate else
                       '已生成6G连音对照，当前6F/6G均待试听，不叠加休止或音量效果。' if slur_candidate else '下一项先验证模型已有的连音条件；当前6E/6F仍待试听，不再叠加休止或音量效果。'), ''])
    if (ENGINE/'singing/soulx/audit/melody-content-check/歌词检查.md').is_file():
        lines.extend(['[查看6F/6H歌词检查](voice-engine/singing/soulx/audit/melody-content-check/歌词检查.md)', '',
                      '转写不评价旋律是否自然、气口或音色是否保持A。', ''])
    if (ENGINE/'singing/soulx/audit/quality-content-check/歌词检查.md').is_file():
        lines.extend(['[查看6H/6H2歌词检查](voice-engine/singing/soulx/audit/quality-content-check/歌词检查.md)', '',
                      '文字识别不是声音干净度评分。', ''])
    if tail_links:
        lines.extend(['[查看句尾集中对照与技术检查](voice-engine/singing/soulx/audit/slur-review/句尾集中对照.md)', '',
                      '边界附近未检测到达到本次阈值的连续低能量段，但这不证明没有重起字头或机械感。', ''])
    if song_candidate and (ENGINE/'singing/soulx/audit/song-content-check/歌词检查.md').is_file():
        lines.extend(['[查看7A歌词检查](voice-engine/singing/soulx/audit/song-content-check/歌词检查.md)', '',
                      '自动识别只检查错漏字线索；断句、声音干净度和A声线仍以试听为准。', ''])
    if song_voicing and (ENGINE/'singing/soulx/audit/song-voicing-content-check/歌词检查.md').is_file():
        lines.extend(['[查看7B歌词检查](voice-engine/singing/soulx/audit/song-voicing-content-check/歌词检查.md)', '',
                      '本轮只改局部清浊音条件，不能据此认为整体表情、气口或字音已通过。', ''])
    if song_phrasing and (ENGINE/'singing/soulx/audit/song-phrasing-content-check/歌词检查.md').is_file():
        lines.extend(['[查看7C歌词检查](voice-engine/singing/soulx/audit/song-phrasing-content-check/歌词检查.md)', '',
                      '自动转写只帮助排查错漏字，不评价乐句表达和A声线。', ''])
    if local_rhythm and (ENGINE/'singing/soulx/audit/song-local-rhythm-content-check/歌词检查.md').is_file():
        lines.extend(['[查看7D歌词检查](voice-engine/singing/soulx/audit/song-local-rhythm-content-check/歌词检查.md)', '',
                      '节奏与音色验收仍以实际试听为准。', ''])
    if chat_reference:
        lines=[('下一步：先听7D/7E是否少些正式唱腔、仍像A。若无明显收益或声线跑偏，停止这条参考替换路线，再评估支持自然发声表达的方案，不继续堆微调版本。' if line.startswith('下一步：')else line)for line in lines]
        if chat_route_paused:
            lines=[('下一步：保留7E获认可的声线方向，验证现有音频的显式唱法编辑；不生成随机新歌，候选仍要检查旋律、歌词和声线。'if line.startswith('下一步：')else line)for line in lines]
        lines.extend(['[查看7E歌词检查](voice-engine/singing/soulx/audit/chat-reference-content-check/歌词检查.md)', ''] if (ENGINE/'singing/soulx/audit/chat-reference-content-check/歌词检查.md').is_file()else [])
        lines.extend(['历史诊断反馈：三步对照听不出区别，未视为每一步自然度通过。', '',
            '[保留三步诊断记录（非A）](歌声模型自重建排查.md) · [保留声音还原对照](声音还原环节排查.md)', ''])
    if style_edit:
        lines=[('下一步：先比较7E/8B是否减轻正式唱腔、仍像A，并核对咬字与气口；若只改变音质或声线跑偏，就撤回，不把“文件通过检查”当作唱法已改善。'if line.startswith('下一步：')else line)for line in lines]
    if withdrawn_style_edit:
        lines=[('下一步：先定位8B卡顿在生成原音还是人声分离环节，再决定是否修复；不以拉伸、平滑滤波或重复添加气口掩盖问题。保留A声线，连贯度确认后再验证随口唱法。'if line.startswith('下一步：')else line)for line in lines]
    if local_articulation:
        lines=[('下一步：先听9A的“第一张”是否清楚、衔接自然，特别留意是否又变成逐字咬字。局部修正通过后，再继续排查生成还原环节和正式唱腔。8B仍撤下。'if line.startswith('下一步：')else line)for line in lines]
        if local_accepted:
            lines.insert(4,'**最新反馈：9A“可以”。** 保留这次局部咬字修正，作为后续基础；整体自然度与正式唱腔仍需改善。\n')
            lines=[('下一步：保留9A已认可的局部咬字修正，继续排查编码还原与生成环节的卡顿，再改善正式唱腔。8B仍撤下。'if line.startswith('下一步：')else line)for line in lines]
    vae_file=ENGINE/'singing/ace/audit/vae-roundtrip/latest.json'
    if local_articulation and vae_file.is_file():
        vae=json.loads(vae_file.read_text(encoding='utf-8'))
        sources={r['label']:r['sourceSha256']for r in vae.get('reports',[])}
        if (vae.get('complete')is True and vae.get('styleGenerationUsed')is False
                and sources=={'7E':chat_reference['audioSha256'],'9A':local_delivery['audioSha256']}):
            for report in vae['reports']:
                for field,sha in [('source','sourceSha256'),('control','controlSha256'),('audio','audioSha256')]:
                    if digest(report[field])!=report[sha]:raise ValueError('VAE comparison changed')
            lines.insert(5,'**编码还原对照：** [A/B · 各12.52秒全段试听](voice-engine/singing/编码还原与卡顿排查.md)。保留9A已认可的修正，这组对照用于判断整句是否发抖、断续。\n')
            lines=[('下一步：先比较编码还原A/B是否新增发抖；若无新增，再对照旧8B定位生成编辑环节。保留9A已认可的局部咬字，8B仍撤下。'if line.startswith('下一步：')else line)for line in lines]
    breath_file=ENGINE/'singing/soulx/audit/phrase-breath/latest.json'
    if local_articulation and breath_file.is_file():
        breath=json.loads(breath_file.read_text(encoding='utf-8'))
        if breath.get('auditoryReview')=='user-rejected-unnatural-breaths':
            lines.insert(4,'**最新反馈：9B气口“不自然”，已撤下。** 保留9A已认可的咬字修正，暂停独立气息片段拼接。下一轮先验证整句收声、呼吸和起音的配合能力，再制作新试听。\n\n[9B撤回原因与后续方向](voice-engine/singing/气口试听与实现说明.md)\n')
            lines=[('下一步：保留9A，先核实整句收声、换气、起音能否联合生成；当前路线缺少显式呼吸控制，暂停拼接气声试投。'if line.startswith('下一步：')else line)for line in lines]
        if (breath.get('stage')=='awaiting-listening' and breath.get('auditoryReview')=='pending'
                and breath.get('baseline',{}).get('audioSha256')==local_delivery['audioSha256']):
            if digest(breath['audio'])!=breath['audioSha256'] or breath['savedVoice']['id']!=expected_voice['id']:
                raise ValueError('Phrase breath trial source or output changed')
            for event in breath['selectedEvents']:
                if digest(event['source'])!=event['sourceSha256']:
                    raise ValueError('Phrase breath event changed')
            lines.insert(4,f'**最新反馈：“没有气口”。本轮听[9B · 乐句气口试放 · 完整12.52秒]({link(breath["audio"])})，对照[9A · 原版 · 完整12.52秒]({link(local_delivery["audio"])})。** 在“左边”之后和最后一句之前各试放一处同A生成事件中的气息片段，唱声及已认可的咬字修正保留；尚待核对是否像自然换气。\n\n[气口位置与实现说明](voice-engine/singing/气口试听与实现说明.md)\n')
            lines=[('下一步：先判断9B两处气口是否听得见、自然接上，是否像吸气而非杂音或喘息。保留9A原版，气口试放未代表整体唱腔已通过。'if line.startswith('下一步：')else line)for line in lines]
    document = app / '唱歌试听.md'
    temporary = document.with_suffix('.md.tmp')
    temporary.write_text('\n'.join(lines), encoding='utf-8')
    temporary.replace(document)
    print(json.dumps({'complete': True, 'document': str(document)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
