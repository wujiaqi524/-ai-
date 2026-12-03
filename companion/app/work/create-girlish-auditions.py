"""Three original adult feminine styles; audition only, no live selection writes."""
import hashlib
import sys
from pathlib import Path

engine = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(engine))
from breeze_preview import ROOT, MODEL, VOICES, prepare_runtime, generate_preview, resolve_voice, run_cli
from model_files import atomic_json

batch = ROOT / 'output' / 'girlish-auditions-20261130'
batch.mkdir(exist_ok=True)
cli = prepare_runtime()
reference_text = '刚看到你的消息，我就过来啦。你说的那个我也挺喜欢的，等会儿一起看看呀。'
sample_text = '刚看到你的消息，我就过来啦。你今天想聊点什么呀？'
cases = [
    ('girl-clear-20261130', '清甜少女', 7,
     '清甜自然的年轻成年女生声音，声线纤细清亮，音调偏高，轻盈通透，低频共鸣很少。普通话，像短视频里年轻女生在跟熟人随口聊天，发音清楚，衔接自然，语气松弛，语尾轻快。'),
    ('girl-soft-20261130', '软糯少女', 19,
     '年轻成年女生，细细软软的少女感声音，甜润轻柔，较高音调，声音小巧轻盈，带一点柔和鼻腔共鸣。普通话，亲近地随口说话，字词自然连起来，轻声但每个字听得清，句尾柔软收住。'),
    ('girl-lively-20261130', '元气少女', 23,
     '年轻成年女生，清脆明亮的少女感声线，音调较高，声音纤细有弹性，清新有活力，带着自然笑意。普通话，像年轻女生给熟悉的朋友随手发语音，轻快随意，节奏灵动，句尾干净利落。'),
]
results = []
for voice_id, label, seed, instruction in cases:
    reference = ROOT / 'references' / voice_id
    reference.mkdir(exist_ok=True)
    if not (VOICES / (voice_id + '.breeze')).exists():
        generate_preview(cli, reference / 'reference.wav', reference_text, instruction, seed=seed)
        run_cli([str(cli), str(MODEL), '--ref-audio', str(reference / 'reference.wav'),
            '--ref-text', reference_text, '--save-voice', voice_id, '--voices-dir', str(VOICES)],
            120, reference / 'save-voice.log')
    identity = resolve_voice(voice_id)
    sample = batch / (voice_id + '.wav')
    record = generate_preview(cli, sample, sample_text, '', voice=identity, delivery='chat')
    with sample.open('rb') as stream:
        sample_hash = hashlib.file_digest(stream, 'sha256').hexdigest()
    entry = {'id': voice_id, 'label': label, 'sha256': identity['sha256'],
        'description': label + '方向的原创声音，听感待确认', 'source': 'local-original-text-design',
        'sample': sample.relative_to(engine.parent).as_posix(), 'sampleSha256': sample_hash,
        'referenceAudio': (reference / 'reference.wav').relative_to(engine.parent).as_posix(),
        'durationSeconds': record['durationSeconds'], 'referenceSeed': seed, 'speechSeed': record['seed'],
        'technicalVerified': True, 'enabled': True, 'listeningReview': 'pending'}
    atomic_json(reference / 'provenance.json', {'voice': identity, 'source': entry['source'],
        'referenceText': reference_text, 'referenceSeed': seed, 'instruction': instruction, 'auditoryReview': 'pending'})
    results.append(entry)
    atomic_json(batch / 'entries.json', results)
    print(__import__('json').dumps({'label': label, 'durationSeconds': record['durationSeconds'],
        'savedVoiceVerified': True, 'liveSelectionChanged': False}), flush=True)
