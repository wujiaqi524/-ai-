"""Correct the rejected internal phrase splits; preserve two complete Mandarin sentences."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest, check_prepared_input
from singing_convert import reference_voice


def main():
    file = ENGINE/'singing/diagnostics/status.json'
    status = json.loads(file.read_text(encoding='utf-8'))
    baseline = status['scoreStabilityComparison']['result']
    snapshot = Path(baseline['inputSnapshot'])
    for name, checksum in baseline['inputHashes'].items():
        if digest(snapshot/name) != checksum:
            raise ValueError('Original 6 input changed')
    request = json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt = json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    target = json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    # Phrase 1: 3.5s; phrase 2: 3.5s. Preserve continuous words and one sentence-boundary rest.
    durations = [.20, .40, .45, .30, .35, .55, .55, .90, .45,
                 .30, .40, .35, .45, .55, .60, .85, .35]
    assert abs(sum(durations)-8) < 1e-6
    target[0]['duration'] = ' '.join(f'{x:.6f}' for x in durations)
    target[0]['index'] = '6D-two-complete-phrases'
    request['experiment'] = {'kind':'phrase-legato','label':'6D','baselineAudioSha256':baseline['audioSha256'],
        'changed':['syllable durations','sentence-boundary rest'],
        'unchanged':['voiced pitches','lyrics','phones','A reference','prompt annotation','seed','steps','cfg','total duration'],
        'phrasing':'抬头看看星光亮 / 轻轻说声晚安呀',
        'limitations':'Corrected score phrasing only; no guaranteed breath, emotion or vocal technique control'}
    ref, voice = reference_voice()
    import soundfile as sf
    phones = json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],target[0],phones,voice,sf.info(ref).duration)
    feedback = '太死板了很人机，断句很怪'
    for key in ('scoreExpressionComparison','phraseDynamicsComparison'):
        comparison = status.get(key)
        if comparison:
            comparison.update(auditoryReview='rejected',userFeedback=feedback,recommendationEligible=False)
            comparison['result'].update(singingReview='rejected',auditoryReview='rejected',userFeedback=feedback)
            record = Path(comparison['result']['audio']).parent/'result.json'
            saved = json.loads(record.read_text(encoding='utf-8'))
            atomic_json(record,{**saved,'singingReview':'rejected','auditoryReview':'rejected','userFeedback':feedback})
    atomic_json(file,status)
    for name,data in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(ROOT/'input'/name,data)
    print(json.dumps({'prepared':'6D','seconds':sum(durations)}))


if __name__ == '__main__':
    main()
