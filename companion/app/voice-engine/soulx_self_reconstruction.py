"""Diagnostic singing-to-singing self reconstruction, isolated from locked-A trials."""
from copy import deepcopy
import json
from pathlib import Path
import random
import sys
import time
import uuid
from urllib.parse import quote

from model_files import atomic_json
from singing_convert import reference_voice
from soulx_audition import ENGINE,ROOT,digest,validate_score


def validate_pair(prompt,target,phones,seconds):
    import math
    if prompt!=target:raise ValueError('Self reconstruction requires identical prompt/target metadata')
    duration=validate_score(target,phones)
    if abs(duration-seconds)>.02:raise ValueError('Reference waveform and labels have different durations')
    values=list(map(float,target.get('f0','').split()))
    if len(values)!=round(seconds/.02) or not any(v>0 for v in values) or any(not math.isfinite(v) or not 0<=v<=2000 for v in values):raise ValueError('Invalid self-reconstruction F0')
    return duration


def main():
    import numpy as np
    import soundfile as sf
    import torch
    from omegaconf import OmegaConf
    _,voice=reference_voice()
    profile=ENGINE.parent/'voice-profile.json';profile_sha=digest(profile)
    status_path=ENGINE/'singing/diagnostics/status.json';status_sha=digest(status_path)
    status=json.loads(status_path.read_text(encoding='utf-8'))
    trial=status['scoreSongLocalRhythmComparison']['result'];snapshot=Path(trial['inputSnapshot'])
    for name,sha in trial['inputHashes'].items():
        if digest(snapshot/name)!=sha:raise ValueError('7D metadata changed')
    target=json.loads((snapshot/'target.json').read_text(encoding='utf-8'))[0]
    reconstruction=json.loads((ROOT/'audit/vocoder-roundtrip/latest.json').read_text(encoding='utf-8'))
    pair=next(r for r in reconstruction['reports']if r['label']=='song-vocal')
    for key,sha in [('source','sourceSha256'),('input','inputSha256'),('roundtrip','roundtripSha256')]:
        if digest(pair[key])!=pair[sha]:raise ValueError('Source reconstruction pair changed')
    audio,rate=sf.read(pair['input'],dtype='float32')
    if rate!=24000 or audio.ndim!=1 or not np.isfinite(audio).all():raise ValueError('Expected finite mono 24kHz diagnostic reference')
    manifest=json.loads((ROOT/'source-manifest.json').read_text(encoding='utf-8'));runtime=ROOT/'runtime'/manifest['revision']
    for item in manifest['files']:
        path=(runtime/item['path']).resolve(strict=True)
        if not path.is_relative_to(runtime.resolve())or digest(path)!=item['sha256']:raise ValueError('Pinned code changed')
    model_manifest=json.loads((ROOT/'model-manifest.json').read_text(encoding='utf-8'));model_file=ROOT/'models/model.pt'
    if model_file.stat().st_size!=model_manifest['size']or digest(model_file)!=model_manifest['sha256']:raise ValueError('Model verification failed')
    phones=json.loads((runtime/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    prompt=deepcopy(target);validate_pair(prompt,target,phones,len(audio)/rate)
    output=ROOT/'audit/self-reconstruction'/(time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:6]);output.mkdir(parents=True)
    for name,value in [('prompt.json',[prompt]),('target.json',[target])]:atomic_json(output/name,value)
    sys.path.insert(0,str(runtime))
    from soulxsinger.models.soulxsinger import SoulXSinger
    from soulxsinger.utils.data_processor import DataProcessor
    import soulxsinger.utils.data_processor as processor_module
    def read_wav(file,sample_rate):
        data,r=sf.read(file,dtype='float32')
        if r!=sample_rate or data.ndim!=1:raise ValueError('Unexpected diagnostic waveform')
        return torch.from_numpy(data).unsqueeze(0)
    processor_module.load_wav=read_wav
    device='cuda'if torch.cuda.is_available()else'cpu'
    torch.manual_seed(42);np.random.seed(42);random.seed(42)
    if device=='cuda':
        torch.cuda.manual_seed_all(42);torch.backends.cuda.matmul.allow_tf32=False;torch.backends.cudnn.allow_tf32=False
    model=SoulXSinger(OmegaConf.load(runtime/'soulxsinger/config/soulxsinger.yaml')).eval()
    checkpoint=torch.load(model_file,map_location='cpu',mmap=True,weights_only=True)
    model.load_state_dict(checkpoint['state_dict'],strict=True,assign=True);del checkpoint
    model.float().to(device)
    processor=DataProcessor(hop_size=480,sample_rate=24000,phoneset_path=str(runtime/'soulxsinger/utils/phoneme/phone_set.json'),device=device)
    data={'prompt':processor.process(deepcopy(prompt),pair['input']),'target':processor.process(deepcopy(target),None)}
    captured=[]
    hook=model.vocoder.register_forward_pre_hook(lambda _,args:captured.append(args[0].detach().float().cpu().numpy()))
    try:
        with torch.inference_mode():generated=model.infer(data,auto_shift=False,pitch_shift=0,n_steps=32,cfg=3,control='melody',use_fp16=False)
    finally:hook.remove()
    samples=generated.squeeze().float().cpu().numpy()
    if samples.ndim!=1 or len(samples)!=len(audio)or not np.isfinite(samples).all()or np.max(np.abs(samples))<1e-5:raise ValueError('Invalid self reconstruction output')
    gain=min(1.,.95/float(np.max(np.abs(samples))))
    file=output/'same-singer-self-reconstruction-not-A.wav';sf.write(file,samples*gain,24000,subtype='PCM_16')
    if len(captured)!=1:raise ValueError('Missing generated acoustic representation')
    np.save(output/'generated-normalized-mel.npy',captured[0])
    with torch.inference_mode():source_mel=model.mel(torch.from_numpy(audio).unsqueeze(0).to(device)).transpose(1,2).float().cpu().numpy()
    if captured[0].shape!=source_mel.shape:raise ValueError('Unexpected acoustic frame count')
    mel_difference=float(np.mean(np.abs(captured[0][:,:,2:-2]-source_mel[:,:,2:-2])))
    if digest(profile)!=profile_sha or digest(status_path)!=status_sha:raise ValueError('Production configuration or trials changed during isolated audit')
    record={'complete':True,'purpose':'diagnostic-only-not-A-audition','referenceAndOutputVoice':'Guo-Ding-source-conditioned-not-locked-A',
        'positiveControlStatus':'attempted-not-listening-validated','reference':pair['input'],'referenceSha256':pair['inputSha256'],
        'vocoderRoundtrip':pair['roundtrip'],'vocoderRoundtripSha256':pair['roundtripSha256'],
        'audio':str(file),'audioSha256':digest(file),'seconds':len(samples)/24000,'sampleRate':24000,
        'promptAndTargetMetadataIdentical':True,'metadataSourceTrial':'7D-automatic-timing-not-listening-approved',
        'promptMetadataSha256':digest(output/'prompt.json'),'targetMetadataSha256':digest(output/'target.json'),
        'sourceRevision':manifest['revision'],'modelSha256':model_manifest['sha256'],'precision':'float32','autocastEnabled':False,
        'seed':42,'steps':32,'cfg':3,'autoShift':False,'pitchShift':0,'gain':gain,'independentRmsNormalization':False,
        'sourceMelVsGeneratedMeanAbsoluteError':mel_difference,'metricIsNotNaturalnessScore':True,
        'generatedMel':str(output/'generated-normalized-mel.npy'),'generatedMelSha256':digest(output/'generated-normalized-mel.npy'),
        'AReferenceSha256':voice['referenceSha256'],'AProfileUnchanged':True,'singingTrialsUnchanged':True,
        'vocoderPreviousReviewNotInferred':True,'auditoryReview':'pending','rootCauseEstablished':False,
        'limitations':['Reference and target use the same excerpt: favorable memorization/leakage, not unseen singing ability',
            'Timing/F0 annotations are automatic and can still be wrong','Separated source may retain reverb/accompaniment/artifacts',
            'This control changes identity and reference domain together; it cannot establish a sole cause of A artifacts',
            'Mel differences and file validity do not establish listening naturalness']}
    atomic_json(output/'result.json',record)
    def link(path):return quote(Path(path).resolve().relative_to(ENGINE.parent.resolve()).as_posix(),safe='/')
    doc=ENGINE.parent/'歌声模型自重建排查.md'
    doc.write_text('\n'.join(['# 歌声模型自重建排查','',
        '**本页均为原曲人声的诊断对照，非A声线成品，不会替换A。** 使用同一12.52秒原曲分离人声作为声音参考，目标沿用7D的歌词、时序和音高，测试模型在同歌手、同片段的有利条件下能否保留自然唱感。','',
        '| 步骤 | 试听 | 用途 |','| --- | --- | --- |',
        f'| 1 输入人声 | [原曲分离人声]({link(pair["input"])}) | 先确认源音本身的气息和质感；可能有分离残留 |',
        f'| 2 只经过声音还原 | [前端＋声码器]({link(pair["roundtrip"])}) | 跳过歌声生成；沿用上一轮结果，其听感仍未确认 |',
        f'| 3 经过歌声生成 | [同歌手、同片段重新合成（非A）]({link(file)}) | 参考人声与目标元数据相同，不加伴奏、滤波或吸气音效 |','',
        '依次听1→2→3：在哪一步开始明显出现平、僵硬、金属感或机械颤抖？第3步没有做响度拉平；若只觉得音量不同，不能当作自然度差异。','',
        '若第2步已明显变差，先查前端/声码器；若第2步尚可而第3步明显变差，重点查生成和字音/F0条件。若第3步较自然而A仍人机，再检查A参考和跨音色适配。以上都是排查分支，当前未判定任何一项成立。','',
        '这不是严格的同音色单因素比较：它同时改变了参考域和歌手身份，且参考与目标是同一片段，不能证明模型对新歌的能力，也不能证明A说话参考就是唯一原因。自动歌词时序和F0仍可能出错。','',
        '固定A、7D音频、所有历史反馈均未改；本轮未训练模型，未把郭顶音色设为A，未用本次合成结果反复充当优质歌声参考。','',
        '[返回唱歌试听](唱歌试听.md) · [上一轮声音还原对照](声音还原环节排查.md)','']),encoding='utf-8')
    atomic_json(ROOT/'audit/self-reconstruction/latest.json',{**record,'resultFile':str(output/'result.json'),'document':str(doc)})
    print(json.dumps({'complete':True,'document':str(doc),'seconds':record['seconds'],'melDifference':mel_difference,'AUnchanged':True,'auditoryReview':'pending'}),flush=True)


if __name__=='__main__':main()
