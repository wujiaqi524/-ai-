"""Audit current reference annotations and actual model controls before more auditions."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest
from singing_convert import reference_voice


def annotation_warnings(meta, short_seconds=.06, long_seconds=.8):
    phones = meta['phoneme'].split()
    texts = meta['text'].split()
    durations = list(map(float, meta['duration'].split()))
    if not len(phones) == len(texts) == len(durations):
        raise ValueError('Annotation field lengths differ')
    return [{'index': i, 'text': text, 'seconds': seconds,
             'reason': 'short-syllable-review' if seconds < short_seconds else 'long-syllable-review'}
            for i, (phone, text, seconds) in enumerate(zip(phones, texts, durations))
            if phone not in ('<SP>', '<AP>') and (seconds < short_seconds or seconds > long_seconds)]


def main():
    reference, voice = reference_voice()
    prompt_file = ROOT/'input/prompt.json'
    prompt = json.loads(prompt_file.read_text(encoding='utf-8'))[0]
    request = json.loads((ROOT/'input/request.json').read_text(encoding='utf-8'))
    warnings = annotation_warnings(prompt)
    source_manifest = json.loads((ROOT/'source-manifest.json').read_text(encoding='utf-8'))
    runtime = ROOT/'runtime'/source_manifest['revision']
    relevant = ['soulxsinger/utils/data_processor.py','soulxsinger/models/soulxsinger.py']
    for name in relevant:
        record = next(x for x in source_manifest['files'] if x['path'] == name)
        if digest(runtime/name) != record['sha256']:
            raise ValueError('Audited source no longer matches manifest')
    processor = (runtime/relevant[0]).read_text(encoding='utf-8')
    model = (runtime/relevant[1]).read_text(encoding='utf-8')
    result = {'referenceSha256': voice['referenceSha256'], 'promptSha256': digest(prompt_file),
        'sourceRevision': source_manifest['revision'], 'referenceDomain': 'speech-not-singing',
        'alignmentMethod': request['alignmentMethod'], 'manualAlignmentReviewed': False,
        'warningThresholdsSeconds': {'short': .06, 'long': .8}, 'warnings': warnings,
        'referenceRestCount': prompt['phoneme'].split().count('<SP>'),
        'apMappedToSp': 'replace("<AP>", "<SP>")' in processor,
        'explicitBreathEnergyEmotionArguments': False,
        'inferSignature': next(line.strip() for line in model.splitlines() if 'def infer(' in line),
        'gate': 'review-reference-alignment-before-more-expression-experiments',
        'causeProven': False, 'thresholdsAreHeuristicsNotPhoneticGroundTruth': True}
    folder = ROOT/'audit'; folder.mkdir(exist_ok=True)
    atomic_json(folder/'reference-audit.json', result)
    rows = [f'| {x["index"]+1} | {x["text"]} | {x["seconds"]:.3f} | {"过短，待核查" if x["reason"].startswith("short") else "较长，可能包含尾音或停顿，待核查"} |' for x in warnings]
    document = ['# A参考标注与表达能力审计', '',
        '当前A参考为说话录音，声线文件未改；以下检查不评价实际听感，也不认定异常是怪异感的唯一原因。', '',
        f'参考共{len(prompt["phoneme"].split())}个字音，显式休止符{result["referenceRestCount"]}个；{len(warnings)}处时长需要复查。', '',
        '本次以短于60毫秒或长于800毫秒的字为人工复核候选。这是排查阈值，不是发音合格线；不直接把时长拉匀或挪动。', '',
        '| 序号 | 字 | 当前时长（秒） | 检查意见 |', '| --- | --- | --- | --- |', *rows, '',
        '参考整段有标点和停顿，但自动标注没有显式休止，可能把停顿分给邻近字；需要带波形和录音核对，不能从这个统计直接生成所谓正确时序。', '',
        '已核查固定版本模型：输入控制为字音、时间对齐、音符或F0及参考录音。infer没有独立气息、力度、情绪曲线参数；数据处理把<AP>映射为<SP>，所以添加<AP>并不能获得独立换气控制。', '',
        '结论：先复核参考字音时序、停顿与音高注释，再做一次只换参考标注的对照；保留A录音、谱子及模型参数。若无可靠修正，不继续生成近似试听。', '']
    (folder/'参考标注审计.md').write_text('\n'.join(document), encoding='utf-8')
    print(json.dumps({'complete':True,'warnings':len(warnings),'referenceRests':result['referenceRestCount'],'apMappedToSp':result['apMappedToSp']}))


if __name__ == '__main__':
    main()
