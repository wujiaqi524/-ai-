"""Prepare the user-confirmed song excerpt as target timing/F0, keeping A as identity."""
import argparse
import gc
import importlib.util
import json
from pathlib import Path

from model_files import atomic_json
from resumable import matches
from singing_convert import reference_voice
from soulx_audition import ENGINE, ROOT, digest, check_prepared_input
from soulx_melody_prepare import f0_to_20ms
from soulx_reference_realign import align_states


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--vocals', type=Path, required=True)
    args = parser.parse_args()
    import numpy as np
    import soundfile as sf
    import librosa
    import torch
    from scipy.ndimage import median_filter
    from pypinyin import lazy_pinyin, Style
    from transformers import WhisperForConditionalGeneration, WhisperTokenizerFast, WhisperFeatureExtractor, GenerationConfig

    source_dir = ENGINE/'singing/diagnostics/wo-men-liang'
    source = json.loads((source_dir/'source.json').read_text(encoding='utf-8'))
    if source['song']['id'] != '003MASv802hpJ7' or not source['decodedAudioVerified']:
        raise ValueError('Expected the verified, user-confirmed song source')
    if digest(source_dir/'source.m4a') != source['localSha256'] or digest(source['excerpt']) != source['excerptSha256']:
        raise ValueError('Song source changed')
    separation = json.loads((args.vocals.parent/'separation.json').read_text(encoding='utf-8'))
    if Path(separation['source']).resolve() != Path(source['excerpt']).resolve() or Path(separation['vocals']).resolve() != args.vocals.resolve():
        raise ValueError('Separation does not belong to this excerpt')
    reference, voice = reference_voice()
    status = json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline = status['scoreMelodyComparison']['result']
    snapshot = Path(baseline['inputSnapshot'])
    for name, checksum in baseline['inputHashes'].items():
        if digest(snapshot/name) != checksum:
            raise ValueError('6H snapshot changed')
    request = json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    prompt = json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))
    audio, rate = sf.read(args.vocals, dtype='float32', always_2d=True)
    audio = audio.mean(axis=1)
    seconds = len(audio)/rate
    if abs(seconds-source['excerptSeconds']) > .02 or not np.isfinite(audio).all():
        raise ValueError('Invalid separated audio')
    frames = round(seconds/.02)
    chars = [c for c in source['lyrics'] if '\u4e00' <= c <= '\u9fff']
    assets = ROOT/'alignment-model'
    inventory = json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    weight = next(x for x in inventory['files'] if x['repo']=='openai/whisper-small' and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/weight['path'],weight['size'],weight['digest'],weight['gitBlob']):
        raise ValueError('Whisper weight failed verification')
    import hashlib
    for item in json.loads((assets/'tokenizer-manifest.json').read_text(encoding='utf-8'))['files']:
        data = (assets/item['path']).read_bytes()
        if len(data)!=item['size'] or hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!=item['oid']:
            raise ValueError('Tokenizer verification failed')
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    model = WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True,attn_implementation='eager').eval().to(device)
    config = GenerationConfig.from_pretrained(str(assets),local_files_only=True)
    model.generation_config = config
    model.generation_config.forced_decoder_ids = None
    tokenizer = WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True,language='zh',task='transcribe')
    tokenizer.set_prefix_tokens(language='zh',task='transcribe',predict_timestamps=False)
    inputs = WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)(librosa.resample(audio,orig_sr=rate,target_sr=16000),sampling_rate=16000,return_tensors='pt')['input_features'].to(device)
    with torch.inference_mode():
        generated = model.generate(inputs,language='zh',task='transcribe',return_timestamps=False,max_new_tokens=100,do_sample=False,num_beams=1)
    transcript = tokenizer.batch_decode(generated,skip_special_tokens=True)[0]
    tokens, groups = [], []
    for char in chars:
        ids = tokenizer.encode(char,add_special_tokens=False)
        groups.append(list(range(len(tokens),len(tokens)+len(ids))))
        tokens.extend(ids)
    ids = torch.tensor([tokenizer.prefix_tokens+tokens],device=device)
    with torch.inference_mode():
        attention = model(inputs,decoder_input_ids=ids,output_attentions=True,return_dict=True)
    offset = len(tokenizer.prefix_tokens)-1
    weights = torch.stack([attention.cross_attentions[layer][0,head,offset:offset+len(tokens),:frames] for layer,head in config.alignment_heads]).float().cpu().numpy()
    weights = (weights-weights.mean(axis=-2,keepdims=True))/np.maximum(weights.std(axis=-2,keepdims=True),1e-6)
    weights = median_filter(weights,size=(1,1,7)).mean(axis=0)
    costs = -np.stack([weights[group].mean(axis=0) for group in groups])
    del model, attention, inputs, generated, ids
    gc.collect()
    if device=='cuda': torch.cuda.empty_cache()

    from singing_setup import prepare_source
    runtime = prepare_source()
    item = next(x for x in inventory['files'] if x['file']=='rmvpe.pt')
    model_file = ENGINE/'singing/models'/item['path']
    if not matches(model_file,item['size'],item['digest'],item['gitBlob']):
        raise ValueError('RMVPE failed verification')
    spec = importlib.util.spec_from_file_location('song_verified_rmvpe',runtime/'modules/rmvpe.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    pitch_model = module.RMVPE(str(model_file),is_half=False,device=device)
    with torch.inference_mode():
        raw = pitch_model.infer_from_audio(librosa.resample(audio,orig_sr=rate,target_sr=16000),thred=.03)
    contour = f0_to_20ms(raw,seconds)
    if not np.any(contour>0) or np.max(contour)>2000:
        raise ValueError('Invalid measured F0')
    at24 = librosa.resample(audio,orig_sr=rate,target_sr=24000)
    energy = np.sqrt(np.mean(at24[:frames*480].reshape(frames,480).astype('float64')**2,axis=1))
    threshold = min(.008,float(np.percentile(energy,95))*.08)
    raw_quiet = (energy<threshold) & (contour==0)
    quiet = np.zeros_like(raw_quiet)
    edges = np.diff(np.r_[False,raw_quiet,False].astype(int))
    for first,last in zip(np.where(edges==1)[0],np.where(edges==-1)[0]):
        if last-first>=5: quiet[first:last]=True
    path,width = align_states(costs,quiet)
    entries = []
    phones = ['zh_'+('er2' if p=='er5' else p) for p in lazy_pinyin(''.join(chars),style=Style.TONE3,neutral_tone_with_five=True)]
    for frame,state in enumerate(path):
        rest = state==0 or (state-1)%width==width-1
        index = None if rest else (int(state)-1)//width
        if entries and entries[-1]['charIndex']==index: entries[-1]['endFrame']=frame+1
        else: entries.append({'charIndex':index,'startFrame':frame,'endFrame':frame+1})
    if [e['charIndex'] for e in entries if e['charIndex'] is not None] != list(range(len(chars))):
        raise ValueError('Incomplete lyric alignment')
    for entry in entries:
        index = entry['charIndex']; first,last = entry['startFrame'],entry['endFrame']
        voiced = contour[first:last]; voiced = voiced[voiced>0]
        entry.update({'text':'<SP>' if index is None else chars[index],
            'phoneme':'<SP>' if index is None else phones[index],
            'pitch':0 if index is None else int(round(librosa.hz_to_midi(np.median(voiced if len(voiced) else contour[contour>0])))),
            'noteType':1 if index is None else 2,'startSeconds':first*.02,'endSeconds':last*.02,
            'pitchFallback':index is not None and len(voiced)==0})
    target = {'index':'wo-men-liang-first-phrases','language':'Mandarin','time':[0,round(seconds*1000)],
        'text':' '.join(e['text'] for e in entries),'phoneme':' '.join(e['phoneme'] for e in entries),
        'note_pitch':' '.join(str(e['pitch']) for e in entries),'note_type':' '.join(str(e['noteType']) for e in entries),
        'duration':' '.join(f"{(e['endFrame']-e['startFrame'])*.02:.6f}" for e in entries),
        'f0':' '.join(f'{x:.3f}' for x in contour)}
    request.update({'lyrics':source['lyrics'],'control':'melody','precision':'float32','synthesisSteps':32,
        'scoreOrigin':'user-confirmed-song-reference','sourceType':'song-timing-and-f0-direct-SVS-with-locked-A-not-source-voice-conversion',
        'songReference':{**source,'separatedVocals':str(args.vocals.resolve()),'separatedVocalsSha256':digest(args.vocals)},
        'targetAlignmentMethod':'per-character Whisper cross-attention and monotonic minimum occupancy with measured quiet rests; automatic, not listening-verified',
        'experiment':{'kind':'song-reference','label':'7A','baselineAudioSha256':baseline['audioSha256'],
            'changed':['target lyrics','target timing from song','target continuous F0 from separated song vocals'],
            'unchanged':['A identity waveform','A reference annotations and F0','seed42','32 steps','CFG3'],
            'limitations':'Target contour may contain separation/pitch extraction errors; no guarantee of clean sound or identical identity; not an isolated precision comparison'}})
    phone_set = json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt[0],target,phone_set,voice,sf.info(reference).duration)
    audit = ROOT/'audit/song-wo-men-liang'; audit.mkdir(parents=True,exist_ok=True)
    np.save(audit/'target-f0-20ms.npy',contour)
    voiced_pair = (contour[:-1]>0)&(contour[1:]>0)
    jumps = np.abs(12*np.log2(np.maximum(contour[1:],1)/np.maximum(contour[:-1],1)))
    atomic_json(audit/'evidence.json',{'complete':True,'source':source,'separation':separation,'unpromptedSourceAsr':transcript,
        'entries':entries,'quietThresholdRms':threshold,'minimumSyllableSeconds':.04,'voicedFrames':int(np.sum(contour>0)),
        'adjacentVoicedJumpsOver7Semitones':int(np.sum(voiced_pair&(jumps>7))),
        'f0MedianHz':float(np.median(contour[contour>0])),'f0SmoothingApplied':False,'pitchShiftSemitones':0,
        'targetWaveformPassedToSynthesizer':False,'accompanimentInOutput':False,'auditoryReview':'pending'})
    for name,value in [('request.json',request),('prompt.json',prompt),('target.json',[target])]:
        atomic_json(audit/name,value); atomic_json(ROOT/'input'/name,value)
    print(json.dumps({'prepared':'7A','seconds':seconds,'characters':len(chars),'rests':sum(e['charIndex'] is None for e in entries),
        'unpromptedSourceAsr':transcript,'largeAdjacentPitchJumps':int(np.sum(voiced_pair&(jumps>7)))},ensure_ascii=True),flush=True)


if __name__=='__main__': main()
