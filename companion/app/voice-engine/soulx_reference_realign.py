"""Create an automatic reference-alignment candidate with explicit measured quiet regions."""
import json
from pathlib import Path

from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest, check_prepared_input
from singing_convert import reference_voice


def align_states(char_cost, quiet, minimum_frames=2):
    """Monotonic characters with minimum frame occupancy and optional between-character silence."""
    import numpy as np
    chars, frames = char_cost.shape
    if frames < chars*minimum_frames:
        raise ValueError('Not enough audio frames for transcript')
    # Each char has min occupancy substates, followed by an optional silence state.
    width = minimum_frames+1
    count = 1 + chars*width
    costs = np.full((count, frames), np.inf)
    back = np.full((count, frames), -1, dtype=np.int16)
    rest_cost = np.where(quiet, .1, 12.)
    state_cost = np.empty((count, frames))
    state_cost[0] = rest_cost
    for i in range(chars):
        first = 1+i*width
        for sub in range(minimum_frames):
            state_cost[first+sub] = char_cost[i] + np.where(quiet, 12., 0.)
        state_cost[first+minimum_frames] = rest_cost
    costs[0,0] = state_cost[0,0]
    costs[1,0] = state_cost[1,0]
    for t in range(1,frames):
        for state in range(count):
            previous = []
            is_rest = state == 0 or (state-1)%width == minimum_frames
            last_char_substate = state > 0 and (state-1)%width == minimum_frames-1
            if is_rest or last_char_substate:
                previous.append(state)
            if state:
                previous.append(state-1)
            if state > 1 and (state-1)%width == 0:
                previous.append(state-2)  # Skip an optional intervening rest.
            best = min(previous,key=lambda p:costs[p,t-1])
            costs[state,t] = costs[best,t-1]+state_cost[state,t]
            back[state,t] = best
    state = min((count-1,count-2),key=lambda x:costs[x,-1])
    if not np.isfinite(costs[state,-1]):
        raise ValueError('No complete monotonic alignment')
    path = []
    for t in range(frames-1,-1,-1):
        path.append(state)
        state = int(back[state,t]) if t else -1
    return np.array(path[::-1]), width


