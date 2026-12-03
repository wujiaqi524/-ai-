"""A wholly new original set; new reference seeds and guidance, no live writes."""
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

batch = ROOT / 'output' / 'new-girls-20261130'
batch.mkdir(exist_ok=True)
cli = prepare_runtime()
reference_text = '等一下，我刚看到一个特别好玩的东西。你看，是不是有点可爱？哈哈，我也觉得。'
sample_text = '等一下，我刚看到一个特别好玩的东西。你看，是不是有点可爱？'
cases = [
    ('new-clear-20261130', '清透少女', 101,
     'A youthful adult female voice, thin and clear, bright high register, light head resonance, conversational Mandarin. Fresh, sweet and relaxed, with a small spontaneous smile. Speak fluidly like a casual voice message to a close friend.'),
    ('new-soft-20261130', '甜糯少女', 314,
     'A youthful adult female voice, petite, soft and sweet, delicate higher register, smooth and slightly nasal resonance. Conversational Mandarin with gentle connected phrasing, playful warmth and natural little changes of pitch, like chatting with a close friend.'),
    ('new-bright-20261130', '清脆少女', 2718,
     'A youthful adult female voice, clear and sparkling, slender bright high register, light agile resonance. Conversational Mandarin, lively and spontaneous, short flowing phrases with an easy smile, like an excited young woman sharing something funny with a friend.'),
]
entries = []
for voice_id, label, seed, instruction in cases:
    reference = ROOT / 'references' / voice_id
    reference.mkdir(exist_ok=True)
    reference_wav = reference / 'reference.wav'
    voice_file = VOICES / (voice_id + '.breeze')
    if not voice_file.exists():
        args = command(cli, reference_wav, reference_text, instruction, seed)
        args[args.index('--cfg-scale') + 1] = '1.8'
        seconds, _ = run_cli(args, 120, reference / 'design.log')
        samples, rate = sf.read(reference_wav)
        stats = audio_stats(samples, rate)
        atomic_json(reference / 'design.json', {'text': reference_text, 'instruction': instruction,
            'seed': seed, 'cfgScale': 1.8, 'runtimeVersion': 'v0.1.7', 'processSeconds': seconds, **stats})
        run_cli([str(cli), str(MODEL), '--ref-audio', str(reference_wav), '--ref-text', reference_text,
            '--save-voice', voice_id, '--voices-dir', str(VOICES)], 120, reference / 'save.log')
    identity = resolve_voice(voice_id)
    sample = batch / (voice_id + '.wav')
    record = generate_preview(cli, sample, sample_text, '', voice=identity, delivery='chat')
    entry = {'id': voice_id, 'label': label, 'sha256': identity['sha256'],
        'description': {'new-clear-20261130': '清透轻盈，日常随口聊天方向',
                        'new-soft-20261130': '细软甜糯，温柔亲近方向',
                        'new-bright-20261130': '清脆轻快，灵动活泼方向'}[voice_id],
        'source': 'local-original-text-design-v2', 'sample': sample.relative_to(engine.parent).as_posix(),
        'sampleSha256': hashlib.sha256(sample.read_bytes()).hexdigest(),
        'referenceAudio': reference_wav.relative_to(engine.parent).as_posix(),
        'technicalVerified': True, 'enabled': True, 'listeningReview': 'pending',
        'durationSeconds': record['durationSeconds'], 'referenceSeed': seed, 'referenceCfgScale': 1.8}
    atomic_json(reference / 'provenance.json', {'voice': identity, 'source': entry['source'],
        'referenceText': reference_text, 'referenceSeed': seed, 'referenceCfgScale': 1.8,
        'instruction': instruction, 'auditoryReview': 'pending'})
    entries.append(entry)
    atomic_json(batch / 'entries.json', entries)
    print(json.dumps({'voice': label, 'durationSeconds': record['durationSeconds'],
        'fixedReferenceGenerated': True, 'liveChanged': False}), flush=True)
