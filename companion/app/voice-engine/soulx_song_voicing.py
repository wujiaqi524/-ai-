"""Test only independently disputed F0 near measured octave jumps; no waveform filtering."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ENGINE, ROOT, digest, check_prepared_input
from singing_convert import reference_voice


def disputed_frames(contour, other, probability, *, radius=5):
    import numpy as np
    f = np.asarray(contour,dtype=float)
    other = np.asarray(other,dtype=float)
    probability = np.asarray(probability,dtype=float)
    if f.ndim!=1 or len(f)<2 or other.shape!=f.shape or probability.shape!=f.shape:
        raise ValueError('Pitch arrays must share one complete timeline')
    if not all(np.isfinite(a).all() for a in (f,other,probability)) or np.any(f<0) or np.any(other<0) or np.any((probability<0)|(probability>1)):
        raise ValueError('Invalid pitch measurements')
    pairs = (f[:-1]>0)&(f[1:]>0)
    jumps = pairs & (np.abs(12*np.log2(np.maximum(f[1:],1)/np.maximum(f[:-1],1)))>7)
    near = np.zeros(len(f),dtype=bool)
    for i in np.where(jumps)[0]:
        near[max(0,i-radius):min(len(f),i+radius+2)] = True
    # Only candidates: pYIN's low periodicity does not prove the source has no voiced content.
    mask = near & (f>0) & (other==0) & (probability<.05)
    return mask, np.where(jumps)[0]


def main():
    import numpy as np
    import soundfile as sf
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=status['scoreSongReferenceComparison']['result']
    if digest(baseline['audio'])!=baseline['audioSha256']: raise ValueError('7A changed')
    snapshot=Path(baseline['inputSnapshot'])
    for name,sha in baseline['inputHashes'].items():
        if digest(snapshot/name)!=sha: raise ValueError('7A input changed')
    request=json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    f=np.array(list(map(float,target[0]['f0'].split())))
    independent=ROOT/'audit/song-wo-men-liang/independent-pyin.npz'
    provenance=json.loads((independent.parent/'independent-pitch-check.json').read_text(encoding='utf-8'))
    if provenance.get('inputAudioSha256')!=request['songReference']['separatedVocalsSha256'] or provenance.get('measurementSha256')!=digest(independent):
        raise ValueError('Independent pitch evidence does not match the song vocal')
    with np.load(independent) as measured:
        other=measured['f0'][1:len(f)*2:2]
        probability=measured['probability'][1:len(f)*2:2]
    mask,jumps=disputed_frames(f,other,probability)
    if not 0<int(mask.sum())<=25: raise ValueError('Expected a small set of disputed frames')
    updated=f.copy();updated[mask]=0
    original_tokens=target[0]['f0'].split()
    target[0]['f0']=' '.join('0.000' if mask[i] else token for i,token in enumerate(original_tokens))
    request['experiment']={'kind':'song-voicing','label':'7B','baselineAudioSha256':baseline['audioSha256'],
        'changed':['target F0 voiced->unvoiced only on '+str(int(mask.sum()))+' disputed frames near octave jumps'],
        'unchanged':['A identity/reference annotation/F0','lyrics and phonemes','target durations/rests/note_pitch/note_type','all other target F0 frames','seed42','32 steps','FP32','CFG3'],
        'limitations':'Independent pitch algorithms share the same separated source; disagreement is not ground truth. This tests short voiced/unvoiced artifacts, not all naturalness or phrasing problems.'}
    reference,voice=reference_voice()
    phones=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],target[0],phones,voice,sf.info(reference).duration)
    audit=ROOT/'audit/song-voicing';audit.mkdir(parents=True,exist_ok=True)
    atomic_json(audit/'evidence.json',{'complete':True,'baselineAudioSha256':baseline['audioSha256'],
        'independentMeasurementSha256':digest(independent),'frameSeconds':.02,'changedFrames':int(mask.sum()),
        'changedSeconds':int(mask.sum())*.02,'originalAdjacentJumpFrames':jumps.tolist(),
        'changes':[{'frame':int(i),'seconds':round(i*.02,2),'beforeHz':float(f[i]),'afterHz':0.,'pyinVoicedProbability':float(probability[i])}for i in np.where(mask)[0]],
        'otherF0SamplesUnchanged':bool(np.array_equal(updated[~mask],f[~mask])),
        'waveformFilteringApplied':False,'restDurationsChanged':False,'groundTruthClaimed':False,'auditoryReview':'pending'})
    for name,value in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(audit/name,value);atomic_json(ROOT/'input'/name,value)
    print(json.dumps({'prepared':'7B','changedF0Frames':int(mask.sum()),'changedSeconds':int(mask.sum())*.02,'timingUnchanged':True}))


if __name__=='__main__':main()
