"""Prepare a same-A approved conversational exemplar, keeping 7D target unchanged."""
import importlib.util
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ENGINE,ROOT,digest,check_prepared_input,conditioning_reference
from soulx_reference_realign import align_states
from soulx_melody_prepare import f0_to_20ms
from singing_convert import reference_voice
from resumable import matches


def main():
    import numpy as np
    import librosa
    import soundfile as sf
    import torch
    from scipy.ndimage import median_filter
    from pypinyin import lazy_pinyin,Style
    from transformers import WhisperForConditionalGeneration,WhisperTokenizerFast,WhisperFeatureExtractor,GenerationConfig
    default,voice=reference_voice()
    state=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=state['scoreSongLocalRhythmComparison']['result'];snapshot=Path(baseline['inputSnapshot'])
    for name,sha in baseline['inputHashes'].items():
        if digest(snapshot/name)!=sha:raise ValueError('7D inputs changed')
    request=json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    target=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    folder=ENGINE/'breeze/output/natural-review-20261101-135744-31e35e'
    reference=folder/'A.wav';record=folder/'summary.json'
    summary=json.loads(record.read_text(encoding='utf-8'));run=next(r for r in summary['runs']if Path(r['audio']).resolve()==reference.resolve())
    request['conditioningReference']={'audio':str(reference),'sha256':digest(reference),'record':str(record),'recordSha256':digest(record),
        'basis':'same saved-A identity, previously approved everyday chat exemplar; metadata identity, not new listening acceptance'}
    request['experiment']={'kind':'chat-reference','label':'7E','baselineAudioSha256':baseline['audioSha256'],
        'changed':['conditioning speech exemplar and its matching phoneme/timing/F0 annotations'],
        'unchanged':['saved A identity and production voice profile','7D target JSON','lyrics/target timing/F0','FP32/32steps/seed42/CFG3'],
        'hypothesis':'A previously approved everyday-chat exemplar may reduce formal singing delivery; model has no explicit casual-singing text control',
        'limitations':'Both references are synthetic speech, not real singing; same saved identity metadata does not guarantee identical perceived timbre; reference annotations are automatic; no promise of naturalness improvement.'}
    assert conditioning_reference(request,default,voice)==reference.resolve()
    audio,rate=sf.read(reference,dtype='float32')
    if rate!=24000 or audio.ndim!=1 or not np.isfinite(audio).all():raise ValueError('Invalid approved chat reference')
    seconds=len(audio)/rate;frames=round(seconds/.02)
    chars=[c for c in run['text']if '\u4e00'<=c<='\u9fff']
    assets=ROOT/'alignment-model'
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    weight=next(x for x in inventory['files']if x['repo']=='openai/whisper-small'and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/weight['path'],weight['size'],weight['digest'],weight['gitBlob']):raise ValueError('Whisper weight failed verification')
    import hashlib
    for item in json.loads((assets/'tokenizer-manifest.json').read_text(encoding='utf-8'))['files']:
        data=(assets/item['path']).read_bytes()
        if len(data)!=item['size']or hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!=item['oid']:raise ValueError('Tokenizer changed')
    device='cuda'if torch.cuda.is_available()else'cpu'
    model=WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True,attn_implementation='eager').eval().to(device)
    tokenizer=WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True,language='zh',task='transcribe');tokenizer.set_prefix_tokens(language='zh',task='transcribe',predict_timestamps=False)
    tokens=[];groups=[]
    for char in chars:
        ids=tokenizer.encode(char,add_special_tokens=False);groups.append(list(range(len(tokens),len(tokens)+len(ids))));tokens.extend(ids)
    features=WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)(librosa.resample(audio,orig_sr=rate,target_sr=16000),sampling_rate=16000,return_tensors='pt')['input_features'].to(device)
    ids=torch.tensor([tokenizer.prefix_tokens+tokens],device=device)
    with torch.inference_mode():output=model(features,decoder_input_ids=ids,output_attentions=True,return_dict=True)
    heads=GenerationConfig.from_pretrained(str(assets),local_files_only=True).alignment_heads;offset=len(tokenizer.prefix_tokens)-1
    weights=torch.stack([output.cross_attentions[layer][0,head,offset:offset+len(tokens),:frames]for layer,head in heads]).float().cpu().numpy()
    weights=(weights-weights.mean(axis=-2,keepdims=True))/np.maximum(weights.std(axis=-2,keepdims=True),1e-6)
    weights=median_filter(weights,size=(1,1,7)).mean(axis=0);costs=-np.stack([weights[g].mean(axis=0)for g in groups])
    del model,output,features,ids
    import gc
    gc.collect()
    if device=='cuda':torch.cuda.empty_cache()
    from singing_setup import prepare_source
    runtime=prepare_source();item=next(x for x in inventory['files']if x['file']=='rmvpe.pt');model_file=ENGINE/'singing/models'/item['path']
    if not matches(model_file,item['size'],item['digest'],item['gitBlob']):raise ValueError('RMVPE verification failed')
    spec=importlib.util.spec_from_file_location('chat_reference_rmvpe',runtime/'modules/rmvpe.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    pitch_model=module.RMVPE(str(model_file),is_half=False,device=device)
    with torch.inference_mode():raw=pitch_model.infer_from_audio(librosa.resample(audio,orig_sr=rate,target_sr=16000),thred=.03)
    contour=f0_to_20ms(raw,seconds)
    energy=np.sqrt(np.mean(audio[:frames*480].reshape(frames,480).astype(float)**2,axis=1));quiet0=(energy<.008)&(contour==0);quiet=np.zeros_like(quiet0)
    edges=np.diff(np.r_[False,quiet0,False].astype(int))
    for first,last in zip(np.where(edges==1)[0],np.where(edges==-1)[0]):
        if last-first>=5:quiet[first:last]=True
    path,width=align_states(costs,quiet)
    normalization={'er5':'er2','ge5':'ge4','si5':'si1'}
    phones=['zh_'+normalization.get(p,p)for p in lazy_pinyin(''.join(chars),style=Style.TONE3,neutral_tone_with_five=True)]
    request['referencePhonemeNormalization']={'mapping':normalization,'reason':'released vocabulary lacks these neutral-tone labels; F0 still measured from unchanged speech waveform'}
    entries=[]
    for frame,state0 in enumerate(path):
        rest=state0==0 or(state0-1)%width==width-1;index=None if rest else(int(state0)-1)//width
        if entries and entries[-1]['charIndex']==index:entries[-1]['endFrame']=frame+1
        else:entries.append({'charIndex':index,'startFrame':frame,'endFrame':frame+1})
    if [e['charIndex']for e in entries if e['charIndex']is not None]!=list(range(len(chars))):raise ValueError('Incomplete reference transcript alignment')
    labels=[]
    for e in entries:
        index=e['charIndex'];f=contour[e['startFrame']:e['endFrame']];f=f[f>0]
        labels.append(('<SP>','<SP>','0','1')if index is None else(chars[index],phones[index],str(int(round(librosa.hz_to_midi(np.median(f if len(f)else contour[contour>0]))))),'2'))
    prompt={'index':'same-A-approved-everyday-chat','language':'Mandarin','time':[0,round(seconds*1000)],
        'duration':' '.join(f"{(e['endFrame']-e['startFrame'])*.02:.6f}"for e in entries),'f0':' '.join(f'{v:.3f}'for v in contour)}
    for field,column in [('text',0),('phoneme',1),('note_pitch',2),('note_type',3)]:prompt[field]=' '.join(x[column]for x in labels)
    phone_set=json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt,target[0],phone_set,voice,seconds)
    audit=ROOT/'audit/chat-reference';audit.mkdir(parents=True,exist_ok=True)
    atomic_json(audit/'evidence.json',{'complete':True,'approvedReferenceRecord':str(record),'recordSha256':digest(record),'referenceSha256':digest(reference),
        'referenceText':run['text'],'referenceSeconds':seconds,'referenceCharacters':len(chars),'entries':entries,
        'sourceIsSyntheticSpeechNotRealSinging':True,'targetBaseline':'7D','targetJsonUnchanged':True,'productionAProfileChanged':False,'auditoryReview':'pending'})
    for name,value in [('request.json',request),('prompt.json',[prompt]),('target.json',target)]:atomic_json(audit/name,value);atomic_json(ROOT/'input'/name,value)
    print(json.dumps({'prepared':'7E','approvedSameAChatReferenceSeconds':seconds,'referenceCharacters':len(chars),'targetUnchanged':True}))


if __name__=='__main__':main()
