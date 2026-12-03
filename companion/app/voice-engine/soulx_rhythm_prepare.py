"""Prepare one rhythm-only experiment, preserving the reviewed 5 baseline and inputs."""
import json
from pathlib import Path
from shutil import copy2

from model_files import atomic_json
from soulx_audition import ROOT, ENGINE, digest


def main():
    status_file = ENGINE / 'singing/diagnostics/status.json'
    status = json.loads(status_file.read_text(encoding='utf-8'))
    baseline = status['scoreSynthesisComparison']['result']
    snapshot = ROOT / 'experiments' / '5-baseline-input'
    snapshot.mkdir(parents=True, exist_ok=True)
    for name, checksum in baseline['inputHashes'].items():
        destination = snapshot / name
        if not destination.exists():
            source = ROOT / 'input' / name
            if digest(source) != checksum:
                raise ValueError('Baseline input changed before archival: ' + name)
            copy2(source, destination)
        if digest(destination) != checksum:
            raise ValueError('Baseline snapshot changed: ' + name)
    request = json.loads((snapshot / 'request.json').read_text(encoding='utf-8'))
    prompt = json.loads((snapshot / 'prompt.json').read_text(encoding='utf-8'))
    target = json.loads((snapshot / 'target.json').read_text(encoding='utf-8'))
    durations = [.3, .38, .42, .30, .36, .50, .44, .90, .75,
                 .32, .48, .42, .50, .38, .36, .89, .30]
    if abs(sum(durations) - 8.) > 1e-6:
        raise ValueError('Rhythm experiment must preserve total duration')
    target[0]['duration'] = ' '.join(f'{x:.2f}' for x in durations)
    request['experiment'] = {'kind': 'rhythm-only', 'label': '5B', 'baselineAudioSha256': baseline['audioSha256'],
        'changed': ['syllable durations', 'phrase pause'],
        'unchanged': ['lyrics', 'phonemes', 'MIDI pitches', 'A reference', 'prompt metadata', 'total duration', 'seed', 'steps', 'cfg'],
        'hypothesis': '减轻每字等长的机械节奏；不能保证修复合成音质或A音色'}
    for name, data in [('request.json', request), ('prompt.json', prompt), ('target.json', target)]:
        atomic_json(ROOT / 'input' / name, data)
    feedback = '还是有点人机味'
    baseline['singingReview'] = 'needs-improvement'
    baseline['auditoryReview'] = 'needs-improvement'
    baseline['userFeedback'] = feedback
    status['scoreSynthesisComparison']['auditoryReview'] = 'needs-improvement'
    status['scoreSynthesisComparison']['userFeedback'] = feedback
    atomic_json(status_file, status)
    result_file = Path(baseline['audio']).parent / 'result.json'
    saved = json.loads(result_file.read_text(encoding='utf-8'))
    atomic_json(result_file, {**saved, 'singingReview': 'needs-improvement', 'auditoryReview': 'needs-improvement', 'userFeedback': feedback})
    print(json.dumps({'prepared': '5B', 'changedOnly': 'score rhythm', 'targetSeconds': sum(durations)}))


if __name__ == '__main__':
    main()
