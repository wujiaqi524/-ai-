"""Generate two distinct same-A nonverbal breath candidates in an isolated audit."""
import json
from datetime import datetime
from uuid import uuid4

from breeze_preview import prepare_runtime,resolve_voice,command,run_cli
from soulx_audition import ENGINE,digest
from model_files import atomic_json


def main():
    preferences=json.loads((ENGINE/'singing/audition-preferences.json').read_text(encoding='utf-8'))
    if preferences.get('breathMixRoutePaused'):
        raise ValueError('Independent breath placement was rejected; preserve the review and evaluate joint phrase generation instead')
    voice=resolve_voice()
    # Resolve_voice checks the pinned saved identity; also compare to accepted singing input.
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=state['scoreLocalArticulationComparison']['result']['localDelivery']
    expected=state['scoreChatReferenceComparison']['result']['savedVoice']['id']
    if voice['id']!=expected or baseline.get('articulationReview')!='accepted-by-user':
        raise ValueError('Expected the accepted same-A baseline')
    if digest(baseline['audio'])!=baseline['audioSha256']:
        raise ValueError('Accepted baseline changed')
    folder=ENGINE/'singing/soulx/audit/phrase-breath'/(datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid4().hex[:6])
    folder.mkdir(parents=True)
    status={'complete':False,'label':'9B','stage':'preparing-same-A-events','baseline':baseline,
            'savedVoice':voice,'AProfileSha256':digest(ENGINE.parent/'voice-profile.json'),
            'modelScope':'same-A synthetic nonverbal events, not a naturally breathing singing model',
            'auditoryReview':'pending','productionVoiceChanged':False,'events':[]}
    atomic_json(folder/'status.json',status)
    atomic_json(ENGINE/'singing/soulx/audit/phrase-breath/latest.json',{'folder':str(folder),'complete':False})
    cli=prepare_runtime()
    cases=[('prepare-inhale','(soft inhale)',41),('phrase-inhale','(inhales quietly)',73)]
    for label,text,seed in cases:
        audio=folder/(label+'.wav')
        instruction='保持参考人物的声音。只发出一次平静、轻而短的吸气，准备轻松唱一句歌。不要说话，不叹气，不哼唱，不喘息。'
        args=command(cli,audio,text,instruction,seed,voice)
        args[args.index('--cfg-scale')+1]='2'
        args[args.index('--max-new')+1]='80'
        elapsed,_=run_cli(args,180,audio.with_suffix('.log'))
        status['events'].append({'label':label,'audio':str(audio),'audioSha256':digest(audio),'text':text,
            'instruction':instruction,'seed':seed,'cfg':2,'maxNew':80,'processSeconds':elapsed,
            'savedVoice':voice,'auditoryReview':'pending','breathIdentityNotListeningVerified':True})
        status['stage']='generated-'+label;atomic_json(folder/'status.json',status)
    status['complete']=True;status['stage']='awaiting-event-screening'
    status['AProfileUnchanged']=digest(ENGINE.parent/'voice-profile.json')==status['AProfileSha256']
    atomic_json(folder/'status.json',status)
    atomic_json(ENGINE/'singing/soulx/audit/phrase-breath/latest.json',{**status,'folder':str(folder)})
    print(json.dumps({'complete':True,'folder':str(folder),'events':status['events']},ensure_ascii=True))


if __name__=='__main__':main()
