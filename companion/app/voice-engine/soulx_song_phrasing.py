"""Re-align complete song phrases using bounded acoustic anchors; keep 7A's F0."""
import json
from pathlib import Path
from model_files import atomic_json
from resumable import matches
from singing_convert import reference_voice
from soulx_audition import ENGINE, ROOT, digest, check_prepared_input
from soulx_reference_realign import align_states


def phrase_start(f0, probability, hint, lead, *, frame_seconds=.02):
    """Find sustained periodic evidence near a coarse cue, then allow consonant lead-in."""
    import numpy as np
    f0=np.asarray(f0);probability=np.asarray(probability)
    if f0.ndim!=1 or probability.shape!=f0.shape or not np.isfinite(f0).all() or not np.isfinite(probability).all():
        raise ValueError('Invalid acoustic evidence')
    first=max(0,round((hint-.35)/frame_seconds));last=min(len(f0)-2,round((hint+.45)/frame_seconds))
    for i in range(first,last):
        if np.all(f0[i:i+3]>0) and np.all(probability[i:i+3]>=.15):
            onset=max(0,i-round(lead/frame_seconds))
            return onset,i
    raise ValueError('No stable acoustic onset near phrase cue')


def refine_starts(old_entries, proposals, anchors, frames):
    """Adjust phrase heads only; never replace an established phrase tail with local DTW."""
    import numpy as np
    labels=np.full(frames,-1,dtype=int)
    for e in old_entries:
        if e['charIndex']is not None:labels[e['startFrame']:e['endFrame']]=e['charIndex']
    changes=[]
    for a in anchors:
        index=a['charOffset'];start=a['startFrame']
        old=next(e for e in old_entries if e['charIndex']==index)
        if start<old['startFrame']:raise ValueError('This trial only handles measured delayed phrase starts')
        count=2 if old['endFrame']-start<5 else 1
        end=next(e['endFrame']for e in old_entries if e['charIndex']==index+count-1)
        if end-start<count*5:raise ValueError('Insufficient room for phrase head syllables')
        labels[old['startFrame']:start]=-1
        if count==1:labels[start:end]=index
        else:
            proposed=next(e['endFrame']for e in proposals if e['charIndex']==index)
            split=max(start+5,min(end-5,proposed))
            labels[start:split]=index;labels[split:end]=index+1
        changes.append({'firstCharIndex':index,'syllablesRetimed':count,'oldStartFrame':old['startFrame'],'newStartFrame':start,'unchangedBlockEndFrame':end})
    result=[]
    for frame,label in enumerate(labels):
        index=None if label==-1 else int(label)
        if result and result[-1]['charIndex']==index:result[-1]['endFrame']=frame+1
        else:result.append({'charIndex':index,'startFrame':frame,'endFrame':frame+1})
    return result,changes


