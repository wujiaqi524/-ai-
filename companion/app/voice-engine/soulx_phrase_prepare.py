"""New original Chinese phrase, keeping the accepted 5B score timing and voice."""
import json
from pathlib import Path

from pypinyin import lazy_pinyin, Style
from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest, check_prepared_input
from singing_convert import reference_voice


def main():
    status = json.loads((ENGINE / 'singing/diagnostics/status.json').read_text(encoding='utf-8'))
    baseline = status['scoreRhythmComparison']['result']
    if baseline.get('singingReview') != 'acceptable-for-further-testing':
        raise ValueError('Expected the user-accepted 5B baseline')
    snapshot = Path(baseline['inputSnapshot'])
    for name, checksum in baseline['inputHashes'].items():
        if digest(snapshot / name) != checksum:
            raise ValueError('5B input snapshot changed')
    request = json.loads((snapshot / 'request.json').read_text(encoding='utf-8'))
    prompt = json.loads((snapshot / 'prompt.json').read_text(encoding='utf-8'))
    target = json.loads((snapshot / 'target.json').read_text(encoding='utf-8'))
    phrase = '抬头看看星光亮轻轻说声晚安呀'
    phones = ['zh_' + phone for phone in lazy_pinyin(phrase, style=Style.TONE3, neutral_tone_with_five=True)]
    target[0]['text'] = '<SP> ' + ' '.join(phrase[:7]) + ' <SP> ' + ' '.join(phrase[7:]) + ' <SP>'
    target[0]['phoneme'] = ' '.join(['<SP>'] + phones[:7] + ['<SP>'] + phones[7:] + ['<SP>'])
    target[0]['index'] = 'original-phrase-stability-6'
    request['lyrics'] = '抬头看看星光亮，轻轻说声晚安呀。'
    request['experiment'] = {'kind': 'phrase-stability', 'label': '6', 'baselineAudioSha256': baseline['audioSha256'],
        'changed': ['lyrics', 'phonemes'], 'unchanged': ['A reference', 'prompt annotation', 'score pitches', 'durations', 'seed', 'steps', 'cfg'],
        'purpose': '验证另一段中文是否保持自然咬字与A音色；不是指定歌曲翻唱'}
    runtime = ROOT / 'runtime' / baseline['sourceRevision']
    phone_set = json.loads((runtime / 'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    reference, voice = reference_voice()
    import soundfile as sf
    seconds = check_prepared_input(request, prompt[0], target[0], phone_set, voice, sf.info(reference).duration)
    for name, value in [('request.json', request), ('prompt.json', prompt), ('target.json', target)]:
        atomic_json(ROOT / 'input' / name, value)
    print(json.dumps({'prepared': '6', 'seconds': seconds}, ensure_ascii=False))


if __name__ == '__main__':
    main()
