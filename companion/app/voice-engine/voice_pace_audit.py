"""Synthetic saved-voice comparison. No QQ, account selection or persona writes."""
import argparse
import json
from pathlib import Path
import tempfile

import numpy as np
import soundfile as sf

from breeze_preview import DELIVERIES, resolve_voice
from breeze_session import BreezeSession
from model_files import atomic_json
from voice_policy import PROFILE, voice_delivery_instruction

TEXTS = [
    ('ordinary', '这个办法能用，先把文件保存好，再继续下一步。'),
    ('two-sentences', '这个配色真好看！蓝色和白色放在一起，干净又清爽。'),
]


def pause_estimates(samples, rate):
    """Energy windows are activity estimates, not phonetic boundaries or VAD truth."""
    if samples.ndim != 1 or not len(samples) or not np.isfinite(samples).all() or rate <= 0:
        raise ValueError('Expected finite mono audio')
    width = max(1, round(rate * .02))
    rms = np.array([np.sqrt(np.mean(samples[i:i + width] ** 2)) for i in range(0, len(samples), width)])
    active = rms >= max(.002, float(rms.max()) * .04)
    present = np.flatnonzero(active)
    if not len(present):
        raise ValueError('No measurable speech activity')
    first, last = int(present[0]), int(present[-1])
    pauses, start = [], None
    for i in range(first, last + 2):
        quiet = i <= last and not active[i]
        if quiet and start is None:
            start = i
        elif not quiet and start is not None:
            duration = (i - start) * width / rate
            if duration >= .2:
                pauses.append({'startSeconds': round(start * width / rate, 3), 'durationSeconds': round(duration, 3)})
            start = None
    active_seconds = sum(min(width, len(samples) - int(i) * width) for i in present) / rate
    # A quiet syllable/breath can be below the RMS threshold. Keep a separate,
    # much stricter peak estimate; neither measurement identifies words.
    near_quiet = np.array([np.max(np.abs(samples[i:i + width])) < .001 for i in range(0, len(samples), width)])
    quiet_runs, quiet_start = [], None
    for i in range(first, last + 2):
        quiet = i <= last and near_quiet[i]
        if quiet and quiet_start is None:
            quiet_start = i
        elif not quiet and quiet_start is not None:
            quiet_runs.append((i - quiet_start) * width / rate)
            quiet_start = None
    return {'method': '20ms-rms-activity-estimate', 'phoneticBoundariesVerified': False,
            'lowEnergyIsNotSilence': True, 'nearSilencePeakThreshold': .001,
            'longestNearSilenceMs': round(max(quiet_runs, default=0) * 1000),
            'activitySeconds': round(active_seconds, 3),
            'leadingQuietMs': round(first * width / rate * 1000),
            'trailingQuietMs': round(max(0, len(samples) - (last + 1) * width) / rate * 1000),
            'internalPauses': pauses, 'longestInternalPauseMs': round(max((p['durationSeconds'] for p in pauses), default=0) * 1000)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, help='New report directory; existing directories are refused')
    parser.add_argument('--voice', action='append', help='Enabled saved voice IDs to compare; defaults to all five')
    parser.add_argument('--direction', choices=('current', 'compact-positive'), default='current')
    args = parser.parse_args()
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    original = json.loads(PROFILE.read_text(encoding='utf-8'))
    voices = [row for row in original.get('voices', []) if row.get('enabled') and row.get('technicalVerified')]
    if len(voices) != 5:
        raise ValueError('Expected the five currently enabled saved voices')
    if args.voice:
        if len(set(args.voice)) != len(args.voice) or not set(args.voice).issubset({v['id'] for v in voices}):
            raise ValueError('Choose enabled voice IDs without duplicates')
        voices = [v for v in voices if v['id'] in args.voice]
    report = {'kind': 'synthetic-local-five-voice-comparison', 'sendsMessages': False,
              'productionSettingsChanged': False, 'direction': args.direction,
              'subjectiveAccepted': False, 'complete': False, 'rows': []}
    session = BreezeSession()
    # A single disposable file selects the preview identity for policy lookup.
    # Only this exact file is deleted; production voice settings are never written.
    with tempfile.NamedTemporaryFile(dir=output, suffix='.json', delete=False) as handle:
        isolated = Path(handle.name).resolve()
    if isolated.parent != output:
        raise ValueError('Unexpected isolated policy path')
    try:
        for entry in voices:
            identity = resolve_voice(entry['id'])
            preview = {**original, 'voice': {**identity, 'label': entry.get('label')}}
            isolated.write_text(json.dumps(preview, ensure_ascii=False), encoding='utf-8')
            for case_id, text in TEXTS:
                instruction = voice_delivery_instruction(identity, 'chat', DELIVERIES['chat']['instruction'], isolated, text=text)
                if args.direction == 'compact-positive':
                    base = entry.get('deliveryInstructions', {}).get('chat', DELIVERIES['chat']['instruction'])
                    instruction = base + ' 用日常语速自然连贯地说完；随语义轻重变化，词组内连续，逗号稍停，句末自然收住。'
                audio = output / (entry['id'] + '-' + case_id + '.wav')
                record = session.generate(text, instruction, identity, audio, None)
                samples, rate = sf.read(audio, dtype='float32')
                count = sum(char.isalnum() for char in text)
                estimates = pause_estimates(samples, rate)
                row = {**record, 'caseId': case_id, 'voiceLabel': entry.get('label'), 'pauseEstimates': estimates,
                       'textChars': count, 'textCharsPerAudioSecond': round(count / record['durationSeconds'], 3),
                       'textCharsPerActivitySecond': round(count / estimates['activitySeconds'], 3)}
                report['rows'].append(row)
                atomic_json(output / 'generation.json', report)
                print(json.dumps({'voice': entry['id'], 'case': case_id, 'seconds': record['durationSeconds'],
                                  'charsPerSecond': row['textCharsPerAudioSecond'], 'maxPauseMs': estimates['longestInternalPauseMs']}, ensure_ascii=True), flush=True)
        report['complete'] = True
        atomic_json(output / 'generation.json', report)
    finally:
        session.close()
        isolated.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
