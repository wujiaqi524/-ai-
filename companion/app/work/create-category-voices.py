"""Four original adult voice styles using the user's accepted delivery direction."""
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

profile = json.loads((engine.parent / 'voice-profile.json').read_text(encoding='utf-8'))
accepted = next(voice for voice in profile['voices'] if voice['id'] == 'spoken-sweet-v2-20261130')
chat_instruction = accepted['deliveryInstructions']['chat']
batch = ROOT / 'output' / 'voice-categories-20261130'
batch.mkdir(exist_ok=True)
reference_text = '你来啦，我刚好忙完，正想找你聊会儿呢。今天有什么有意思的事，慢慢跟我说。'
sample_text = '好呀，那就这么说定了，等你忙完我们再聊。'
cases = [
    ('library-yujie-20261130', '御姐·温润', '御姐', '成熟温润，中低声线', 509, 1.7,
     'An adult woman with a mature, warm, smooth medium-low feminine voice. Rich rounded resonance, calm confidence and a subtle easy smile. Conversational Mandarin spoken fluidly to a close friend, relaxed natural emphasis and easy sentence endings. Clear intimate speech rather than narration.'),
    ('library-shaoyu-20261130', '少御·清柔', '少御', '清柔干净，略带成熟感', 1701, 1.8,
     'A young adult woman with a clean, gentle, medium-register feminine voice, youthful clarity with a little calm maturity. Smooth warm resonance, neither very low nor very high. Relaxed spontaneous Mandarin conversation to a familiar friend, connected phrases and light natural intonation.'),
    ('library-luoli-20261130', '萝莉感·软萌', '萝莉感', '细软轻巧，软萌高声线', 6803, 1.8,
     'An adult female voice performer with a distinctly high, petite, light and sweet feminine character voice. Very delicate head resonance, soft rounded vowels and a playful tiny smile. Conversational Mandarin with clear connected words, natural small changes in emphasis and gentle endings. Lively and relaxed, not breathless or forced.'),
    ('library-shaonv-20261130', '少女·元气', '少女', '清亮轻快，元气有活力', 9011, 1.8,
     'A young adult woman with a bright, clear, youthful higher-register feminine voice. Fresh sparkling resonance, light and energetic but relaxed. Spontaneous Mandarin voice message to a close friend, easy connected speech and naturally expressive phrase endings, with a cheerful smile.'),
]
cli = prepare_runtime()
entries = []
for voice_id, label, category, description, seed, guidance, instruction in cases:
    reference = ROOT / 'references' / voice_id
    reference.mkdir(exist_ok=True)
    wav = reference / 'reference.wav'
    if not (VOICES / (voice_id + '.breeze')).exists():
        args = command(cli, wav, reference_text, instruction, seed)
        args[args.index('--cfg-scale') + 1] = str(guidance)
        elapsed, _ = run_cli(args, 120, reference / 'design.log')
        samples, rate = sf.read(wav)
        atomic_json(reference / 'design.json', {'text': reference_text, 'instruction': instruction,
            'seed': seed, 'cfgScale': guidance, 'processSeconds': elapsed, **audio_stats(samples, rate)})
        run_cli([str(cli), str(MODEL), '--ref-audio', str(wav), '--ref-text', reference_text,
            '--save-voice', voice_id, '--voices-dir', str(VOICES)], 120, reference / 'save.log')
    identity = resolve_voice(voice_id)
    sample = batch / (voice_id + '.wav')
    record = generate_preview(cli, sample, sample_text, chat_instruction, voice=identity, delivery='chat')
    entry = {'id': voice_id, 'label': label, 'category': category, 'sha256': identity['sha256'],
        'description': description, 'source': 'local-original-adult-voice-design',
        'referenceSeed': seed, 'referenceCfgScale': guidance,
        'sample': sample.relative_to(engine.parent).as_posix(),
        'sampleSha256': hashlib.sha256(sample.read_bytes()).hexdigest(),
        'referenceAudio': wav.relative_to(engine.parent).as_posix(),
        'durationSeconds': record['durationSeconds'], 'enabled': True, 'technicalVerified': True,
        'timbreReview': 'pending', 'listeningReview': 'pending',
        'deliveryInstructions': {'chat': chat_instruction}, 'deliveryRevision': 'natural-delivery-20261130a',
        'deliveryBasis': '沿用用户认可的随口聊天指令；此新声音听感仍待确认'}
    atomic_json(reference / 'provenance.json', {'voice': identity, 'source': entry['source'],
        'referenceText': reference_text, 'instruction': instruction, 'referenceSeed': seed,
        'referenceCfgScale': guidance, 'userReferenceCloned': False, 'auditoryReview': 'pending'})
    entries.append(entry)
    atomic_json(batch / 'entries.json', entries)
    print(json.dumps({'category': category, 'voice': label, 'durationSeconds': record['durationSeconds'],
        'fixedReferenceGenerated': True, 'liveSelectionChanged': False}), flush=True)
