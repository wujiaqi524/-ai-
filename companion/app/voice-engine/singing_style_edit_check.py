"""Check an isolated ACE style edit before offering it as an A-voice audition."""
import argparse
import importlib.util
import json
from pathlib import Path
import time
from model_files import atomic_json
from soulx_audition import ENGINE,ROOT,digest
from resumable import matches
from singing_task import run_stage
from soulx_melody_prepare import f0_to_20ms
from singing_content_check import normalize,edit_distance


def ensure_reprocessing_allowed(status):
    """Technical rechecks must not erase a listener's decision."""
    if status.get('routePaused') or status.get('auditoryReview', 'pending') != 'pending':
        raise ValueError('This audition has listener feedback or is paused; preserve it and use a new isolated job for changed audio')


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--job',type=Path,required=True);args=parser.parse_args()
    ace=ENGINE/'singing/ace';folder=args.job.resolve(strict=True)
    if folder.parent!=(ace/'style-edit').resolve():raise ValueError('Use an isolated style-edit job')
    status=json.loads((folder/'status.json').read_text(encoding='utf-8'))
    ensure_reprocessing_allowed(status)
    import numpy as np
    import soundfile as sf
    import librosa
    import torch
    if digest(status['source'])!=status['sourceSha256']or digest(folder/'request.json')!=status['requestSha256']:raise ValueError('Style edit source/request changed')
    baseline=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))['scoreChatReferenceComparison']['result']
    if status['sourceSha256']!=baseline['audioSha256']or status['sourceSavedVoice']!=baseline['savedVoice']:raise ValueError('Style edit no longer corresponds to the accepted A source')
    original,source_rate=sf.read(status['source'],dtype='float32')
    if source_rate!=24000 or original.ndim!=1:raise ValueError('Expected original mono A source')
    raw=folder/'request0.wav';raw_audio,raw_rate=sf.read(raw,dtype='float32',always_2d=True)
    if not np.isfinite(raw_audio).all()or abs(len(raw_audio)/raw_rate-len(original)/24000)>.1:raise ValueError('Invalid raw style-edit audio')
    status.update({'stage':'vocals-isolation','rawAudio':str(raw),'rawAudioSha256':digest(raw),'rawSeconds':len(raw_audio)/raw_rate});atomic_json(folder/'status.json',status)
    separation=run_stage([str(ENGINE/'singing/env/Scripts/python.exe'),'-u',str(ENGINE/'singing_separate.py'),'--source',str(raw)],folder/'separation.log',deadline=time.monotonic()+120)
    status['separation']=separation;status['stage']='content-check';atomic_json(folder/'status.json',status)
    a,rate=sf.read(separation['vocals'],dtype='float32',always_2d=True);a=librosa.resample(a.mean(axis=1),orig_sr=rate,target_sr=24000)
    if len(a)<len(original):raise ValueError('Edited vocal shorter than reference')
    trimmed=len(a)-len(original);a=a[:len(original)]
    if not np.isfinite(a).all()or np.max(np.abs(a))<1e-5:raise ValueError('Invalid edited vocal')
    gain=min(1.,.95/float(np.max(np.abs(a))));a*=gain
    file=folder/(status['label']+'-casual-style-edit-vocals.wav');sf.write(file,a,24000,subtype='PCM_16')
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    from singing_setup import prepare_source
    runtime=prepare_source();item=next(x for x in inventory['files']if x['file']=='rmvpe.pt');weight=ENGINE/'singing/models'/item['path']
    if not matches(weight,item['size'],item['digest'],item['gitBlob']):raise ValueError('Pitch model verification failed')
    spec=importlib.util.spec_from_file_location('style_edit_pitch_check',runtime/'modules/rmvpe.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    model=module.RMVPE(str(weight),is_half=False,device='cuda')
    curves=[]
    for samples in (original,a):
        with torch.inference_mode():raw_f0=model.infer_from_audio(librosa.resample(samples,orig_sr=24000,target_sr=16000),thred=.03)
        curves.append(f0_to_20ms(raw_f0,len(samples)/24000))
    f,g=curves;shared=(f>0)&(g>0);signed=12*np.log2(g[shared]/f[shared]);median_abs=float(np.median(np.abs(signed)))if shared.any()else 99.
    np.savez(folder/'pitch-check.npz',source=f,edited=g)
    from transformers import WhisperForConditionalGeneration,WhisperFeatureExtractor,WhisperTokenizerFast,GenerationConfig
    item=next(x for x in inventory['files']if x['repo']=='openai/whisper-small'and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/item['path'],item['size'],item['digest'],item['gitBlob']):raise ValueError('ASR model verification failed')
    assets=ROOT/'alignment-model'
    import hashlib
    for item in json.loads((assets/'tokenizer-manifest.json').read_text(encoding='utf-8'))['files']:
        data=(assets/item['path']).read_bytes()
        if len(data)!=item['size']or hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!=item['oid']:raise ValueError('ASR tokenizer changed')
    asr=WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True).eval().to('cuda')
    asr.generation_config=GenerationConfig.from_pretrained(str(assets),local_files_only=True);asr.generation_config.forced_decoder_ids=None
    feature=WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)(librosa.resample(a,orig_sr=24000,target_sr=16000),sampling_rate=16000,return_tensors='pt')['input_features'].to('cuda')
    with torch.inference_mode():tokens=asr.generate(feature,language='zh',task='transcribe',return_timestamps=False,max_new_tokens=100,do_sample=False,num_beams=1)
    transcript=WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True).batch_decode(tokens,skip_special_tokens=True)[0]
    expected=json.loads((folder/'request.json').read_text(encoding='utf-8'))['lyrics'];distance=edit_distance(normalize(expected),normalize(transcript))
    eligible=median_abs<=3 and int(shared.sum())>=100 and distance<=10
    status.update({'complete':True,'stage':'awaiting-listening'if eligible else'not-recommended-content-check','audio':str(file),'audioSha256':digest(file),
        'seconds':len(a)/24000,'sampleRate':24000,'channels':1,'gain':gain,'extraTailTrimmedSeconds':trimmed/24000,
        'noTimeStretchApplied':True,'accompanimentRemixed':False,'vocalsExtracted':True,'possibleSeparationResidue':True,
        'outputIdentityReview':'pending','casualDeliveryReview':'pending','auditoryReview':'pending','recommendationEligible':eligible,
        'checks':{'voicedFramesInCommon':int(shared.sum()),'medianAbsolutePitchDifferenceSemitones':median_abs,
            'unpromptedAsr':transcript,'expectedLyrics':expected,'characterEditDistance':distance,'referenceCharacterCount':len(normalize(expected)),
            'metricsAreNotListeningApproval':True,'screeningThresholdsAreHeuristics':True},
        'pitchEvidenceSha256':digest(folder/'pitch-check.npz'),'AProfileUnchanged':digest(ENGINE.parent/'voice-profile.json')==status['AProfileSha256']})
    atomic_json(folder/'status.json',status);atomic_json(ace/'style-edit/latest.json',{**status,'resultFile':str(folder/'status.json')})
    print(json.dumps({'complete':True,'label':status['label'],'eligibleForListening':eligible,'pitchMedianAbs':median_abs,'sharedVoicedFrames':int(shared.sum()),'asrDistance':distance,'characters':len(normalize(expected)),'transcript':transcript},ensure_ascii=True))


if __name__=='__main__':main()
