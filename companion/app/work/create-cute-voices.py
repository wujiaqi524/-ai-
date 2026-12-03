"""Create original adult cute voices and fixed-reference samples, no QQ sends."""
import hashlib
import json
from pathlib import Path
import sys

engine = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(engine))
from breeze_preview import ROOT, MODEL, VOICES, prepare_runtime, generate_preview, resolve_voice, run_cli
from model_files import atomic_json

batch = ROOT / 'output' / 'cute-voices-20261130'
batch.mkdir(exist_ok=True)
cli = prepare_runtime()
reference_text = '你回来啦，今天有没有遇到什么好玩的事呀？慢慢跟我说，我在听呢。'
sample_text = '好呀，那就这么说定啦，等你忙完我们再接着聊。'
cases = [
    ('cute-soft-20261130', '可爱轻甜', '声音轻盈甜软，轻松亲近',
     '年轻成年女生，明亮清甜的偏高声线，音色轻盈柔软，有自然的可爱感。像和熟悉的朋友随口聊天，语气放松，词句连贯，轻快但不急，收尾自然。不要中低沉厚的御姐声，不要压嗓、气泡音、夹嗓子或播音腔。'),
    ('cute-bright-20261130', '可爱活泼', '声音明亮清脆，轻快有活力',
     '年轻成年女生，声线偏高，清亮轻巧，带一点甜甜的笑意和俏皮感，像给熟悉的朋友随手发语音。连贯随意地说话，节奏有变化，尾音干净自然。不要低沉沙哑或御姐声，不要刻意卖萌、夹嗓、拖音或念稿。'),
]
entries = []
for voice_id, label, description, instruction in cases:
    reference = ROOT / 'references' / voice_id
    reference.mkdir(exist_ok=True)
    voice_file = VOICES / (voice_id + '.breeze')
    if not voice_file.exists():
        record = generate_preview(cli, reference / 'reference.wav', reference_text, instruction, seed=42)
        run_cli([str(cli), str(MODEL), '--ref-audio', str(reference / 'reference.wav'),
            '--ref-text', reference_text, '--save-voice', voice_id, '--voices-dir', str(VOICES)],
            120, reference / 'save-voice.log')
    identity = resolve_voice(voice_id)
    sample = batch / (voice_id + '.wav')
    record = generate_preview(cli, sample, sample_text, '', voice=identity, delivery='chat')
    with sample.open('rb') as stream:
        sample_hash = hashlib.file_digest(stream, 'sha256').hexdigest()
    entry = {'id': voice_id, 'sha256': identity['sha256'], 'label': label, 'description': description,
        'source': 'local-original-text-design', 'technicalVerified': True, 'enabled': True,
        'listeningReview': 'pending', 'sample': sample.relative_to(engine.parent).as_posix(),
        'sampleSha256': sample_hash, 'referenceAudio': (reference / 'reference.wav').relative_to(engine.parent).as_posix(),
        'durationSeconds': record['durationSeconds']}
    atomic_json(reference / 'provenance.json', {'voice': identity, 'source': entry['source'],
        'instruction': instruction, 'referenceText': reference_text, 'userListeningReview': 'pending'})
    entries.append(entry)
    atomic_json(batch / 'entries.json', entries)
    print(json.dumps({'label': label, 'id': voice_id, 'durationSeconds': record['durationSeconds'], 'fixedReferenceGenerated': True}), flush=True)
