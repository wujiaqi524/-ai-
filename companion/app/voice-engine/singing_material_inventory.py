"""Inventory usable local A identity material without approving or training on it."""
import json
from pathlib import Path

from model_files import atomic_json
from singing_convert import reference_voice
from soulx_audition import ENGINE,ROOT,digest


def matches_voice(record,voice):
    saved=record.get('savedVoice')
    return (record.get('engine')=='breeze-cpp' and record.get('voiceMode')=='saved-reference'
            and isinstance(saved,dict) and saved.get('id')==voice['id'] and saved.get('sha256')==voice['sha256'])


def main():
    import soundfile as sf
    reference,voice=reference_voice()
    breeze=ENGINE/'breeze'
    provenance=json.loads((reference.parent/'provenance.json').read_text(encoding='utf-8'))
    records=[]; skipped=0
    for file in sorted((breeze/'output').glob('*/*.json')):
        try:
            data=json.loads(file.read_text(encoding='utf-8'))
            if 'runs' in data:
                if not data.get('complete') or len(data['runs'])!=data.get('expectedRuns'):
                    continue
                runs=data['runs']
            else:
                runs=[data]
            for record in runs:
                if not matches_voice(record,voice):
                    continue
                audio=Path(record['audio']).resolve(strict=True)
                if not audio.is_relative_to((breeze/'output').resolve()):
                    skipped+=1; continue
                info=sf.info(audio)
                if not 1<=info.duration<=300 or info.channels not in (1,2):
                    skipped+=1; continue
                records.append({'audio':str(audio),'audioSha256':digest(audio),'seconds':info.duration,
                    'sampleRate':info.samplerate,'text':record.get('text',''),
                    'recordedReview':record.get('auditoryReview','pending'),
                    'record':str(file),'sourceType':'synthesized-speech-not-real-singing',
                    'eligibleForSingingTraining':False,'identityBasis':'matched-generation-metadata-not-independent-listening'})
        except (OSError,ValueError,KeyError,TypeError):
            skipped+=1
    unique={}
    for record in records:
        existing=unique.get(record['audioSha256'])
        if not existing or record['recordedReview'].startswith('approved'):
            unique[record['audioSha256']]=record
    records=list(unique.values())
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    singing=[]
    for key in ('scoreRhythmComparison','scoreStabilityComparison','scoreLegatoComparison','scoreAlignmentComparison','scorePitchComparison'):
        r=status.get(key,{}).get('result',{})
        if not r.get('complete') or not r.get('audio'):
            continue
        file=Path(r['audio']).resolve(strict=True)
        if not file.is_relative_to((ENGINE/'singing').resolve()) or digest(file)!=r.get('audioSha256'):
            raise ValueError('Singing record audio mismatch')
        singing.append({'key':key,'audio':str(file),'audioSha256':r['audioSha256'],'seconds':r['durationSeconds'],
                        'review':r.get('singingReview','pending'),'sourceType':'model-synthesized-singing',
                        'eligibleForSingingTraining':False})
    approved=[x for x in records if x['recordedReview'].startswith('approved')]
    result={'complete':True,'voiceId':voice['id'],'reference':{'audio':str(reference),'sha256':digest(reference),
        'seconds':sf.info(reference).duration,'origin':provenance['source'],'type':'synthetic-speech'},
        'speechCandidates':records,'speechUniqueCount':len(records),'speechSeconds':sum(x['seconds']for x in records),
        'recordedApprovedSpeechCount':len(approved),'recordedApprovedSpeechSeconds':sum(x['seconds']for x in approved),
        'singingExperiments':singing,'verifiedHumanASingingRecordings':0,
        'scope':'Current A reference, identity-matched Breeze output metadata, and active singing diagnostic records only',
        'excludedInvalidOrUnavailable':skipped,'trainingReady':False,
        'reason':'No validated independent A singing dataset in audited scope; synthetic outputs are not new expressive ground truth',
        'filesWereNotCopiedEditedOrUsedForTraining':True}
    folder=ROOT/'audit/materials';folder.mkdir(parents=True,exist_ok=True)
    atomic_json(folder/'inventory.json',result)
    text=['# A声音素材盘点','',
        f'固定参考：{result["reference"]["seconds"]:.2f}秒，来源为本地设计并合成的说话声音。当前范围内找到{len(records)}份按元数据匹配A身份的说话音频，共{result["speechSeconds"]:.2f}秒；其中{len(approved)}份记录标记approved。按音频摘要去重，未单独试听认定身份。','',
        '盘点范围限于当前A参考、Breeze输出记录和当前歌声诊断记录；没有扫描私人目录或推断整个磁盘都不存在其他素材。','',
        '这些说话样本可以用于比较声线、口语表达或筛选参考，但不是已具备的A真人歌声训练集。把更多合成语音拼起来，不会自动获得自然演唱、换气、连音等新信息。','',
        '| 歌声试验 | 时长 | 记录审核状态 | 素材性质 |','| --- | --- | --- | --- |']
    text.extend(f'| {x["key"]} | {x["seconds"]:.2f}秒 | {x["review"]} | 模型合成，不作真实歌声标注 |' for x in singing)
    text.extend(['','5B的“还可以”用于保留试听基准，不等于专用训练数据已验收；未审核的6D/6E/6F也不能作为自然歌声真值反复训练。','',
        '本轮没有训练、安装新模型或更换A参考。当前专用歌声训练条件记为未具备；下一步先评估现有模型能否直接利用已有乐句/连音条件，不能因安装另一个框架就宣称能保持A。',''])
    (folder/'A素材盘点.md').write_text('\n'.join(text),encoding='utf-8')
    print(json.dumps({'complete':True,'speechUniqueCount':len(records),'speechSeconds':round(result['speechSeconds'],2),
                      'recordedApprovedSpeechCount':len(approved),'trainingReady':False}))


if __name__=='__main__':
    main()
