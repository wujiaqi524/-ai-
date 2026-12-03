"""Keep all voice identities; compare a lighter direction with existing samples."""
import json
import sys
from pathlib import Path
engine = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(engine))
from breeze_preview import ROOT, resolve_voice
from breeze_session import BreezeSession
from model_files import atomic_json

profile = json.loads((engine.parent / 'voice-profile.json').read_text(encoding='utf-8'))
output = ROOT / 'output' / 'everyday-phrasing-20261130'
output.mkdir(exist_ok=True)
direction = 'Just reply casually to a friend in Mandarin, as if continuing an ordinary chat. Loose, easy phrasing; say the sentence in one natural flow.'
text = '好呀，那就这么说定了，等你忙完我们再聊。'
ids = ['spoken-sweet-v2-20261130', 'spoken-casual-v2-20261130', 'library-yujie-20261130', 'library-shaoyu-20261130']
results = []
session = BreezeSession()
try:
    for voice_id in ids:
        entry = next(voice for voice in profile['voices'] if voice['id'] == voice_id)
        voice = resolve_voice(voice_id)
        record = session.generate(text, direction, voice, output / (voice_id + '.wav'), None)
        record.update(voiceLabel=entry['label'], previousSample=entry['sample'], previousInstruction=entry['deliveryInstructions']['chat'])
        atomic_json(Path(record['audio']).with_suffix('.json'), record)
        results.append(record)
        atomic_json(output / 'summary.json', {'complete': len(results) == len(ids), 'expectedRuns': len(ids),
            'runs': results, 'text': text, 'instruction': direction, 'voiceFilesChanged': False,
            'qqConnected': False, 'subjectiveEverydayDeliveryAccepted': False})
        print(json.dumps({'voice': entry['label'], 'durationSeconds': record['durationSeconds'],
            'sameSavedVoice': True, 'modelReused': record['modelReused']}), flush=True)
finally:
    session.shutdown()
