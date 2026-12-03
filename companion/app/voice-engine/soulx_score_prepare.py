"""Prepare a short original Mandarin score and align the unchanged A speech reference."""
import json
from pathlib import Path
import sys

from model_files import atomic_json
from singing_convert import reference_voice

ENGINE = Path(__file__).resolve().parent
ROOT = ENGINE / 'singing' / 'soulx'
REVISION = '81aeb3ae772c70093c3de74dc23c92d983801ae4'


def dtw_path(cost):
    import numpy as np
    n, m = cost.shape
    total = np.full((n + 1, m + 1), np.inf)
    total[0, 0] = 0
    direction = np.zeros((n, m), dtype=np.uint8)
    for i in range(n):
        for j in range(m):
            options = (total[i, j], total[i, j + 1], total[i + 1, j])
            choice = int(np.argmin(options))
            total[i + 1, j + 1] = options[choice] + cost[i, j]
            direction[i, j] = choice
    i, j = n - 1, m - 1
    pairs = []
    while i >= 0 and j >= 0:
        pairs.append((i, j))
        step = direction[i, j]
        if step == 0: i, j = i - 1, j - 1
        elif step == 1: i -= 1
        else: j -= 1
    return list(reversed(pairs))


def main():
    import numpy as np
    import soundfile as sf
    import torch
    import librosa
    from pypinyin import lazy_pinyin, Style
    from scipy.ndimage import median_filter
    from transformers import WhisperForConditionalGeneration, WhisperConfig, WhisperFeatureExtractor, WhisperTokenizerFast, GenerationConfig
    reference, voice = reference_voice()
    text = json.loads(reference.with_suffix('.json').read_text(encoding='utf-8'))['text']
    audio, rate = sf.read(reference, dtype='float32')
    duration = len(audio) / rate
    if audio.ndim != 1:
        audio = audio.mean(axis=1)
    assets = ROOT / 'alignment-model'
    whisper_path = ENGINE / 'singing' / 'models' / 'whisper-small'
    # Reuse the already publisher-verified Whisper weight; do not fetch another copy.
    from resumable import matches
    manifest = json.loads((ENGINE / 'singing/model-sources.json').read_text(encoding='utf-8'))
    item = next(x for x in manifest['files'] if x['repo'] == 'openai/whisper-small' and x['file'] == 'model.safetensors')
    if not matches(whisper_path / 'model.safetensors', item['size'], item['digest'], item['gitBlob']):
        raise ValueError('Whisper alignment weight failed verification')
    model = WhisperForConditionalGeneration.from_pretrained(str(whisper_path), local_files_only=True,
                    attn_implementation='eager').eval().to('cuda')
    tokenizer = WhisperTokenizerFast.from_pretrained(str(assets), language='zh', task='transcribe', local_files_only=True)
    tokenizer.set_prefix_tokens(language='zh', task='transcribe', predict_timestamps=False)
    encoded = tokenizer(text, add_special_tokens=False, return_offsets_mapping=True)
    prefix = tokenizer.prefix_tokens
    ids = torch.tensor([prefix + encoded['input_ids']], device='cuda')
    features = WhisperFeatureExtractor.from_pretrained(str(assets), local_files_only=True)(
        librosa.resample(audio, orig_sr=rate, target_sr=16000), sampling_rate=16000, return_tensors='pt')['input_features'].to('cuda')
    with torch.inference_mode():
        output = model(features, decoder_input_ids=ids, output_attentions=True, return_dict=True)
    alignment_heads = GenerationConfig.from_pretrained(str(assets), local_files_only=True).alignment_heads
    frames = round(duration / .02)
    weights = torch.stack([output.cross_attentions[layer][0, head, len(prefix)-1:len(prefix)-1+len(encoded['input_ids']), :frames]
                           for layer, head in alignment_heads]).float().cpu().numpy()
    weights = (weights - weights.mean(axis=-2, keepdims=True)) / np.maximum(weights.std(axis=-2, keepdims=True), 1e-6)
    weights = median_filter(weights, size=(1, 1, 7)).mean(axis=0)
    path = dtw_path(-weights)
    boundaries = []
    for index, char in enumerate(text):
        if not '\u4e00' <= char <= '\u9fff':
            continue
        token_indices = [i for i, (start, end) in enumerate(encoded['offset_mapping']) if start <= index < end]
        positions = [frame for token, frame in path if token in token_indices]
        if not positions:
            raise ValueError('Missing reference character alignment')
        boundaries.append({'char': char, 'start': min(positions)*.02, 'end': (max(positions)+1)*.02})
    # Convert monotonic attention boundaries into one contiguous syllable timeline.
    starts = [max(0., min(duration, x['start'])) for x in boundaries]
    starts[0] = 0.
    for i in range(1, len(starts)):
        starts[i] = max(starts[i], starts[i-1] + .02)
    if starts[-1] >= duration:
        raise ValueError('Reference alignment overflow')
    durations = np.diff(starts + [duration]).tolist()
    if min(durations) < .019 or max(durations) > 1.5:
        raise ValueError('Reference alignment needs review before synthesis')
    pinyin = lazy_pinyin(''.join(x['char'] for x in boundaries), style=Style.TONE3, neutral_tone_with_five=True)
    # The released phone vocabulary has er2/er3/er4 but no neutral-tone er5.
    pinyin = ['er2' if x == 'er5' else x for x in pinyin]
    phones = ['zh_' + x for x in pinyin]
    f0 = librosa.yin(audio, fmin=100, fmax=450, sr=rate, frame_length=1024, hop_length=240)
    energy = librosa.feature.rms(y=audio, frame_length=1024, hop_length=240)[0]
    pitches = []
    for start, seconds in zip(starts, durations):
        first, last = int(start*rate/240), max(int((start+seconds)*rate/240), int(start*rate/240)+1)
        values = f0[first:last][energy[first:last] > .015]
        pitches.append(int(round(librosa.hz_to_midi(np.median(values)))) if len(values) else 60)
    runtime = ROOT / 'runtime' / REVISION
    phone_set = json.loads((runtime / 'soulxsinger/utils/phoneme/phone_set.json').read_text(encoding='utf-8'))
    if any(x not in phone_set for x in phones):
        raise ValueError('Unknown Mandarin phone in reference')
    prompt = {'index': 'locked-A-speech', 'language': 'Mandarin', 'time': [0, round(duration*1000)],
        'text': ' '.join(x['char'] for x in boundaries), 'phoneme': ' '.join(phones),
        'duration': ' '.join(f'{x:.6f}' for x in durations), 'note_pitch': ' '.join(map(str, pitches)),
        'note_type': ' '.join(['2'] * len(phones))}
    lyrics = '晚风轻轻吹过来今天心情很愉快'
    lyric_phones = ['zh_' + x for x in lazy_pinyin(lyrics, style=Style.TONE3, neutral_tone_with_five=True)]
    # Original simple melody, deliberately separate from the rejected Jay Chou source.
    notes = [60, 62, 64, 64, 65, 64, 62, 64, 65, 67, 65, 64, 62, 60]
    target_phones = ['<SP>'] + lyric_phones[:7] + ['<SP>'] + lyric_phones[7:] + ['<SP>']
    target_notes = [0] + notes[:7] + [0] + notes[7:] + [0]
    target_durations = [.3] + [.5] * 7 + [.4] + [.5] * 7 + [.3]
    target = {'index': 'original-clear-Mandarin', 'language': 'Mandarin', 'time': [0, 8000],
        'text': '<SP> 晚 风 轻 轻 吹 过 来 <SP> 今 天 心 情 很 愉 快 <SP>',
        'phoneme': ' '.join(target_phones), 'duration': ' '.join(map(str, target_durations)),
        'note_pitch': ' '.join(map(str, target_notes)),
        'note_type': ' '.join('1' if phone == '<SP>' else '2' for phone in target_phones)}
    folder = ROOT / 'input'; folder.mkdir(parents=True, exist_ok=True)
    atomic_json(folder / 'prompt.json', [prompt])
    atomic_json(folder / 'target.json', [target])
    atomic_json(folder / 'request.json', {'reference': str(reference), 'savedVoice': voice,
        'lyrics': '晚风轻轻吹过来，今天心情很愉快。', 'scoreOrigin': 'project-original-not-a-cover',
        'alignmentMethod': 'Whisper-small forced cross-attention DTW on known transcript; estimated, not manually verified',
        'promptPitchMethod': 'speech YIN syllable median, approximate score annotation; not verified singing notes',
        'phonemeNormalization': {'er5': 'er2; released model vocabulary has no er5'},
        'referenceAlignment': boundaries, 'promptDurationRange': [min(durations), max(durations)],
        'generated': False, 'auditoryReview': 'pending'})
    print(json.dumps({'prepared': True, 'referenceCharacters': len(phones), 'targetSeconds': sum(target_durations),
                      'durationRange': [min(durations), max(durations)]}))


if __name__ == '__main__':
    main()
