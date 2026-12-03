"""Original voices directed by user-provided spoken styles; no reference cloning."""
import hashlib
import json
import sys
from pathlib import Path

engine = Path(__file__).resolve().parent.parent / 'voice-engine'
sys.path.insert(0, str(engine))
from breeze_preview import ROOT, MODEL, VOICES, prepare_runtime, command, generate_preview, resolve_voice, run_cli
from model_files import atomic_json
from preview import audio_stats
import soundfile as sf

batch = ROOT / 'output' / 'spoken-style-v2-20261130'
batch.mkdir(exist_ok=True)
reference_text = '欸，你来啦。我刚好忙完，正想找你聊会儿呢。你慢慢说，我听着。'
sample_text = '欸，你来啦。我刚好忙完，正想找你聊会儿呢。'
cases = [
    ('spoken-sweet-v2-20261130', '软甜贴耳', 888, 1.8,
     'A young adult woman with a distinctly high, petite, delicate feminine voice. Sweet rounded head voice with light nasal resonance, soft and intimate, playful affectionate Mandarin conversation. Clear connected words, small lively pitch changes and softly lifted phrase endings, like a casual personal voice message.'),
    ('spoken-playful-v2-20261130', '轻嗔俏皮', 4242, 1.7,
     'A young adult woman with a slender, light, bright higher-pitched feminine voice. Soft clear tone and a little natural nasal resonance. Playfully teasing a close friend in conversational Mandarin, smiling and gently mock-complaining, expressive little stresses and relaxed connected phrasing.'),
    ('spoken-casual-v2-20261130', '清糯日常', 2026, 1.8,
     'A young adult woman with a clear, delicate, sweet higher-register head voice, light and youthful with soft rounded resonance. Relaxed intimate Mandarin conversation, fluid everyday speech with a subtle smile and easy changing intonation, like a spontaneous voice note to a familiar friend.'),
]
cli = prepare_runtime()
entries = []
for voice_id, label, seed, cfg, instruction in cases:
    reference = ROOT / 'references' / voice_id
    reference.mkdir(exist_ok=True)
    wav = reference / 'reference.wav'
    if not (VOICES / (voice_id + '.breeze')).exists():
        args = command(cli, wav, reference_text, instruction, seed)
        args[args.index('--cfg-scale') + 1] = str(cfg)
        elapsed, _ = run_cli(args, 120, reference / 'design.log')
        samples, rate = sf.read(wav)
        atomic_json(reference / 'design.json', {'text': reference_text, 'instruction': instruction,
            'seed': seed, 'cfgScale': cfg, 'processSeconds': elapsed, **audio_stats(samples, rate)})
        run_cli([str(cli), str(MODEL), '--ref-audio', str(wav), '--ref-text', reference_text,
            '--save-voice', voice_id, '--voices-dir', str(VOICES)], 120, reference / 'save.log')
    identity = resolve_voice(voice_id)
    sample = batch / (voice_id + '.wav')
    record = generate_preview(cli, sample, sample_text, '', voice=identity, delivery='chat')
    entry = {'id': voice_id, 'label': label, 'sha256': identity['sha256'],
        'description': {'软甜贴耳': '细软甜糯、亲近撒娇方向',
                        '轻嗔俏皮': '带笑轻嗔、俏皮接话方向',
                        '清糯日常': '清软松弛、日常聊天方向'}[label],
        'source': 'original-design-with-user-style-references', 'referenceUse': 'style-analysis-only',
        'referenceSeed': seed, 'referenceCfgScale': cfg,
        'sample': sample.relative_to(engine.parent).as_posix(),
        'sampleSha256': hashlib.sha256(sample.read_bytes()).hexdigest(),
        'referenceAudio': wav.relative_to(engine.parent).as_posix(),
        'technicalVerified': True, 'enabled': True, 'listeningReview': 'pending',
        'durationSeconds': record['durationSeconds']}
    atomic_json(reference / 'provenance.json', {'voice': identity, 'source': entry['source'],
        'referenceUse': 'style-analysis-only', 'referenceText': reference_text,
        'instruction': instruction, 'userReferenceCloned': False, 'auditoryReview': 'pending'})
    entries.append(entry)
    atomic_json(batch / 'entries.json', entries)
    print(json.dumps({'label': label, 'durationSeconds': record['durationSeconds'],
        'fixedReferenceGenerated': True, 'liveVoiceChanged': False}), flush=True)
