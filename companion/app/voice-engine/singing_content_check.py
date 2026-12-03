"""Unprompted local ASR comparison of existing singing auditions. Not listening approval."""
import json
import argparse
from pathlib import Path

from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest


def normalize(text):
    return ''.join(x for x in text if '\u4e00' <= x <= '\u9fff')


def fold_observed_variants(text):
    # Explicitly limited to the script variants observed in these original lyrics.
    # Keep raw edit distance as well; this is not a general Chinese conversion library.
    return text.translate(str.maketrans({'風':'风','輕':'轻','過':'过','來':'来'}))


def edit_distance(first, second):
    row = list(range(len(second)+1))
    for i, char in enumerate(first, 1):
        following = [i]
        for j, other in enumerate(second, 1):
            following.append(min(following[-1]+1,row[j]+1,row[j-1]+(char!=other)))
        row = following
    return row[-1]


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    labels={'5B':'scoreRhythmComparison','6D':'scoreLegatoComparison','6E':'scoreAlignmentComparison','6F':'scorePitchComparison','6G':'scoreSlurComparison','6H':'scoreMelodyComparison','6H2':'scoreQualityComparison','7A':'scoreSongReferenceComparison','7B':'scoreSongVoicingComparison','7C':'scoreSongPhrasingComparison','7D':'scoreSongLocalRhythmComparison','7E':'scoreChatReferenceComparison'}
    labels['9A']='scoreLocalArticulationComparison'
    labels['9C']='scorePhrasePerformanceComparison'
    parser.add_argument('--labels',nargs='+',choices=tuple(labels),default=['5B','6D','6E'])
    parser.add_argument('--report',choices=('content-check','slur-content-check','melody-content-check','quality-content-check','song-content-check','song-voicing-content-check','song-phrasing-content-check','song-local-rhythm-content-check','chat-reference-content-check','local-articulation-content-check','phrase-performance-content-check'),default='content-check')
    args=parser.parse_args()
    import torch
    import numpy as np
    import librosa
    import soundfile as sf
    from transformers import WhisperForConditionalGeneration, WhisperFeatureExtractor, WhisperTokenizerFast, GenerationConfig
    from resumable import matches
    inventory=json.loads((ENGINE/'singing/model-sources.json').read_text(encoding='utf-8'))
    item=next(x for x in inventory['files'] if x['repo']=='openai/whisper-small' and x['file']=='model.safetensors')
    if not matches(ENGINE/'singing/models'/item['path'],item['size'],item['digest'],item['gitBlob']):
        raise ValueError('ASR model failed verification')
    assets=ROOT/'alignment-model'
    for item in json.loads((assets/'tokenizer-manifest.json').read_text(encoding='utf-8'))['files']:
        file=assets/item['path']
        import hashlib
        data=file.read_bytes()
        if len(data)!=item['size'] or hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()!=item['oid']:
            raise ValueError('ASR tokenizer changed')
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    device='cuda' if torch.cuda.is_available() else 'cpu'
    model=WhisperForConditionalGeneration.from_pretrained(str(ENGINE/'singing/models/whisper-small'),local_files_only=True).eval().to(device)
    model.generation_config=GenerationConfig.from_pretrained(str(assets),local_files_only=True)
    model.generation_config.forced_decoder_ids=None
    tokenizer=WhisperTokenizerFast.from_pretrained(str(assets),local_files_only=True)
    features=WhisperFeatureExtractor.from_pretrained(str(assets),local_files_only=True)
    reports=[]
    for label in args.labels:
        key=labels[label]
        result=status[key]['result']
        if result.get('localDelivery'):
            delivery=result['localDelivery']
            if digest(result['audio'])!=result['audioSha256'] or delivery['sourceGeneratedAudioSha256']!=result['audioSha256']:
                raise ValueError('Local repair generation source changed')
            result={**result,'audio':delivery['audio'],'audioSha256':delivery['audioSha256']}
        if digest(result['audio'])!=result['audioSha256']:
            raise ValueError('Audition audio changed')
        samples,rate=sf.read(result['audio'],dtype='float32')
        if samples.ndim!=1 or not np.isfinite(samples).all():
            raise ValueError('Invalid audition')
        inputs=features(librosa.resample(samples,orig_sr=rate,target_sr=16000),sampling_rate=16000,return_tensors='pt')['input_features'].to(device)
        with torch.inference_mode():
            generated=model.generate(inputs,language='zh',task='transcribe',return_timestamps=False,
                                     max_new_tokens=100,do_sample=False,num_beams=1)
        transcript=tokenizer.batch_decode(generated,skip_special_tokens=True)[0]
        expected,actual=normalize(result['lyrics']),normalize(transcript)
        distance=edit_distance(expected,actual)
        report={'label':label,'audio':result['audio'],'audioSha256':result['audioSha256'],
                'expectedLyrics':result['lyrics'],'unpromptedAsrText':transcript,
                'normalizedExpected':expected,'normalizedAsrText':actual,'characterEditDistance':distance,
                'referenceCharacterCount':len(expected),'characterErrorRate':distance/max(1,len(expected)),
                'observedVariantFoldEditDistance':edit_distance(fold_observed_variants(expected),fold_observed_variants(actual)),
                'singingReviewUnchanged':result['singingReview']}
        reports.append(report)
        print(json.dumps(report,ensure_ascii=False),flush=True)
    folder=ROOT/'audit'/args.report; folder.mkdir(exist_ok=True)
    record={'complete':True,'model':'openai/whisper-small','modelRevision':'973afd24965f72e36ca33b3055d56a652f456b4d',
        'decoder':'Mandarin transcription, greedy, no reference-lyrics prompt',
        'limitations':['Singing ASR can make mistakes','Same Whisper family as reference alignment; not fully independent validation',
                      'Chinese homophones and simplified/traditional variants can inflate CER',
                      'ASR score does not measure naturalness, breaths, timbre identity or listening acceptance'],
        'reports':reports,'auditoryReview':'pending'}
    atomic_json(folder/'results.json',record)
    rows=[f'| {r["label"]} | {r["expectedLyrics"]} | {r["unpromptedAsrText"].replace("|","/")} | {r["characterEditDistance"]}/{r["referenceCharacterCount"]} | {r["observedVariantFoldEditDistance"]}/{r["referenceCharacterCount"]} |'for r in reports]
    text=['# 清唱成品歌词检查','',
          '直接转写成品音频，没有把正确歌词提示给识别模型。统一使用本机Whisper-small和相同解码参数。此检查只提供错漏字排查线索。','',
          '| 版本 | 目标歌词 | 自动识别 | 原始字形距离/字数 | 合并已观察繁简字形后 |','| --- | --- | --- | --- | --- |',*rows,'',
          '表中另列仅合并“風/风、輕/轻、過/过、來/来”四组已观察字形的距离；保留原始距离，避免把繁简差异当作漏字。这不是通用繁简转换，也不合并同音异义字。','',
          '识别模型也会听错歌声；同音字、繁简体会影响字符比较。它与参考对齐使用同类Whisper，不能当作完全独立的外部验证。','',
          '识别正确不证明声音自然、气口合理或音色像A；识别不一致也不证明歌声必然唱错。所有原听感状态保持不变。','']
    (folder/'歌词检查.md').write_text('\n'.join(text),encoding='utf-8')


if __name__=='__main__':
    main()
