"""Repair the user-reported 不太敢 timing using local acoustic landmarks, from 7C."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ENGINE,ROOT,digest,check_prepared_input
from singing_convert import reference_voice


def retime(meta, starts):
    """Replace selected token start frames and preserve all other absolute boundaries."""
    result=dict(meta);durations=[round(float(x)/.02)for x in meta['duration'].split()]
    boundaries=[0]
    for d in durations:boundaries.append(boundaries[-1]+d)
    for token,frame in starts.items():
        if not 0<token<len(durations) or type(frame)is not int:raise ValueError('Invalid boundary edit')
        boundaries[token]=frame
    revised=[b-a for a,b in zip(boundaries,boundaries[1:])]
    if any(d<1 for d in revised):raise ValueError('Boundary edit collapses or reverses a syllable')
    result['duration']=' '.join(f'{d*.02:.6f}'for d in revised)
    return result


def main():
    import numpy as np
    import librosa
    import soundfile as sf
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=state['scoreSongPhrasingComparison']['result'];snapshot=Path(baseline['inputSnapshot'])
    if digest(baseline['audio'])!=baseline['audioSha256']:raise ValueError('7C audio changed')
    for name,sha in baseline['inputHashes'].items():
        if digest(snapshot/name)!=sha:raise ValueError('7C snapshot changed')
    request=json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    vocal=Path(request['songReference']['separatedVocals'])
    if digest(vocal)!=request['songReference']['separatedVocalsSha256']:raise ValueError('Reference vocal changed')
    audio,rate=sf.read(vocal,dtype='float32',always_2d=True)
    audio=librosa.resample(audio.mean(axis=1),orig_sr=rate,target_sr=16000)
    count=round(baseline['durationSeconds']/.02)
    rms=[];high=[]
    for i in range(count):
        x=audio[i*320:(i+1)*320];spectrum=np.abs(np.fft.rfft(x*np.hanning(len(x))))**2
        frequency=np.fft.rfftfreq(len(x),1/16000)
        rms.append(float(np.sqrt(np.mean(x*x))));high.append(float(spectrum[frequency>2500].sum()/max(spectrum.sum(),1e-10)))
    def frames(a,b):return range(round(a/.02),round(b/.02)+1)
    # Windows locate this known phrase; thresholds yield hypotheses, not phonetic truth.
    bu=next(i for i in frames(6.18,6.30)if min(rms[i:i+3])>.006)
    tai=next(i for i in frames(6.32,6.46)if high[i]>.65 and rms[i]>.015)
    gan=min(frames(6.64,6.78),key=lambda i:rms[i])
    qin=next(i for i in frames(6.82,6.94)if high[i]>.8 and rms[i]>.015)
    words=target[0]['text'].split();index=words.index('不')
    if words[index:index+4]!=['不','太','敢','亲'] or words[index-1]!='<SP>':raise ValueError('Unexpected local lyric context')
    starts={index:bu,index+1:tai,index+2:gan,index+3:qin}
    revised=retime(target[0],starts)
    assert {k:v for k,v in revised.items()if k!='duration'}=={k:v for k,v in target[0].items()if k!='duration'}
    request['experiment']={'kind':'song-local-rhythm','label':'7D','baselineAudioSha256':baseline['audioSha256'],
        'changed':['local 不/太/敢/亲 onset boundaries and immediately preceding rest'],
        'unchanged':['other phrase breath/rest boundaries','all other absolute syllable boundaries','lyrics/phonemes/note labels','continuous F0','A reference and annotations','FP32/32steps/seed42/CFG3'],
        'limitations':'Local spectral/energy landmarks are heuristic candidates, not manually verified phonetic truth; timbre naturalness is not fixed by a duration edit.'}
    reference,voice=reference_voice()
    phones=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],revised,phones,voice,sf.info(reference).duration)
    folder=ROOT/'audit/song-local-rhythm';folder.mkdir(parents=True,exist_ok=True)
    atomic_json(folder/'evidence.json',{'complete':True,'baselineAudioSha256':baseline['audioSha256'],'sourceVocalSha256':digest(vocal),
        'frameSeconds':.02,'landmarks':[{'word':w,'frame':f,'seconds':round(f*.02,2),'rms':rms[f],'highFrequencyPowerRatio':high[f]}for w,f in zip(['不','太','敢','亲'],[bu,tai,gan,qin])],
        'localAcousticFeatures':[{'seconds':round(i*.02,2),'rms':rms[i],'highFrequencyPowerRatio':high[i]}for i in frames(6.18,7.08)],
        'selectedTokenIndices':list(starts),'manualListeningVerified':False,'continuousF0Unchanged':True,'timbreFixClaimed':False,'auditoryReview':'pending'})
    for name,value in [('request.json',request),('prompt.json',prompt),('target.json',[revised])]:atomic_json(folder/name,value);atomic_json(ROOT/'input'/name,value)
    print(json.dumps({'prepared':'7D','localStartsSeconds':[round(f*.02,2)for f in [bu,tai,gan,qin]],'otherBreathBoundariesUnchanged':True}))


if __name__=='__main__':main()
