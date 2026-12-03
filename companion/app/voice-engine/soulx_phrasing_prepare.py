"""Prepare a phrasing-only 6B score: short internal rests and varied syllable durations."""
import json
from pathlib import Path
from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest, check_prepared_input
from singing_convert import reference_voice


def main():
    status_file = ENGINE / 'singing/diagnostics/status.json'
    status = json.loads(status_file.read_text(encoding='utf-8'))
    baseline = status['scoreStabilityComparison']['result']
    folder = Path(baseline['inputSnapshot'])
    for name, checksum in baseline['inputHashes'].items():
        if digest(folder / name) != checksum:
            raise ValueError('6 baseline input changed')
    request = json.loads((folder / 'request.json').read_text(encoding='utf-8'))
    prompt = json.loads((folder / 'prompt.json').read_text(encoding='utf-8'))
    target = json.loads((folder / 'target.json').read_text(encoding='utf-8'))
    score = target[0]
    old_phones = score['phoneme'].split()
    voiced = [(text, phone, pitch) for text, phone, pitch in zip(score['text'].split(), old_phones, score['note_pitch'].split()) if phone != '<SP>']
    weights = [.28, .44, .24, .38, .40, .46, .90, .28, .40, .30, .40, .44, .56, 1.02]
    rests = {0: .24, 4: .14, 7: .50, 11: .18, 14: .30}
    factor = (8 - sum(rests.values())) / sum(weights)
    entries = []
    for index in range(15):
        if index in rests:
            entries.append(('<SP>', '<SP>', '0', rests[index], '1'))
        if index < 14:
            text, phone, pitch = voiced[index]
            entries.append((text, phone, pitch, round(weights[index] * factor, 6), '2'))
    correction = 8 - sum(x[3] for x in entries)
    last = entries[-1]
    entries[-1] = (*last[:3], last[3] + correction, last[4])
    for name, column in [('text', 0), ('phoneme', 1), ('note_pitch', 2), ('duration', 3), ('note_type', 4)]:
        score[name] = ' '.join(f'{x[column]:.6f}' if column == 3 else x[column] for x in entries)
    score['index'] = 'original-phrase-6B'
    request['experiment'] = {'kind': 'phrase-expression', 'label': '6B', 'baselineAudioSha256': baseline['audioSha256'],
        'changed': ['syllable durations', 'internal phrase rests'],
        'unchanged': ['lyrics', 'voiced phonemes', 'voiced MIDI pitches', 'A reference', 'prompt metadata', 'seed', 'steps', 'cfg', 'total duration'],
        'phrasing': '抬头看看 / 星光亮 // 轻轻说声 / 晚安呀',
        'limitations': 'SP represents score rests; no explicit breath waveform or loudness/emotion control; audible breathing not guaranteed'}
    reference, voice = reference_voice()
    import soundfile as sf
    phones = json.loads((ROOT/'runtime'/baseline['sourceRevision']/'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    check_prepared_input(request, prompt[0], score, phones, voice, sf.info(reference).duration)
    for name, value in [('request.json', request), ('prompt.json', prompt), ('target.json', target)]:
        atomic_json(ROOT/'input'/name, value)
    feedback = '少了点节奏和气口，还有语气节奏停顿'
    status['scoreStabilityComparison'].update(auditoryReview='needs-improvement', userFeedback=feedback)
    status['scoreStabilityComparison']['result'].update(singingReview='needs-improvement', auditoryReview='needs-improvement', userFeedback=feedback)
    atomic_json(status_file, status)
    record = Path(baseline['audio']).parent/'result.json'
    saved = json.loads(record.read_text(encoding='utf-8'))
    atomic_json(record, {**saved, 'singingReview':'needs-improvement', 'auditoryReview':'needs-improvement', 'userFeedback':feedback})
    print(json.dumps({'prepared':'6B','seconds':8,'phrasing':request['experiment']['phrasing']},ensure_ascii=False))


if __name__ == '__main__':
    main()
