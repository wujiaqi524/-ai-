"""Preserve positively reviewed 6H; test only 32-to-50 synthesis steps."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT,ENGINE,digest


def main():
    file=ENGINE/'singing/diagnostics/status.json'
    status=json.loads(file.read_text(encoding='utf-8'))
    comparison=status['scoreMelodyComparison'];baseline=comparison['result']
    feedback='6H挺好的，就是声音有点瑕疵不太干净感觉'
    review='acceptable-direction-needs-cleanup'
    comparison.update(auditoryReview=review,userFeedback=feedback)
    baseline.update(singingReview=review,auditoryReview=review,userFeedback=feedback)
    atomic_json(file,status)
    result_file=Path(baseline['audio']).parent/'result.json'
    saved=json.loads(result_file.read_text(encoding='utf-8'))
    atomic_json(result_file,{**saved,'singingReview':review,'auditoryReview':review,'userFeedback':feedback})
    prefs_file=ENGINE/'singing/audition-preferences.json'
    prefs=json.loads(prefs_file.read_text(encoding='utf-8'))
    prefs.update(latestFeedback=feedback,preferredSingingVariant='6H',preferredSingingReview=review,
        nextDirection='保留6H唱法与旋律输入，优先定位声音瑕疵；不自动改A声线或加重降噪')
    atomic_json(prefs_file,prefs)
    folder=Path(baseline['inputSnapshot'])
    for name,checksum in baseline['inputHashes'].items():
        if digest(folder/name)!=checksum:
            raise ValueError('6H input snapshot changed')
    request=json.loads((folder/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((folder/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((folder/'target.json').read_text(encoding='utf-8'))
    request['synthesisSteps']=50
    request['experiment']={'kind':'quality-steps','label':'6H2','baselineAudioSha256':baseline['audioSha256'],
        'changed':['synthesis steps 32->50'],
        'unchanged':['A waveform','control mode','F0 contours','reference annotations','target score','lyrics','seed','cfg'],
        'hypothesis':'More solver steps may alter synthesis detail; no guarantee of cleaner timbre',
        'limitations':'No denoising or vocoder change; artifacts may remain; performance direction alone is not full approval'}
    for name,data in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(ROOT/'input'/name,data)
    print(json.dumps({'prepared':'6H2','steps':50,'baselineReview':review}))


if __name__=='__main__':
    main()
