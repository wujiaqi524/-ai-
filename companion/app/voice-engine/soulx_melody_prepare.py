"""Prepare the official melody-control path from measured local F0, without source phonemes."""
import importlib.util
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT,ENGINE,digest,check_prepared_input
from singing_convert import reference_voice
from resumable import matches


def f0_to_20ms(f0,seconds):
    import numpy as np
    values=np.asarray(f0,dtype='float64')
    expected=round(seconds/.02)
    if values.ndim!=1 or not np.isfinite(values).all() or np.any(values<0) or len(values)<expected*2:
        raise ValueError('Invalid or incomplete 10ms F0 contour')
    # Choose the existing center sample of each 20ms frame; never interpolate across unvoiced zeros.
    return values[1:expected*2:2].copy()


def main():
    import numpy as np
    import soundfile as sf
    import librosa
    import torch
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=status['scorePitchComparison']['result']
    if digest(baseline['audio'])!=baseline['audioSha256']:
        raise ValueError('6F audio changed')
    snapshot=Path(baseline['inputSnapshot'])
    for name,checksum in baseline['inputHashes'].items():
        if digest(snapshot/name)!=checksum:
            raise ValueError('6F input changed')
    request=json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    reference,voice=reference_voice()
    sources=json.loads((ENGINE/'singing/sources.json').read_text(encoding='utf-8'))
    from singing_setup import prepare_source
    runtime=prepare_source()
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    item=next(x for x in inventory['files'] if x['file']=='rmvpe.pt')
    model_file=ENGINE/'singing/models'/item['path']
    if not matches(model_file,item['size'],item['digest'],item['gitBlob']):
        raise ValueError('RMVPE failed verification')
    spec=importlib.util.spec_from_file_location('melody_verified_rmvpe',runtime/'modules/rmvpe.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    model=module.RMVPE(str(model_file),is_half=False,device='cuda' if torch.cuda.is_available() else 'cpu')
    output=ROOT/'audit/melody-control';output.mkdir(parents=True,exist_ok=True)
    curves={}
    for name,audio_file,metadata in [('reference',reference,prompt[0]),('target',Path(baseline['audio']),target[0])]:
        audio,rate=sf.read(audio_file,dtype='float32')
        if audio.ndim!=1:
            raise ValueError('Expected mono F0 source')
        with torch.inference_mode():
            raw=model.infer_from_audio(librosa.resample(audio,orig_sr=rate,target_sr=16000),thred=.03)
        curve=f0_to_20ms(raw,len(audio)/rate)
        if not np.any(curve>0):
            raise ValueError('No voiced frames in '+name)
        metadata['f0']=' '.join(f'{value:.3f}' for value in curve)
        np.save(output/(name+'-20ms-f0.npy'),curve)
        curves[name]={'audio':str(audio_file),'audioSha256':digest(audio_file),'frames':len(curve),
            'voicedFrames':int(np.sum(curve>0)),'f0ArraySha256':digest(output/(name+'-20ms-f0.npy')),
            'medianVoicedHz':float(np.median(curve[curve>0]))}
    request['control']='melody'
    request['experiment']={'kind':'melody-control','label':'6H','baselineAudioSha256':baseline['audioSha256'],
        'changed':['control score->melody','measured reference and target frame F0 contours'],
        'unchanged':['A waveform','lyrics','phonemes','note timing','rests','seed','steps','cfg'],
        'targetPitchSource':'6F synthesized singing, not a real singer and not Jay Chou',
        'limitations':'F0-only resynthesis control; cannot introduce expressive detail absent in 6F; may inherit pitch extraction errors'}
    phones=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],target[0],phones,voice,sf.info(reference).duration)
    for name,data in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(output/name,data);atomic_json(ROOT/'input'/name,data)
    atomic_json(output/'evidence.json',{'complete':True,'method':'publisher-verified RMVPE .03, 10ms-to-20ms center sampling',
        'sourceRevision':sources['revision'],'rmvpeModelSha256':item['digest'],'curves':curves,
        'onlyTargetF0Extracted':True,'targetWaveformNotPassedToSynthesizer':True,
        'f0IsNotBreathEnergyEmotionControl':True,'auditoryReview':'pending'})
    print(json.dumps({'prepared':'6H','control':'melody','frames':{name:data['frames']for name,data in curves.items()}}))


if __name__=='__main__':
    main()
