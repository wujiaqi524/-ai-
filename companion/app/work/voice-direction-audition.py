"""One optional delivery comparison, same approved voice; no settings writes."""
import json
import sys
from pathlib import Path

engine = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(engine))
from breeze_preview import ROOT, resolve_voice
from breeze_session import BreezeSession
from voice_policy import require_reviewed_voice
from model_files import atomic_json

output = ROOT / 'output' / 'delivery-tune-20261130'
output.mkdir(exist_ok=True)
session = BreezeSession()
records = []
try:
    voice = require_reviewed_voice(resolve_voice())
    for label, instruction in [('baseline', ''), ('relaxed', '像和熟悉的朋友随口聊天，放松自然，不要朗读腔。')]:
        record = session.generate('好呀，你慢慢说，我听着呢。', instruction, voice, output / (label + '.wav'), None)
        record['auditionLabel'] = label
        atomic_json(output / (label + '.json'), record)
        records.append(record)
        print(json.dumps({'label': label, 'durationSeconds': record['durationSeconds'],
            'processSeconds': record['processSeconds'], 'modelReused': record['modelReused']}), flush=True)
    atomic_json(output / 'summary.json', {'complete': True, 'expectedRuns': 2, 'runs': records,
        'auditoryReview': 'pending', 'productionInstructionChanged': False, 'qqConnected': False})
finally:
    session.shutdown()
