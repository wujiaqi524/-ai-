"""Prepare one same-pitch, same-duration final-syllable slur against 6F."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT,ENGINE,digest,check_prepared_input
from singing_convert import reference_voice


def split_final_slur(score,lyric='呀',continuation=.30):
    fields={name:score[name].split() for name in ('text','phoneme','note_pitch','note_type','duration')}
    index=max(i for i,kind in enumerate(fields['note_type']) if kind=='2')
    if fields['text'][index]!=lyric:
        raise ValueError('Unexpected final syllable')
    seconds=float(fields['duration'][index])
    if not .04<=continuation<=seconds-.04:
        raise ValueError('Slur durations are too short')
    for name in ('text','phoneme','note_pitch'):
        fields[name].insert(index+1,fields[name][index])
    fields['note_type'].insert(index+1,'3')
    fields['duration'][index]=f'{seconds-continuation:.6f}'
    fields['duration'].insert(index+1,f'{continuation:.6f}')
    return {**score,**{name:' '.join(value) for name,value in fields.items()}}


def main():
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=status['scorePitchComparison']['result']
    folder=Path(baseline['inputSnapshot'])
    for name,checksum in baseline['inputHashes'].items():
        if digest(folder/name)!=checksum:
            raise ValueError('6F input snapshot changed')
    request=json.loads((folder/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((folder/'prompt.json').read_text(encoding='utf-8'))
    target=json.loads((folder/'target.json').read_text(encoding='utf-8'))
    target[0]=split_final_slur(target[0])
    request['experiment']={'kind':'final-slur','label':'6G','baselineAudioSha256':baseline['audioSha256'],
        'changed':['last syllable split into lyric note .55s and same-pitch slur note .30s'],
        'unchanged':['A reference','reference metadata','lyrics','target pitch trajectory','syllable timing','rests','total duration','seed','steps','cfg'],
        'purpose':'test explicit model slur condition without new lyrics, pitch movement, pauses or amplitude effects',
        'limitations':'same-pitch continuation experiment; no guarantee of naturalness or no repeated articulation'}
    reference,voice=reference_voice()
    import soundfile as sf
    phones=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],target[0],phones,voice,sf.info(reference).duration)
    for name,value in [('request.json',request),('prompt.json',prompt),('target.json',target)]:
        atomic_json(ROOT/'input'/name,value)
    print(json.dumps({'prepared':'6G','lyricNoteSeconds':.55,'slurSeconds':.30,'pitchChanged':False,'seconds':8}))


if __name__=='__main__':
    main()
