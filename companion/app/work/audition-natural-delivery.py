"""Same approved timbres, same words/seed; compare only delivery instruction."""
import json
import sys
from pathlib import Path
engine = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(engine))
from breeze_preview import ROOT, resolve_voice
from breeze_session import BreezeSession
from model_files import atomic_json

directory = ROOT / 'output' / 'natural-delivery-20261130'
directory.mkdir(exist_ok=True)
text = '好呀，那就这么说定了，等你忙完我们再聊。'
cases = [
    ('spoken-sweet-v2-20261130', 'sweet', '软甜贴耳',
     'Casual Mandarin voice message to a close friend. Relaxed connected speech, gentle natural emphasis, short pauses between thoughts, easy sentence endings.'),
    ('spoken-casual-v2-20261130', 'casual', '清糯日常',
     'Spontaneous everyday Mandarin conversation. Speak in connected phrases with natural emphasis and short pauses, relaxed and unhurried, like replying to a friend.'),
]
session, records = BreezeSession(), []
try:
    for voice_id, slug, label, instruction in cases:
        voice = resolve_voice(voice_id)
        for variant, direction in [('before', ''), ('natural', instruction)]:
            file = directory / (slug + '-' + variant + '.wav')
            record = session.generate(text, direction, voice, file, None)
            record.update(variant=variant, voiceLabel=label, samplePurpose='delivery-comparison')
            atomic_json(file.with_suffix('.json'), record)
            records.append(record)
            atomic_json(directory / 'summary.json', {'complete': len(records) == 4, 'expectedRuns': 4,
                'runs': records, 'text': text, 'voiceFilesChanged': False, 'qqConnected': False,
                'subjectiveNaturalnessAccepted': False})
            print(json.dumps({'voice': label, 'variant': variant, 'durationSeconds': record['durationSeconds'],
                'processSeconds': record['processSeconds'], 'sameVoiceIdentity': True}), flush=True)
finally:
    session.shutdown()
