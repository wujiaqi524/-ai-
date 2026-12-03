"""Extract identical tail windows and measure narrow-band RMS continuity, without effects."""
import json
from pathlib import Path
from urllib.parse import quote

from model_files import atomic_json
from soulx_audition import ENGINE,ROOT,digest


def boundary_rms(samples,rate,boundary,radius=.15):
    import numpy as np
    if samples.ndim!=1 or not np.isfinite(samples).all() or len(samples)<rate:
        raise ValueError('Expected finite mono audio of at least one second')
    block=round(rate*.01)
    frames=len(samples)//block
    rms=np.sqrt(np.mean(samples[:frames*block].reshape(frames,block).astype('float64')**2,axis=1))
    centers=(np.arange(frames)+.5)*block/rate
    window=rms[np.abs(centers-boundary)<=radius]
    if not len(window):
        raise ValueError('Boundary outside audio')
    median=float(np.median(window))
    threshold=max(1e-5,median*.05)
    low=window<threshold
    longest=run=0
    for value in low:
        run=run+1 if value else 0
        longest=max(longest,run)
    return {'windowSeconds':[boundary-radius,boundary+radius], 'rmsFrameSeconds':block/rate,
            'minimumRms':float(np.min(window)), 'medianRms':median,
            'nearSilentThresholdRms':threshold,'nearSilentFrames':int(low.sum()),
            'longestNearSilentRunSeconds':longest*block/rate,
            'meaning':'local RMS only; cannot determine repeated articulation, glottal behavior or naturalness'}


def main():
    import numpy as np
    import soundfile as sf
    status=json.loads((ENGINE/'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline=status['scorePitchComparison']['result']; candidate=status['scoreSlurComparison']['result']
    score_path=Path(candidate['inputSnapshot'])/'target.json'
    if digest(score_path)!=candidate['inputHashes']['target.json']:
        raise ValueError('Slur score changed')
    score=json.loads(score_path.read_text(encoding='utf-8'))[0]
    times=[0.]
    for duration in map(float,score['duration'].split()):
        times.append(times[-1]+duration)
    slur_index=score['note_type'].split().index('3')
    boundary=times[slur_index]
    # Fixed score-aligned context around the last three lyric syllables, same window for both audio files.
    lyrics=[i for i,t in enumerate(score['note_type'].split()) if t=='2']
    start=max(0.,times[lyrics[-3]]-.15)
    end=min(candidate['durationSeconds'],times[slur_index+1]+.15)
    folder=ROOT/'audit/slur-review'; folder.mkdir(parents=True,exist_ok=True)
    reports=[]
    for label,result in [('6F',baseline),('6G',candidate)]:
        if digest(result['audio'])!=result['audioSha256']:
            raise ValueError('Source audio changed')
        samples,rate=sf.read(result['audio'],dtype='float32')
        first,last=round(start*rate),round(end*rate)
        excerpt=samples[first:last]
        output=folder/(label+'-tail.wav')
        if output.exists():
            existing,existing_rate=sf.read(output,dtype='float32')
            if existing_rate!=rate or not np.array_equal(existing,excerpt):
                raise ValueError('Existing review excerpt differs from source')
        else:
            sf.write(output,excerpt,rate,subtype='PCM_16')
        saved,saved_rate=sf.read(output,dtype='float32')
        if saved_rate!=rate or not np.array_equal(saved,excerpt):
            raise ValueError('Review extraction must preserve exact decoded PCM samples')
        report={'label':label,'source':result['audio'],'sourceSha256':result['audioSha256'],
            'excerpt':str(output),'excerptSha256':digest(output),'startSeconds':first/rate,'endSeconds':last/rate,
            'excerptSeconds':len(saved)/rate,'sampleRate':rate,'sourcePcmPreservedExactly':True,
            'boundary':boundary_rms(samples,rate,boundary),'auditoryReview':'pending'}
        reports.append(report)
    data={'complete':True,'scoreBoundarySeconds':boundary,'reports':reports,
        'limitations':['Score alignment is not measured phoneme alignment','Near-silence detection is not breath or articulation judgment',
                      'No F0 or timbre similarity is inferred from RMS','No listening approval is implied'],
        'audioWasNotNormalizedFadedPitchShiftedOrTimeStretched':True}
    atomic_json(folder/'results.json',data)
    rows=[f'| [{r["label"]}句尾]({quote(Path(r["excerpt"]).name)}) | {r["startSeconds"]:.2f}–{r["endSeconds"]:.2f}秒 | {r["excerptSeconds"]:.2f}秒 | {r["boundary"]["longestNearSilentRunSeconds"]:.2f}秒 |' for r in reports]
    lines=['# 6F/6G句尾集中对照','',
        '先听这两段，再回到完整音频判断。两段从原音频相同位置截取，PCM样本完全一致，未调音量、音高、速度或添加淡入淡出。','',
        '| 片段 | 原音频位置 | 片段时长 | 连音边界附近最长低能量连续段 |','| --- | --- | --- | --- |',*rows,'',
        f'谱面连音交界为{boundary:.2f}秒，统计前后各0.15秒的10毫秒RMS；低能量阈值为局部中位RMS的5%（至少0.00001）。这是本次排查用的阈值，不是音质标准。','',
        '关注句尾的“呀”：有没有多起一个字头、是否被切开、收尾是否自然、声线是否仍像A。谱面时间未等同于已测准的实际字音边界，片段可能带前一字的尾巴。','',
        '低能量连续段为0不证明没有重起字头或没有机械感；RMS不能判断真人呼吸、发声技巧或音色身份。两版听感仍待审核。','']
    (folder/'句尾集中对照.md').write_text('\n'.join(lines),encoding='utf-8')
    print(json.dumps({'complete':True,'boundarySeconds':boundary,
        'excerptSeconds':[r['excerptSeconds']for r in reports],
        'longestNearSilentRuns':[r['boundary']['longestNearSilentRunSeconds']for r in reports]}))


if __name__=='__main__':
    main()