def main():
    import numpy as np
    import soundfile as sf
    import librosa
    import torch
    from scipy.ndimage import median_filter
    from transformers import WhisperForConditionalGeneration, WhisperTokenizerFast, WhisperFeatureExtractor, GenerationConfig
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=state['scoreSongReferenceComparison']['result'];snapshot=Path(baseline['inputSnapshot'])
    if digest(baseline['audio'])!=baseline['audioSha256']:raise ValueError('7A audio changed')
    for name,sha in baseline['inputHashes'].items():
        if digest(snapshot/name)!=sha:raise ValueError('7A input changed')
    request=json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt=json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    original=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))[0]
    audit0=ROOT/'audit/song-wo-men-liang'
    cue_file=audit0/'phrase-boundary-audit.json'
    cues=json.loads(cue_file.read_text(encoding='utf-8'))
    source=request['songReference'];vocal=Path(source['separatedVocals'])
    if digest(vocal)!=source['separatedVocalsSha256'] or cues['referenceExcerptSha256']!=source['excerptSha256']:
        raise ValueError('Source acoustic evidence changed')
    independent=audit0/'independent-pyin.npz'
    provenance=json.loads((audit0/'independent-pitch-check.json').read_text(encoding='utf-8'))
    if provenance['inputAudioSha256']!=digest(vocal) or provenance['measurementSha256']!=digest(independent):
        raise ValueError('Independent acoustic evidence changed')
    frames=round(baseline['durationSeconds']/.02)
    with np.load(independent) as data:
        pyin=data['f0'][1:frames*2:2];prob=data['probability'][1:frames*2:2]
    audio,rate=sf.read(vocal,dtype='float32',always_2d=True)
    audio=librosa.resample(audio.mean(axis=1),orig_sr=rate,target_sr=24000)
    energy=np.sqrt(np.mean(audio[:frames*480].reshape(frames,480).astype(float)**2,axis=1))
    raw_f0=np.array(list(map(float,original['f0'].split())))
    old_tokens=original['text'].split();old_phones=original['phoneme'].split();old_pitches=original['note_pitch'].split()
    chars=[(t,p,n)for t,p,n in zip(old_tokens,old_phones,old_pitches)if t!='<SP>']
    anchors=[];cursor=0
    for row in cues['rows']:
        text=''.join(c for c in row['line'] if '\u4e00'<=c<='\u9fff')
        assert text==''.join(c[0]for c in chars[cursor:cursor+len(text)])
        phone=chars[cursor][1]
        # Conservative consonant allowances are hypotheses, not measured phoneme truth.
        lead=.16 if phone.startswith('zh_sh') else .14 if phone.startswith('zh_b') else .08
        start,stable=phrase_start(pyin,prob,row['lrcRelativeStart'],lead)
        anchors.append({'text':text,'charOffset':cursor,'startFrame':start,'stableVoicingFrame':stable,
            'consonantAllowanceSeconds':lead,'lrcCueSeconds':row['lrcRelativeStart']})
        cursor+=len(text)
    if cursor!=len(chars):raise ValueError('Incomplete phrase transcript')
    for i,anchor in enumerate(anchors):
        bound=anchors[i+1]['startFrame'] if i+1<len(anchors) else frames
        voiced=np.where((pyin[anchor['startFrame']:bound]>0)&(prob[anchor['startFrame']:bound]>=.15))[0]
        if not len(voiced):raise ValueError('Phrase has no stable voicing')
        anchor['endFrame']=min(bound,int(anchor['startFrame']+voiced[-1]+1+4)) if i+1<len(anchors) else frames
        if anchor['endFrame']-anchor['startFrame']<2*len(anchor['text']):raise ValueError('Phrase too short')
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    weight=next(x for x in inventory['files']if x['repo']=='openai/whisper-small' and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/weight['path'],weight['size'],weight['digest'],weight['gitBlob']):raise ValueError('Whisper weight changed')
    assets=ROOT/'alignment-model'
    import hashlib
    for item in json.loads((assets/'tokenizer-manifest.json').read_text(encoding='utf-8'))['files']:
        data=(assets/item['path']).read_bytes()
        if len(data)!=item['size'] or hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!=item['oid']:raise ValueError('Tokenizer changed')
    device='cuda' if torch.cuda.is_available() else 'cpu'
    model=WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True,attn_implementation='eager').eval().to(device)
    tokenizer=WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True,language='zh',task='transcribe')
    tokenizer.set_prefix_tokens(language='zh',task='transcribe',predict_timestamps=False)
    extractor=WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)
    heads=GenerationConfig.from_pretrained(str(assets),local_files_only=True).alignment_heads
    entries=[]
    def add(index,first,last):
        if last<=first:return
        if entries and entries[-1]['charIndex']==index and entries[-1]['endFrame']==first:entries[-1]['endFrame']=last
        else:entries.append({'charIndex':index,'startFrame':first,'endFrame':last})
    previous=0
    for anchor in anchors:
        first,last=anchor['startFrame'],anchor['endFrame'];length=last-first
        add(None,previous,first)
        tokens=[];groups=[]
        for char in anchor['text']:
            ids=tokenizer.encode(char,add_special_tokens=False);groups.append(list(range(len(tokens),len(tokens)+len(ids))));tokens.extend(ids)
        features=extractor(librosa.resample(audio[first*480:last*480],orig_sr=24000,target_sr=16000),sampling_rate=16000,return_tensors='pt')['input_features'].to(device)
        ids=torch.tensor([tokenizer.prefix_tokens+tokens],device=device)
        with torch.inference_mode():output=model(features,decoder_input_ids=ids,output_attentions=True,return_dict=True)
        offset=len(tokenizer.prefix_tokens)-1
        weights=torch.stack([output.cross_attentions[layer][0,head,offset:offset+len(tokens),:length]for layer,head in heads]).float().cpu().numpy()
        weights=(weights-weights.mean(axis=-2,keepdims=True))/np.maximum(weights.std(axis=-2,keepdims=True),1e-6)
        weights=median_filter(weights,size=(1,1,7)).mean(axis=0)
        costs=-np.stack([weights[group].mean(axis=0)for group in groups])
        quiet=(energy[first:last]<.008)&(raw_f0[first:last]==0)&(pyin[first:last]==0)
        stable_quiet=np.zeros_like(quiet)
        edges=np.diff(np.r_[False,quiet,False].astype(int))
        for a,b in zip(np.where(edges==1)[0],np.where(edges==-1)[0]):
            if b-a>=5:stable_quiet[a:b]=True
        path,width=align_states(costs,stable_quiet)
        for frame,substate in enumerate(path):
            rest=substate==0 or (substate-1)%width==width-1
            index=None if rest else anchor['charOffset']+(int(substate)-1)//width
            add(index,first+frame,first+frame+1)
        previous=last
    add(None,previous,frames)
    proposals=entries
    old_entries=[];position=0;char_index=0
    for text,seconds in zip(original['text'].split(),map(float,original['duration'].split())):
        length=round(seconds/.02)
        old_entries.append({'charIndex':None if text=='<SP>'else char_index,'startFrame':position,'endFrame':position+length})
        position+=length
        if text!='<SP>':char_index+=1
    if position!=frames:raise ValueError('Baseline timing does not map to whole frames')
    entries,head_changes=refine_starts(old_entries,proposals,anchors,frames)
    if [e['charIndex']for e in entries if e['charIndex']is not None]!=list(range(len(chars))):raise ValueError('Incomplete alignment')
    target={**original,'index':'wo-men-liang-phrase-acoustic-alignment'}
    labels=[('<SP>','<SP>','0','1')if e['charIndex']is None else (*chars[e['charIndex']],'2')for e in entries]
    for field,column in [('text',0),('phoneme',1),('note_pitch',2),('note_type',3)]:target[field]=' '.join(x[column]for x in labels)
    target['duration']=' '.join(f"{(e['endFrame']-e['startFrame'])*.02:.6f}"for e in entries)
    assert target['f0']==original['f0']
    request['targetAlignmentMethod']='acoustic phrase-start anchors with heuristic consonant allowance; local attention only proposes a first-two-syllable split when necessary; preserve remaining baseline boundaries; automatic candidate'
    request['experiment']={'kind':'song-phrasing','label':'7C','baselineAudioSha256':baseline['audioSha256'],
        'changed':['target phrase-head timing and preceding rests','first two syllables only where delayed onset otherwise leaves insufficient duration'],
        'unchanged':['lyrics/phoneme order/non-rest note labels','continuous F0 string','A waveform/reference annotation','12.52-second duration','FP32/32steps/seed42/CFG3'],
        'limitations':'Heuristic consonant allowance and pYIN/Whisper are not manually verified phonetic boundaries; full local alignment discarded after tail artifacts; other baseline boundaries preserved; breath sound and dynamic expression not independently controlled; 7B changes not included.'}
    reference,voice=reference_voice()
    phones=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],target,phones,voice,sf.info(reference).duration)
    folder=ROOT/'audit/song-phrasing';folder.mkdir(parents=True,exist_ok=True)
    atomic_json(folder/'evidence.json',{'complete':True,'baselineAudioSha256':baseline['audioSha256'],'vocalSha256':digest(vocal),
        'anchors':anchors,'headChanges':head_changes,'fullLocalAlignmentUsed':False,'entries':[{**e,'text':'<SP>'if e['charIndex']is None else chars[e['charIndex']][0]}for e in entries],
        'frameSeconds':.02,'consonantAllowanceIsHeuristic':True,'continuousF0Unchanged':True,'AReferenceUnchanged':True,
        'manualListeningVerified':False,'auditoryReview':'pending'})
    for name,value in [('request.json',request),('prompt.json',prompt),('target.json',[target])]:atomic_json(folder/name,value);atomic_json(ROOT/'input'/name,value)
    print(json.dumps({'prepared':'7C','phrases':len(anchors),'characters':len(chars),'rests':sum(e['charIndex']is None for e in entries),'f0Unchanged':True,'anchorsSeconds':[a['startFrame']*.02 for a in anchors]}))


if __name__=='__main__':main()
