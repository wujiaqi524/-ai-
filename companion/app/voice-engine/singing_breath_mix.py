"""Place distinct same-A unvoiced event excerpts only inside existing phrase rests."""
import json
from pathlib import Path

from model_files import atomic_json
from soulx_audition import ENGINE,ROOT,digest


def mix_into_rests(baseline, rate, events, rests):
    import numpy as np
    if baseline.ndim!=1 or baseline.dtype!=np.int16:
        raise ValueError('Expected original PCM16 mono baseline')
    result=baseline.astype('float64').copy();occupied=[]
    for event in events:
        clip=np.asarray(event['samples'],dtype='float64')
        start=round(event['startSeconds']*rate);end=start+len(clip)
        if (not np.isfinite(clip).all() or len(clip)<round(.05*rate)
                or not any(round(a*rate)<=start<end<=round(b*rate)for a,b in rests)
                or any(start<b and end>a for a,b in occupied)):
            raise ValueError('Breath must fit a distinct existing rest, without touching sung syllables')
        fade=round(.012*rate)
        weight=np.ones(len(clip));ramp=np.sin(np.linspace(0,np.pi/2,fade))**2
        weight[:fade]=ramp;weight[-fade:]=ramp[::-1]
        result[start:end]+=clip*weight*event['gain']
        occupied.append((start,end))
    if np.max(np.abs(result))>=32767:
        raise ValueError('Breath mix would clip; do not normalize the accepted singing')
    return np.rint(result).astype('int16'),occupied


def periodicity(samples,rate):
    import numpy as np
    width=round(.04*rate);hop=round(.01*rate);values=[]
    for start in range(0,len(samples)-width,hop):
        frame=samples[start:start+width].astype('float64');frame=(frame-frame.mean())*np.hanning(width)
        corr=np.correlate(frame,frame,mode='full')[width-1:]
        values.append(float(corr[round(rate/500):round(rate/80)].max()/max(corr[0],1e-12)))
    return {'periodicFrameFraction':float(np.mean(np.array(values)>.5)),
            'medianPeriodicity':float(np.median(values))}


def main():
    import numpy as np
    import soundfile as sf
    latest=ROOT/'audit/phrase-breath/latest.json'
    status=json.loads(latest.read_text(encoding='utf-8'));folder=Path(status['folder'])
    if status.get('auditoryReview','pending')!='pending':
        raise ValueError('Preserve listener feedback; changed breaths require a new isolated trial')
    baseline=status['baseline'];source=next(e for e in status['events']if e['label']=='documented-inhale')
    if source['savedVoice']!=status['savedVoice']:
        raise ValueError('Breath event does not match the fixed A identity')
    if digest(baseline['audio'])!=baseline['audioSha256'] or digest(source['audio'])!=source['audioSha256']:
        raise ValueError('Baseline or event source changed')
    if digest(ENGINE.parent/'voice-profile.json')!=status['AProfileSha256']:
        raise ValueError('A profile changed')
    audio,rate=sf.read(baseline['audio'],dtype='int16');event_audio,event_rate=sf.read(source['audio'],dtype='int16')
    if rate!=event_rate or rate!=24000:raise ValueError('Expected native 24k audio without stretching')
    # Exclude voiced portions of the generated event. These are provisional breath-like
    # excerpts, not a claim that low periodicity verifies an inhalation.
    selections=[('after-first-clause',1.74,2.06,2.08),('before-final-phrase',.50,1.02,9.90)]
    events=[];records=[]
    for label,a,b,start in selections:
        samples=event_audio[round(a*rate):round(b*rate)]
        screen=periodicity(samples,rate)
        if screen['periodicFrameFraction']>.1 or screen['medianPeriodicity']>.4:
            raise ValueError('Event excerpt contains too much periodic vocalization')
        events.append({'samples':samples,'startSeconds':start,'gain':1.5})
        records.append({'label':label,'source':source['audio'],'sourceSha256':source['audioSha256'],
            'sourceStartSeconds':a,'sourceEndSeconds':b,'startSeconds':start,
            'endSeconds':round(start+len(samples)/rate,2),'gain':1.5,**screen,'perceptualBreathIdentity':'pending'})
    rests=[(2.02,2.44),(9.8,10.5)]
    mixed,intervals=mix_into_rests(audio,rate,events,rests)
    outside=np.ones(len(audio),dtype=bool)
    for a,b in intervals:outside[a:b]=False
    if not np.array_equal(mixed[outside],audio[outside]):raise ValueError('Sung audio changed')
    output=folder/'9B-phrase-breath-trial.wav';sf.write(output,mixed,rate,subtype='PCM_16')
    status.update(complete=True,stage='awaiting-listening',audio=str(output),audioSha256=digest(output),
        seconds=len(mixed)/rate,channels=1,sampleRate=rate,selectedEvents=records,
        sungAudioPcmUnchanged=True,acceptedArticulationPcmUnchanged=bool(np.array_equal(mixed[97920:146880],audio[97920:146880])),
        timeStretchApplied=False,accompaniment=False,syntheticEventsAdded=True,
        outputIdentityReview='pending',naturalBreathingReview='pending',auditoryReview='pending',
        limitations='Event excerpts have low periodicity, but inhalation direction, same-A perceived identity and natural phrase integration require listening. No claim of breath-supported singing.')
    atomic_json(folder/'status.json',{k:v for k,v in status.items()if k!='folder'});atomic_json(latest,status)
    print(json.dumps({'complete':True,'audio':str(output),'events':records,'seconds':status['seconds']},ensure_ascii=True))


if __name__=='__main__':main()
