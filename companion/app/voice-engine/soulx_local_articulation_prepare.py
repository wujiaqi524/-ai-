"""Prepare an isolated 第一张 local alignment trial from unchanged 7E."""
import json
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from model_files import atomic_json
from soulx_audition import ENGINE, ROOT, digest, conditioning_reference, check_prepared_input
from singing_convert import reference_voice
from soulx_song_local_rhythm import retime


def splice_local_phrase(baseline, candidate, rate, start=4.08, end=6.12, fade=.04):
    """Blend at rests while preserving samples outside the selected phrase."""
    import numpy as np
    if baseline.ndim!=1 or candidate.shape!=baseline.shape or not np.isfinite(candidate).all() or not np.isfinite(baseline).all():
        raise ValueError('Expected matching finite mono audio')
    a,b,n = round(start*rate),round(end*rate),round(fade*rate)
    if not 0<=a<b<=len(baseline) or n<2 or b-a<2*n:
        raise ValueError('Invalid phrase/fade interval')
    weight=np.ones(b-a)
    weight[:n]=np.linspace(0,1,n)
    weight[-n:]=np.linspace(1,0,n)
    result=baseline.astype('float64').copy()
    result[a:b]=baseline[a:b]*(1-weight)+candidate[a:b]*weight
    return result


def repair_local_boundaries(meta):
    words = meta['text'].split()
    first = words.index('第')
    if words[first:first+5] != ['第', '一', '张', '照', '片'] or words[first-1] != '<SP>':
        raise ValueError('Unexpected lyric context')
    # 20ms source landmarks: d release, vowel onset, zh burst, zh burst, p aspiration.
    starts = dict(zip(range(first, first+5), [210, 222, 244, 269, 285]))
    return retime(meta, starts), starts


def main():
    import numpy as np
    import soundfile as sf
    import librosa
    baseline = json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))['scoreChatReferenceComparison']['result']
    if digest(baseline['audio']) != baseline['audioSha256']:
        raise ValueError('7E changed')
    snapshot = Path(baseline['inputSnapshot'])
    for name, sha in baseline['inputHashes'].items():
        if digest(snapshot/name) != sha:
            raise ValueError('7E input changed')
    request, prompt, target = [json.loads((snapshot/name).read_text(encoding='utf-8')) for name in ('request.json','prompt.json','target.json')]
    revised, starts = repair_local_boundaries(target[0])
    vocal = Path(request['songReference']['separatedVocals'])
    if digest(vocal) != request['songReference']['separatedVocalsSha256']:
        raise ValueError('Song reference changed')
    audio, rate = sf.read(vocal, always_2d=True, dtype='float32')
    audio = librosa.resample(audio.mean(axis=1), orig_sr=rate, target_sr=16000)
    evidence = []
    for frame in range(200, 300):
        a = audio[frame*320:(frame+1)*320]
        spectrum = np.abs(np.fft.rfft(a*np.hanning(len(a))))**2
        hz = np.fft.rfftfreq(len(a), 1/16000)
        evidence.append({'seconds': round(frame*.02,2), 'rms': float(np.sqrt(np.mean(a*a))),
                         'highFrequencyPowerRatio': float(spectrum[hz>2500].sum()/max(spectrum.sum(),1e-12))})
    request['experiment'] = {'kind':'local-articulation','label':'9A','baselineAudioSha256':baseline['audioSha256'],
        'changed':['第/一/张/照/片 start boundaries and preceding rest'],
        'unchanged':['all other absolute boundaries','all lyrics and phonemes','continuous F0 and note labels',
                     'approved same-A chat reference and prompt','FP32/32steps/seed42/CFG3'],
        'purpose':'Repair local phoneme-to-melody alignment; not a new singing-style or timbre solution',
        'limitations':'Acoustic boundary hypotheses are not manual phonetic truth. Whole-phrase resynthesis can also change unedited audio; listening still required.'}
    default, voice = reference_voice()
    reference = conditioning_reference(request, default, voice)
    phones = json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request, prompt[0], revised, phones, voice, sf.info(reference).duration)
    folder = ROOT/'audit/local-articulation'/(datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid4().hex[:6])
    inputs = folder/'inputs'
    atomic_json(folder/'evidence.json', {'label':'9A','baseline':baseline,'sourceVocalSha256':digest(vocal),
        'selectedStartsSeconds':{target[0]['text'].split()[i]:frame*.02 for i,frame in starts.items()},
        'features':evidence,'manualListeningVerified':False,'globalInputUnchanged':True})
    for name, data in [('request.json',request),('prompt.json',prompt),('target.json',[revised])]:
        atomic_json(inputs/name,data)
    atomic_json(ROOT/'audit/local-articulation/latest.json',{'folder':str(folder),'inputDirectory':str(inputs),'auditoryReview':'pending'})
    print(json.dumps({'prepared':'9A','inputDirectory':str(inputs)},ensure_ascii=True))


if __name__=='__main__':main()
