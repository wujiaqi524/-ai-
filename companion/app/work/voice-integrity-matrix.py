"""Local synthetic speech diagnostic. Does not select a user voice or send QQ."""
import json
import sys
import tempfile
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(ENGINE))
from breeze_session import BreezeSession
from breeze_preview import resolve_voice, DELIVERIES
from voice_policy import voice_delivery_instruction


def main():
    output = Path(sys.argv[1]).resolve()
    workspace = ENGINE.parents[2].resolve()
    if not output.is_relative_to(workspace) or output == workspace:
        raise ValueError('Diagnostic output must stay within workspace')
    output.mkdir(parents=True, exist_ok=True)
    source = ENGINE.parent / 'voice-profile.json'
    original = source.read_bytes()
    profile = json.loads(original.decode('utf-8'))
    text = ('先把需要带的东西放到一起，再检查钥匙和手机，免得出门以后才发现少了什么。'
            '如果时间还早，就按平常的节奏准备，不用着急，也不用反复检查，最后记得把门关好。')
    boundary = len(sys.argv) > 2 and sys.argv[2] == 'boundary'
    if boundary:
        text = ('今天先把要用的材料整理好，照片单独存一份，名字写清楚，后面找起来会方便些。'
                '时间够的话，再把明天的路线和天气看一眼，确认手机有电，钥匙放在顺手的位置。'
                '准备好了就休息一会儿，不用把每个步骤反复做，出门前再看一遍清单就够了。')
    if len(text) > 120:
        raise ValueError('Diagnostic exceeds actual chat speech budget')
    session = BreezeSession()
    try:
        with tempfile.TemporaryDirectory(prefix='speech-diagnostic-') as temporary:
            copy = Path(temporary) / 'profile.json'
            for entry in profile['voices']:
                if not (entry.get('enabled') and entry.get('technicalVerified')):
                    continue
                if boundary and entry['id'] not in ('library-shaonv-20261130', 'library-yujie-20261130'):
                    continue
                if source.read_bytes() != original:
                    raise RuntimeError('Voice settings changed; diagnostic stopped')
                voice = resolve_voice(entry['id'])
                selected = {**profile, 'voice': {key: entry[key] for key in ('id', 'sha256')}}
                copy.write_text(json.dumps(selected, ensure_ascii=False), encoding='utf-8')
                instruction = voice_delivery_instruction(voice, 'chat', DELIVERIES['chat']['instruction'], copy, text=text)
                folder = output / entry['id']
                folder.mkdir(exist_ok=True)
                if (folder / 'sample.wav').exists():
                    raise RuntimeError('Existing diagnostic retained; choose a new output directory')
                record = session.generate(text, instruction, voice, folder / 'sample.wav', None)
                record.update(qqSent=False, diagnosticOnly=True, subjectiveAccepted=False)
                (folder / 'sample.json').write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding='utf-8')
                print(json.dumps({'voice': entry['id'], 'record': str(folder / 'sample.json'),
                                  'seconds': record['durationSeconds']}), flush=True)
            if source.read_bytes() != original:
                raise RuntimeError('Voice settings changed; diagnostic invalid')
    finally:
        session.close()


if __name__ == '__main__':
    main()