def main():
    import numpy as np
    import torch
    import soundfile as sf
    import librosa
    from scipy.ndimage import median_filter
    from transformers import WhisperForConditionalGeneration, WhisperTokenizerFast, WhisperFeatureExtractor, GenerationConfig
    reference, voice = reference_voice()
    status = json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline = status['scoreLegatoComparison']['result']
    snapshot = Path(baseline['inputSnapshot'])
    for name, checksum in baseline['inputHashes'].items():
        if digest(snapshot/name) != checksum:
            raise ValueError('6D input snapshot changed')
    request = json.loads((snapshot/'request.json').read_text(encoding='utf-8'))
    old_prompt = json.loads((snapshot/'prompt.json').read_text(encoding='utf-8'))[0]
    target = json.loads((snapshot/'target.json').read_text(encoding='utf-8'))
    chars = old_prompt['text'].split()
    audio,rate = sf.read(reference,dtype='float32')
    if audio.ndim != 1 or rate != 24000:
        raise ValueError('Expected the unchanged mono 24kHz reference')
    assets = ROOT/'alignment-model'
    tokenizer = WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True,language='zh',task='transcribe')
    tokenizer.set_prefix_tokens(language='zh',task='transcribe',predict_timestamps=False)
    tokens, groups = [], []
    for char in chars:
        ids = tokenizer.encode(char,add_special_tokens=False)
        groups.append(list(range(len(tokens),len(tokens)+len(ids))))
        tokens.extend(ids)
    # Per-character tokenization prevents a shared Chinese word token from assigning identical
    # start times to multiple characters, the source of several old 20ms fallbacks.
    from resumable import matches
    inventory = json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    weight = next(x for x in inventory['files'] if x['repo']=='openai/whisper-small' and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/weight['path'],weight['size'],weight['digest'],weight['gitBlob']):
        raise ValueError('Alignment model failed verification')
    model = WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True,attn_implementation='eager').eval().to('cuda')
    ids = torch.tensor([tokenizer.prefix_tokens+tokens],device='cuda')
    features = WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)(librosa.resample(audio,orig_sr=rate,target_sr=16000),sampling_rate=16000,return_tensors='pt')['input_features'].to('cuda')
    with torch.inference_mode():
        output = model(features,decoder_input_ids=ids,output_attentions=True,return_dict=True)
    heads = GenerationConfig.from_pretrained(str(assets),local_files_only=True).alignment_heads
    frames = len(audio)//480
    offset = len(tokenizer.prefix_tokens)-1
    attn = torch.stack([output.cross_attentions[layer][0,head,offset:offset+len(tokens),:frames] for layer,head in heads]).float().cpu().numpy()
    attn = (attn-attn.mean(axis=-2,keepdims=True))/np.maximum(attn.std(axis=-2,keepdims=True),1e-6)
    attn = median_filter(attn,size=(1,1,7)).mean(axis=0)
    character_attention = np.stack([attn[group].mean(axis=0) for group in groups])
    energy = np.sqrt(np.mean(audio[:frames*480].reshape(frames,480).astype('float64')**2,axis=1))
    quiet_threshold = .008
    raw_quiet = energy < quiet_threshold
    quiet = np.zeros_like(raw_quiet)
    edges = np.diff(np.r_[False,raw_quiet,False].astype(int))
    for start,end in zip(np.where(edges==1)[0],np.where(edges==-1)[0]):
        if end-start >= 5:  # at least 100ms, avoiding most brief consonantal closures
            quiet[start:end] = True
    path,width = align_states(-character_attention,quiet)
    old_phones = old_prompt['phoneme'].split()
    old_pitches = old_prompt['note_pitch'].split()
    entries = []
    for frame,state in enumerate(path):
        rest = state==0 or (state-1)%width==width-1
        char_index = None if rest else (int(state)-1)//width
        label = ('<SP>','<SP>','0','1') if rest else (chars[char_index],old_phones[char_index],old_pitches[char_index],'2')
        if entries and entries[-1]['label']==label and entries[-1]['charIndex']==char_index:
            entries[-1]['endFrame'] = frame+1
        else:
            entries.append({'label':label,'charIndex':char_index,'startFrame':frame,'endFrame':frame+1})
    for entry in entries:
        entry['startSeconds'] = entry['startFrame']*.02
        entry['endSeconds'] = entry['endFrame']*.02
        entry['durationSeconds'] = entry['endSeconds']-entry['startSeconds']
        entry['meanRms'] = float(energy[entry['startFrame']:entry['endFrame']].mean())
    if [x['charIndex'] for x in entries if x['charIndex'] is not None] != list(range(len(chars))):
        raise ValueError('Incomplete or duplicated transcript alignment')
    prompt = {**old_prompt,'index':'A-reference-automatic-realignment-candidate'}
    for name,col in [('text',0),('phoneme',1),('note_pitch',2),('note_type',3)]:
        prompt[name] = ' '.join(x['label'][col] for x in entries)
    prompt['duration'] = ' '.join(f'{x["durationSeconds"]:.6f}' for x in entries)
    # Isolate timing/rest changes: keep original non-rest pitch annotations, don't mix YIN changes in.
    request['alignmentMethod'] = 'per-character Whisper cross-attention plus monotonic duration states and RMS-supported optional rests; automatic candidate, not manually verified'
    request['legacyReferenceAlignment'] = request.pop('referenceAlignment', [])
    request['referenceAlignment'] = [{'char':x['label'][0], 'start':x['startSeconds'], 'end':x['endSeconds']} for x in entries]
    request['experiment'] = {'kind':'reference-alignment','label':'6E','baselineAudioSha256':baseline['audioSha256'],
        'changed':['reference syllable timing','reference rest labels'],
        'unchanged':['reference waveform/hash','target score and lyrics','non-rest reference pitches','model','seed','steps','cfg'],
        'limitations':'heuristic automatic alignment, not phonetic ground truth; no auditory approval'}
    runtime = ROOT/'runtime'/baseline['sourceRevision']
    phone_set = json.loads((runtime/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request,prompt,target[0],phone_set,voice,len(audio)/rate)
    audit = ROOT/'audit'/'realignment'; audit.mkdir(parents=True,exist_ok=True)
    details = {'complete':True,'referenceSha256':voice['referenceSha256'],'baselinePromptSha256':baseline['inputHashes']['prompt.json'],
        'baselineTargetSha256':baseline['inputHashes']['target.json'],'quietThresholdRms':quiet_threshold,'frameSeconds':.02,
        'method':request['alignmentMethod'],'manualReview':False,'oldShortSyllables':sum(float(d)<.06 for d in old_prompt['duration'].split()),
        'newShortSyllables':sum(x['durationSeconds']<.06-1e-8 for x in entries if x['charIndex'] is not None),
        'restCount':sum(x['charIndex'] is None for x in entries),'entries':entries,
        'minDurationConstraintSeconds':.04,'shortCountReductionIsNotQualityProof':True}
    atomic_json(audit/'alignment-evidence.json',details)
    for name,value in [('request.json',request),('prompt.json',[prompt]),('target.json',target)]:
        atomic_json(audit/name,value)
    # No need to discard baseline annotation: only replace current generation inputs.
    for name in ('request.json','prompt.json','target.json'):
        from shutil import copy2
        copy2(audit/name,ROOT/'input'/name)
    print(json.dumps({'prepared':'6E','restCount':details['restCount'],'oldShort':details['oldShortSyllables'],'newShort':details['newShortSyllables']}))


if __name__ == '__main__':
    main()
