"""Isolate the verified mel frontend + Vocos path, bypassing singing generation."""
import json
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import quote
from model_files import atomic_json
from singing_convert import reference_voice
from soulx_audition import ENGINE,ROOT,digest


def pair_gain(first,second):
    import numpy as np
    for value in (first,second):
        if value.ndim!=1 or not len(value) or not np.isfinite(value).all():raise ValueError('Invalid mono audio pair')
        if np.max(np.abs(value))<1e-5:raise ValueError('Silent audio pair')
    return min(1.,.95/max(float(np.max(np.abs(first))),float(np.max(np.abs(second)))))


def main():
    import numpy as np
    import librosa
    import soundfile as sf
    import torch
    from omegaconf import OmegaConf
    reference,voice=reference_voice()
    manifest=json.loads((ROOT/'source-manifest.json').read_text(encoding='utf-8'))
    runtime=ROOT/'runtime'/manifest['revision']
    for item in manifest['files']:
        path=(runtime/item['path']).resolve(strict=True)
        if not path.is_relative_to(runtime.resolve()) or digest(path)!=item['sha256']:raise ValueError('Source verification failed')
    model_manifest=json.loads((ROOT/'model-manifest.json').read_text(encoding='utf-8'))
    checkpoint=ROOT/'models/model.pt'
    if checkpoint.stat().st_size!=model_manifest['size'] or digest(checkpoint)!=model_manifest['sha256']:raise ValueError('Model verification failed')
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    singing=status['scoreSongLocalRhythmComparison']['result']
    request=json.loads((Path(singing['inputSnapshot'])/'request.json').read_text(encoding='utf-8'))
    source=request['songReference'];vocal=Path(source['separatedVocals'])
    if digest(vocal)!=source['separatedVocalsSha256'] or digest(singing['audio'])!=singing['audioSha256']:raise ValueError('Audited source changed')
    sys.path.insert(0,str(runtime))
    from soulxsinger.models.modules.mel_transform import MelSpectrogramEncoder
    from soulxsinger.models.modules.vocoder import Vocoder
    config=OmegaConf.load(runtime/'soulxsinger/config/soulxsinger.yaml')
    mel=MelSpectrogramEncoder(config.audio).eval()
    vocoder=Vocoder().eval()
    weights=torch.load(checkpoint,map_location='cpu',mmap=True,weights_only=True)['state_dict']
    mel_state={k[len('mel.'):]:v for k,v in weights.items()if k.startswith('mel.')}
    vocoder_state={k[len('vocoder.'):]:v for k,v in weights.items()if k.startswith('vocoder.')}
    if not mel_state or not vocoder_state:raise ValueError('Missing frontend/vocoder weights')
    mel.load_state_dict(mel_state,strict=True,assign=True)
    vocoder.load_state_dict(vocoder_state,strict=True,assign=True)
    del weights,mel_state,vocoder_state
    device='cuda' if torch.cuda.is_available() else 'cpu'
    if device=='cuda':
        torch.backends.cuda.matmul.allow_tf32=False;torch.backends.cudnn.allow_tf32=False
    mel=mel.float().to(device);vocoder=vocoder.float().to(device)
    folder=ROOT/'audit/vocoder-roundtrip'/(time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:6]);folder.mkdir(parents=True)
    reports=[]
    for label,file,kind in [('A-speaking',reference,'locked-A-synthetic-speech'),('song-vocal',vocal,'Guo-Ding-separated-vocal-not-A')]:
        raw,rate=sf.read(file,dtype='float32',always_2d=True)
        raw=librosa.resample(raw.mean(axis=1),orig_sr=rate,target_sr=24000)
        if len(raw)%480:raise ValueError('Audit source must have whole 20ms frames')
        samples=torch.from_numpy(raw).unsqueeze(0).to(device)
        with torch.inference_mode():
            encoded=mel(samples)
            decoded=vocoder(encoded.transpose(1,2)).squeeze().float().cpu().numpy()
        if decoded.ndim!=1 or len(decoded)!=len(raw):raise ValueError('Vocoder changed duration')
        gain=pair_gain(raw,decoded)
        original=folder/(label+'-input.wav');output=folder/(label+'-roundtrip.wav')
        # One shared peak gain; do not normalize the two signals independently.
        sf.write(original,raw*gain,24000,subtype='PCM_16');sf.write(output,decoded*gain,24000,subtype='PCM_16')
        with torch.inference_mode():decoded_mel=mel(torch.from_numpy(decoded).unsqueeze(0).to(device))
        distance=float(torch.mean(torch.abs(encoded[:,2:-2]-decoded_mel[:,2:-2])).cpu())
        original_rms=float(np.sqrt(np.mean(raw.astype(float)**2)));decoded_rms=float(np.sqrt(np.mean(decoded.astype(float)**2)))
        report={'label':label,'kind':kind,'source':str(file),'sourceSha256':digest(file),
            'input':str(original),'inputSha256':digest(original),'roundtrip':str(output),'roundtripSha256':digest(output),
            'seconds':len(raw)/24000,'sampleRate':24000,'channels':1,'sharedGain':gain,'independentRmsNormalization':False,
            'levelChangeDb':float(20*np.log10(decoded_rms/max(original_rms,1e-12))),
            'normalizedMelMeanAbsoluteError':distance,'metricIsNotNaturalnessScore':True,
            'inputPeak':float(np.max(np.abs(raw*gain))),'outputPeak':float(np.max(np.abs(decoded*gain))),
            'auditoryReview':'pending'}
        reports.append(report)
        print(json.dumps({'completedPair':label,'seconds':report['seconds'],'levelChangeDb':report['levelChangeDb'],'melError':distance}),flush=True)
    record={'complete':True,'sourceRevision':manifest['revision'],'modelSha256':model_manifest['sha256'],
        'precision':'float32','autocastEnabled':False,'device':device,'strictWeightLoading':True,
        'singingGenerationBypassed':True,'sourceLyricsAlignmentAndF0NotUsed':True,'inferenceStepsAndCfgNotUsed':True,
        'lockedAReferenceSha256':voice['referenceSha256'],'AConfigurationChanged':False,
        'songVoiceIsGuoDingNotA':True,'songAccompanimentRemixed':False,'sourceSeparationArtifactsMayRemain':True,
        'postFilteringApplied':False,'reports':reports,'auditoryReview':'pending','rootCauseEstablished':False}
    atomic_json(folder/'result.json',record)
    def link(path):return quote(Path(path).resolve().relative_to(ENGINE.parent.resolve()).as_posix(),safe='/')
    lines=['# 声音还原环节排查试听','',
        '这不是新唱法版本。只把录音转换成模型使用的声学表示，再还原声音，跳过歌词、时序、F0条件和歌声生成。用于判断前端与声码器这一步是否会明显增加机械感。','',
        '| 对照 | 输入录音 | 只经声音还原后 | 时长 |','| --- | --- | --- | --- |']
    for r in reports:
        name='A说话参考'if r['label']=='A-speaking'else'原曲分离人声（郭顶，非A）'
        lines.append(f'| {name} | [输入]({link(r["input"])}) | [还原后]({link(r["roundtrip"])}) | {r["seconds"]:.2f}秒 |')
    lines.extend(['','两份对照分别使用相同单声道24kHz预处理和每对共用的峰值增益，没有分别拉平平均音量。原曲人声经过分离，可能残留混响、伴奏或分离瑕疵；它只用于诊断，不替代A音色参考。','',
        '重点听：还原前后有没有新增金属纹理、粗糙或发声僵硬。原录音本来已有的瑕疵不要归因于这一步。','',
        '如果还原后明显更机械，优先排查声学前端和声码器；如果基本保留输入质感，再重点查歌声生成及A说话参考跨到歌声的适配。两种结果都需要试听，数字误差不能直接确定根因。也不能由重建成功就证明声码器对生成声学特征没有问题。','',
        '固定A及7D未改，7D节奏仍待反馈。本轮没有训练模型、添加吸气音效或宣称音色已修复。',''])
    if (ENGINE.parent/'歌声模型自重建排查.md').is_file():
        lines.extend(['[后续：原曲人声→声音还原→歌声生成三步对照（非A）](歌声模型自重建排查.md)', ''])
    document=ENGINE.parent/'声音还原环节排查.md';document.write_text('\n'.join(lines),encoding='utf-8')
    atomic_json(ROOT/'audit/vocoder-roundtrip/latest.json',{**record,'resultFile':str(folder/'result.json'),'document':str(document)})
    print(json.dumps({'complete':True,'document':str(document),'pairs':len(reports),'listeningApproval':'pending'}),flush=True)


if __name__=='__main__':main()
