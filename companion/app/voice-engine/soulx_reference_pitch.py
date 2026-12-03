"""Measure reference speech F0 and prepare a pitch-annotation-only candidate if warranted."""
import importlib.util
import json
from pathlib import Path

from model_files import atomic_json
from resumable import matches
from singing_convert import reference_voice
from soulx_audition import ROOT,ENGINE,digest,check_prepared_input


def syllable_pitch(f0,start,seconds,old_pitch,hop_seconds=.01):
    import numpy as np
    if seconds<=0 or not np.isfinite(start+seconds) or start<0:
        raise ValueError('Invalid time interval')
    first=int(round(start/hop_seconds)); last=int(round((start+seconds)/hop_seconds))
    values=np.asarray(f0)[first:last]
    values=values[np.isfinite(values)&(values>=65)&(values<=700)]
    if len(values)<3:
        return old_pitch,{'fallback':True,'voicedFrames':len(values)}
    hz=float(np.median(values))
    midi=int(round(69+12*np.log2(hz/440)))
    return midi,{'fallback':False,'medianHz':hz,'voicedFrames':len(values)}


def main():
    import numpy as np
    import librosa
    import soundfile as sf
    import torch
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=status['scoreAlignmentComparison']['result']
    snapshot=Path(baseline['inputSnapshot'])
    for name,checksum in baseline['inputHashes'].items():
        if digest(snapshot/name)!=checksum:
            raise ValueError('6E input changed')
    request=json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    reference,voice=reference_voice()
    sources=json.loads((ENGINE/'singing/sources.json').read_text(encoding='utf-8'))
    source=ENGINE/'singing/runtime'/('seed-vc-'+sources['revision'])/'modules/rmvpe.py'
    from singing_setup import prepare_source
    if prepare_source().resolve()!=source.parents[1].resolve():
        raise ValueError('Unexpected pitch extraction source')
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    item=next(x for x in inventory['files'] if x['file']=='rmvpe.pt')
    model_file=ENGINE/'singing/models'/item['path']
    if not matches(model_file,item['size'],item['digest'],item['gitBlob']):
        raise ValueError('Pitch model failed verification')
    spec=importlib.util.spec_from_file_location('local_verified_rmvpe',source)
    module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    model=module.RMVPE(str(model_file),is_half=False,device='cuda' if torch.cuda.is_available() else 'cpu')
    audio,rate=sf.read(reference,dtype='float32')
    with torch.inference_mode():
        f0=model.infer_from_audio(librosa.resample(audio,orig_sr=rate,target_sr=16000),thred=.03)
    p=prompt[0]; old=list(map(int,p['note_pitch'].split())); new=[]; rows=[]; elapsed=0.
    for text,phone,seconds,pitch in zip(p['text'].split(),p['phoneme'].split(),map(float,p['duration'].split()),old):
        if phone=='<SP>':
            new.append(0)
        else:
            value,stats=syllable_pitch(f0,elapsed,seconds,pitch)
            new.append(value)
            rows.append({'text':text,'start':elapsed,'seconds':seconds,'oldMidi':pitch,'candidateMidi':value,'deltaSemitones':value-pitch,**stats})
        elapsed+=seconds
    folder=ROOT/'audit/reference-pitch'; folder.mkdir(parents=True,exist_ok=True)
    np.save(folder/'reference-rmvpe-f0.npy',f0)
    changed=sum(x['deltaSemitones']!=0 for x in rows)
    large=sum(abs(x['deltaSemitones'])>=3 for x in rows)
    report={'complete':True,'referenceSha256':voice['referenceSha256'],'extractor':'verified RMVPE, threshold .03, hop .01s',
        'rmvpeModelSha256':item['digest'],'sourceRevision':sources['revision'],'sourceFileSha256':digest(source),
        'annotationBaseline':'6E inherited syllable-median YIN pitches from original reference timing',
        'changedSyllables':changed,'atLeast3Semitones':large,'rows':rows,
        'manualPitchReview':False,'speechPitchIsNotValidatedSingingRange':True}
    atomic_json(folder/'pitch-audit.json',report)
    lines=['# A参考音高标注检查','','对同一A说话录音，用已核验RMVPE在6E的新字音区间内估计有声帧中位音高。旧值来自初始时序下的YIN近似，因此差异同时包含提取方法与统计窗口变化，不能单独认定YIN有错。','',
        f'{len(rows)}个字音中{changed}个标注不同，{large}个差异至少3半音。没有人工确认准确性，静音仍为0。','',
        '| 字 | 参考位置（秒） | 旧MIDI | 候选MIDI | 差值 | 有声帧 |','| --- | --- | --- | --- | --- | --- |']
    lines.extend(f'| {x["text"]} | {x["start"]:.2f} | {x["oldMidi"]} | {x["candidateMidi"]} | {x["deltaSemitones"]:+d} | {x["voicedFrames"]} |' for x in rows)
    lines.extend(['','只修改参考note_pitch，不改变参考波形、参考时间、目标旋律、歌词、节奏、种子或模型参数。参考说话音高不是已确认的唱歌音域，也不保证成品音色或自然度改善。',''])
    (folder/'参考音高检查.md').write_text('\n'.join(lines),encoding='utf-8')
    if not large:
        print(json.dumps({'candidatePrepared':False,'changed':changed,'reason':'no-large-pitch-annotation-difference'})); return
    p['note_pitch']=' '.join(map(str,new))
    request['promptPitchMethod']='RMVPE voiced median per 6E reference interval; automatically estimated, not manually verified'
    request['experiment']={'kind':'reference-pitch','label':'6F','baselineAudioSha256':baseline['audioSha256'],
        'changed':['reference note_pitch only'],'unchanged':['A waveform','reference phone timing','target score/lyrics','seed','steps','cfg'],
        'limitations':'extractor and aggregation intervals differ from old YIN values; candidate not ground truth'}
    phone_set=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,p,target[0],phone_set,voice,sf.info(reference).duration)
    for name,data in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(folder/name,data); atomic_json(ROOT/'input'/name,data)
    print(json.dumps({'candidatePrepared':True,'label':'6F','changed':changed,'largeDifferences':large}))


if __name__=='__main__':
    main()
