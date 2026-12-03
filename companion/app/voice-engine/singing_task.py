"""One local excerpt-to-cover task. No song download, review approval or message sending."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import shutil
import time
import uuid

from model_files import atomic_json
from singing_convert import reference_voice
from singing_runtime import ROOT

ENGINE = Path(__file__).resolve().parent


def digest(file):
    with Path(file).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check_cancel(cancel_file):
    if cancel_file is not None and Path(cancel_file).exists():
        raise InterruptedError('Singing task cancelled')


def run_stage(command, log, *, deadline, cancel_file=None):
    check_cancel(cancel_file)
    if time.monotonic() >= deadline:
        raise TimeoutError('Singing task timed out')
    with Path(log).open('wb') as stream:
        process = subprocess.Popen(command, cwd=ENGINE, stdout=stream, stderr=subprocess.STDOUT)
        try:
            while process.poll() is None:
                check_cancel(cancel_file)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError('Singing task timed out')
                try:
                    process.wait(timeout=min(.1, remaining))
                except subprocess.TimeoutExpired:
                    pass
            check_cancel(cancel_file)
            if process.returncode != 0:
                raise RuntimeError(f'Singing stage exited with {process.returncode}; see {Path(log).name}')
        except BaseException:
            if process.poll() is None:
                process.kill()
            process.wait()
            raise
    for line in reversed(Path(log).read_text(encoding='utf-8', errors='replace').splitlines()):
        try:
            result = json.loads(line)
        except ValueError:
            continue
        if isinstance(result, dict) and result.get('complete') is True:
            return result
    raise RuntimeError('Stage did not return a complete result')


def excerpt_bounds(start, seconds, duration, section):
    if not all(math.isfinite(value) for value in (start, seconds, duration)):
        raise ValueError('Excerpt times must be finite')
    if start < 0 or not 1 <= seconds <= 30 or start + seconds > duration + 1e-6:
        raise ValueError('Use a 1-30 second excerpt contained in the source')
    if section == 'chorus':
        raise ValueError('Chorus location has not been verified; an arbitrary excerpt cannot be labelled chorus')
    if section != 'excerpt':
        raise ValueError('Unsupported excerpt type')
    return start, seconds


def cached_result(directory, key):
    directory = Path(directory)
    try:
        result = json.loads((directory / 'result.json').read_text(encoding='utf-8'))
        audio = Path(result['audio']).resolve()
        if (result.get('complete') and result.get('cacheKey') == key and result.get('singingReview') == 'pending'
                and audio.is_relative_to(directory.resolve()) and audio.is_file() and digest(audio) == result['audioSha256']):
            return {**result, 'cached': True}
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def execute(source, *, start=0., seconds=6., steps=30, technical_test=False, section='excerpt', timeout=600, cancel_file=None, accompaniment=False):
    import soundfile as sf
    from singing_mix import mix_files
    if not 10 <= steps <= 50 or not 1 <= timeout <= 1800:
        raise ValueError('Use 10-50 steps and 1-1800 seconds timeout')
    if type(accompaniment)is not bool:raise ValueError('Accompaniment must be explicitly true or false')
    deadline = time.monotonic() + timeout
    check_cancel(cancel_file)
    source = Path(source).resolve(strict=True)
    if source.suffix.lower() != '.wav':
        raise ValueError('This local task accepts WAV sources')
    info = sf.info(source)
    start, seconds = excerpt_bounds(start, seconds, info.duration, section)
    _, voice = reference_voice()
    model_identity = digest(ROOT / 'model-sources.json')
    separator_identity = digest(ROOT / 'models' / 'demucs' / 'manifest.json')
    implementation = {name: digest(ENGINE / name) for name in ('singing_task.py', 'singing_separate.py', 'singing_convert.py', 'singing_mix.py', 'singing_runtime.py')}
    identity = {'sourceSha256': digest(source), 'startSeconds': float(start), 'durationSeconds': float(seconds), 'steps': steps,
                'voiceId': voice['id'], 'referenceSha256': voice['referenceSha256'],
                'modelIdentity': model_identity, 'separatorIdentity': separator_identity,
                'implementation': implementation, 'technicalTest': technical_test,'accompaniment':accompaniment}
    key = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    check_cancel(cancel_file)
    # Cached metadata records work done, not permission to publish or send it.
    matches = list((ROOT / 'output').glob('task-' + key[:12] + '-*'))
    for previous in matches:
        if result := cached_result(previous, key):
            check_cancel(cancel_file)
            return result
    output = ROOT / 'output' / ('task-' + key[:12] + '-' + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    result_file = output / 'result.json'
    stage = 'excerpt'
    try:
        atomic_json(result_file, {'complete': False, 'stage': stage, 'singingReview': 'pending', 'qqConnected': False})
        with sf.SoundFile(source) as stream:
            stream.seek(round(start * info.samplerate))
            samples = stream.read(round(seconds * info.samplerate), dtype='float32', always_2d=True)
        excerpt = output / 'excerpt.wav'
        sf.write(excerpt, samples, info.samplerate, subtype='FLOAT')
        python = ROOT / 'env' / 'Scripts' / 'python.exe'
        flags = ['--technical-test'] if technical_test else []
        for stage, script, arguments in [
            ('separation', 'singing_separate.py', ['--source', str(excerpt), *flags]),
        ]:
            atomic_json(result_file, {'complete': False, 'stage': stage, 'singingReview': 'pending', 'qqConnected': False})
            separated = run_stage([str(python), '-u', str(ENGINE / script), *arguments], output / (stage + '.log'), deadline=deadline, cancel_file=cancel_file)
        stage = 'conversion'
        atomic_json(result_file, {'complete': False, 'stage': stage, 'singingReview': 'pending', 'qqConnected': False})
        converted = run_stage([str(python), '-u', str(ENGINE / 'singing_convert.py'), '--source', separated['vocals'],
                               '--steps', str(steps), *flags], output / 'conversion.log', deadline=deadline, cancel_file=cancel_file)
        check_cancel(cancel_file)
        if time.monotonic() >= deadline:
            raise TimeoutError('Singing task timed out')
        if converted['savedVoice']['id'] != voice['id'] or converted['savedVoice']['referenceSha256'] != voice['referenceSha256']:
            raise RuntimeError('Voice identity changed during conversion')
        stage = 'mixing'if accompaniment else'vocals-delivery'
        if accompaniment:
            mixed = mix_files(converted['audio'], separated['accompaniment'], output / 'mixed.wav', technical_test=technical_test)
        else:
            # Preserve converted PCM and level: do not remix, resample or normalize a cappella.
            vocal_file=Path(converted['audio']).resolve(strict=True)
            converted_info=sf.info(vocal_file)
            final=output/'vocals-only.wav';shutil.copyfile(vocal_file,final)
            mixed={'complete':True,'audio':str(final),'sampleRate':converted_info.samplerate,'channels':converted_info.channels,
                'durationSeconds':converted_info.duration,'technicalTest':technical_test,'auditoryReview':'pending','qqConnected':False}
        check_cancel(cancel_file)
        if time.monotonic() >= deadline:
            raise TimeoutError('Singing task timed out')
        result = {**mixed, 'cacheKey': key, 'cached': False, 'identity': identity, 'audioSha256': digest(mixed['audio']),
                  'source': str(source), 'section': section, 'chorusVerified': False, 'separation': separated,
                  'conversion': converted, 'accompanimentIncluded':accompaniment,'outputMode':'mixed'if accompaniment else'vocals-only',
                  'singingGenerated': not technical_test, 'singingReview': 'pending', 'qqConnected': False}
        atomic_json(result_file, result)
        return result
    except BaseException as error:
        atomic_json(result_file, {'complete': False, 'stage': stage, 'error': str(error),
                    'cancelled': isinstance(error, (InterruptedError, KeyboardInterrupt)), 'singingReview': 'pending', 'qqConnected': False})
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--start', type=float, default=0.)
    parser.add_argument('--seconds', type=float, default=6.)
    parser.add_argument('--steps', type=int, default=30)
    parser.add_argument('--timeout', type=int, default=600)
    parser.add_argument('--section', choices=('excerpt', 'chorus'), default='excerpt')
    parser.add_argument('--cancel-file', type=Path)
    parser.add_argument('--technical-test', action='store_true')
    parser.add_argument('--with-accompaniment', action='store_true',help='Explicit opt-in; default delivery is vocals only')
    args = parser.parse_args()
    print(json.dumps(execute(args.source, start=args.start, seconds=args.seconds, steps=args.steps,
                            timeout=args.timeout, section=args.section, cancel_file=args.cancel_file,
                            technical_test=args.technical_test,accompaniment=args.with_accompaniment), ensure_ascii=False), flush=True)
