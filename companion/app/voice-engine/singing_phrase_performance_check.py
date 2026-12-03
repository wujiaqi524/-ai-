"""Screen the whole-performance audition without approving its voice or breathing."""
import json
from pathlib import Path
import importlib.util

from soulx_audition import ENGINE,ROOT,digest
from model_files import atomic_json
from resumable import matches


def main():
    import numpy as np
    import soundfile as sf
    import librosa
    import torch
    from soulx_melody_prepare import f0_to_20ms
    from singing_setup import prepare_source
    latest=ROOT/'audit/phrase-performance/latest.json'
    result=json.loads(latest.read_text(encoding='utf-8'));folder=Path(result['folder'])
    if result.get('auditoryReview','pending')!='pending':
        raise ValueError('Preserve listener feedback; use a new isolated trial for changed performance')
    for field,key in [('audio','audioSha256'),('source','sourceSha256'),('baselineAudio','baselineAudioSha256'),('reference','conditioningReferenceSha256')]:
        if digest(result[field])!=result[key]:raise ValueError('Performance input/output changed: '+field)
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=state['scoreChatReferenceComparison']['result']
    if result['savedVoice']!=baseline['savedVoice'] or result['conditioningReferenceSha256']!=baseline['conditioningReferenceSha256']:
        raise ValueError('Performance trial no longer matches fixed A')
    target=json.loads((Path(baseline['inputSnapshot'])/'target.json').read_text(encoding='utf-8'))[0]
    original=np.array(list(map(float,target['f0'].split())))
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    item=next(x for x in inventory['files']if x['file']=='rmvpe.pt');weight=ENGINE/'singing/models'/item['path']
    if not matches(weight,item['size'],item['digest'],item['gitBlob']):raise ValueError('Pitch model changed')
    runtime=prepare_source();spec=importlib.util.spec_from_file_location('phrase_pitch',runtime/'modules/rmvpe.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    pitch=module.RMVPE(str(weight),is_half=False,device='cuda')
    samples,rate=sf.read(result['audio'],dtype='float32')
    with torch.inference_mode():
        curve=pitch.infer_from_audio(librosa.resample(samples,orig_sr=rate,target_sr=16000),thred=.03)
    converted=f0_to_20ms(curve,len(samples)/rate)
    shared=(original>0)&(converted>0)
    median_abs=float(np.median(np.abs(12*np.log2(converted[shared]/original[shared]))))if shared.any()else 99.
    np.savez(folder/'pitch-check.npz',source=original,converted=converted)
    asr_file=ROOT/'audit/phrase-performance-content-check/results.json'
    asr=next(r for r in json.loads(asr_file.read_text(encoding='utf-8'))['reports']if r['label']=='9C')
    if asr['audioSha256']!=result['audioSha256']:raise ValueError('ASR does not match delivered audio')
    load_file=Path(result['rawConversionResult']).parent/'model-load-audit.json'
    load=json.loads(load_file.read_text(encoding='utf-8'))
    if not load['complete']or not all(n['allActiveParametersMatchCheckpoint']for n in load['networks'].values()):
        raise ValueError('Conversion weights not fully verified after loading')
    eligible=median_abs<=1 and int(shared.sum())>=300 and asr['characterEditDistance']<=10
    result.update(stage='awaiting-listening'if eligible else'not-recommended-content-or-pitch-screen',recommendationEligible=eligible,
        checks={'sharedVoicedFrames':int(shared.sum()),'medianAbsolutePitchDifferenceSemitones':median_abs,
                'asrCharacterEditDistance':asr['characterEditDistance'],'referenceCharacterCount':asr['referenceCharacterCount'],
                'transcript':asr['unpromptedAsrText'],'thresholdsAreHeuristics':True,'metricsAreNotListeningApproval':True},
        pitchEvidenceSha256=digest(folder/'pitch-check.npz'),modelLoadEvidenceSha256=digest(load_file),
        AProfileUnchanged=digest(ENGINE.parent/'voice-profile.json')==result['AProfileSha256'])
    if not result['AProfileUnchanged']:raise ValueError('A production profile changed')
    atomic_json(folder/'result.json',{k:v for k,v in result.items()if k!='folder'});atomic_json(latest,result)
    state['scorePhrasePerformanceComparison']['result']={k:v for k,v in result.items()if k!='folder'}
    atomic_json(ENGINE/'singing/diagnostics/status.json',state)
    print(json.dumps({'label':'9C','eligibleForListening':eligible,'checks':result['checks']},ensure_ascii=True))


if __name__=='__main__':main()
