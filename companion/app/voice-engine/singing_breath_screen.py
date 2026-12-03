"""Reject spoken/voiced event candidates; measurements are not breath listening approval."""
import json
from pathlib import Path
import hashlib

from soulx_audition import ENGINE,ROOT,digest
from model_files import atomic_json
from resumable import matches


def main():
    import numpy as np
    import librosa
    import soundfile as sf
    import torch
    from transformers import WhisperForConditionalGeneration,WhisperTokenizerFast,WhisperFeatureExtractor,GenerationConfig
    path=ROOT/'audit/phrase-breath/latest.json'
    status=json.loads(path.read_text(encoding='utf-8'));folder=Path(status['folder'])
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    item=next(x for x in inventory['files']if x['repo']=='openai/whisper-small'and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/item['path'],item['size'],item['digest'],item['gitBlob']):
        raise ValueError('Whisper checkpoint changed')
    assets=ROOT/'alignment-model'
    for item in json.loads((assets/'tokenizer-manifest.json').read_text(encoding='utf-8'))['files']:
        data=(assets/item['path']).read_bytes()
        if len(data)!=item['size']or hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!=item['oid']:
            raise ValueError('Tokenizer verification failed')
    model=WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True).eval().to('cuda')
    model.generation_config=GenerationConfig.from_pretrained(str(assets),local_files_only=True)
    model.generation_config.forced_decoder_ids=None
    tokenizer=WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True)
    extractor=WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)
    reports=[]
    for event in status['events']:
        if digest(event['audio'])!=event['audioSha256']:raise ValueError('Breath event changed')
        samples,rate=sf.read(event['audio'],dtype='float32')
        audio=librosa.resample(samples,orig_sr=rate,target_sr=16000)
        features=extractor(audio,sampling_rate=16000,return_tensors='pt')['input_features'].to('cuda')
        with torch.inference_mode():
            tokens=model.generate(features,language='zh',task='transcribe',return_timestamps=False,max_new_tokens=80,do_sample=False,num_beams=1)
        text=tokenizer.batch_decode(tokens,skip_special_tokens=True)[0]
        # Periodicity is a useful rejection clue for voiced grunts/speech, not a breath detector.
        frames=librosa.util.frame(audio,frame_length=640,hop_length=160).T
        rms=np.sqrt(np.mean(frames**2,axis=1));active=rms>max(.003,float(rms.max())*.1)
        scores=[]
        for frame in frames:
            x=(frame-frame.mean())*np.hanning(len(frame));corr=np.correlate(x,x,mode='full')[len(x)-1:]
            scores.append(float(np.max(corr[32:201])/max(corr[0],1e-12)))
        scores=np.array(scores)
        reports.append({'label':event['label'],'audioSha256':event['audioSha256'],'seconds':len(samples)/rate,
            'unpromptedAsr':text,'activePeriodicFraction':float(np.mean(scores[active]>.5)) if active.any()else 0,
            'periodicityMedian':float(np.median(scores[active])) if active.any()else 0,
            'limitations':'ASR can hallucinate over non-speech; low periodicity is not proof of an inhalation or same-A identity.',
            'auditoryReview':'pending'})
    atomic_json(folder/'event-screening.json',{'reports':reports,'listeningApproval':False})
    print(json.dumps(reports,ensure_ascii=True))


if __name__=='__main__':main()
