"""Prepare an FP32 control against 6H for metallic/warbling synthesis artifacts."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT,ENGINE,digest


def main():
    import torch
    status_file=ENGINE/'singing/diagnostics/status.json'
    status=json.loads(status_file.read_text(encoding='utf-8'))
    status['scoreMelodyComparison']['reportedArtifact']='金属感、电音感或颤抖'
    if 'scoreCleanupComparison' in status:
        status['scoreCleanupComparison'].update(recommendationEligible=False,
            auditoryReview='not-targeted-to-reported-artifact',
            reason='用户明确为金属感/电音感/颤抖；高频轻压未针对原因，不作为推荐修复；未推断用户听过6H3')
    atomic_json(status_file,status)
    baseline=status['scoreMelodyComparison']['result']
    folder=Path(baseline['inputSnapshot'])
    for name,checksum in baseline['inputHashes'].items():
        if digest(folder/name)!=checksum:
            raise ValueError('6H input snapshot changed')
    request=json.loads((folder/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((folder/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((folder/'target.json').read_text(encoding='utf-8'))
    if torch.cuda.is_available() and torch.cuda.mem_get_info()[0]<4*2**30:
        raise RuntimeError('FP32 trial requires 4GiB free CUDA memory before starting')
    request['precision']='float32'
    request['experiment']={'kind':'precision-control','label':'6H4','baselineAudioSha256':baseline['audioSha256'],
        'changed':['model weights and inference FP16/autocast -> FP32, TF32 disabled'],
        'unchanged':['A waveform','melody control','F0 contours','prompt annotation','target score','lyrics','seed','32 steps','cfg'],
        'hypothesis':'Test whether inference numeric precision contributes to metallic/warbling artifacts; not an established cause',
        'limitations':'No new vocoder weights or denoising; source F0 and model limitations may still dominate'}
    for name,data in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(ROOT/'input'/name,data)
    prefs_file=ENGINE/'singing/audition-preferences.json'
    prefs=json.loads(prefs_file.read_text(encoding='utf-8'))
    prefs.update(reportedArtifact='金属感、电音感或颤抖',
        nextDirection='6H4仅检验推理精度；停止把高频滤波当作金属/颤抖原因修复')
    atomic_json(prefs_file,prefs)
    print(json.dumps({'prepared':'6H4','precision':'float32','steps':32}))


if __name__=='__main__':
    main()
