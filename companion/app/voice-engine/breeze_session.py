"""Owned loopback Breeze session: verify once, reuse while file identities match."""
import json
import socket
import subprocess
import time
import threading
import urllib.request
import wave
import numpy as np

from breeze_preview import ROOT, SOURCES, MODEL, RUNTIME, VOICES, DEFAULT_SEED, prepare_runtime, resolve_voice, check_cancelled
from preview import audio_stats
from voice_limits import MAX_NEW_TOKENS, MAX_AUDIO_SECONDS, require_below_frame_cap


def fingerprint():
    manifest = json.loads((RUNTIME / 'install-manifest.json').read_text(encoding='utf-8'))
    voice = resolve_voice()
    files = [ROOT / 'sources.json', MODEL, RUNTIME / 'install-manifest.json',
             ROOT / 'voice-selection.json', VOICES / (voice['id'] + '.breeze')]
    profile = ROOT.parent.parent / 'voice-profile.json'
    if profile.exists():
        files.append(profile)
    for name in manifest['files']:
        file = (RUNTIME / name).resolve()
        if not file.is_relative_to(RUNTIME.resolve()):
            raise RuntimeError('Invalid runtime identity path')
        files.append(file)
    return tuple((str(file), stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_ino)
                 for file in files for stat in [file.stat()])


class BreezeSession:
    def __init__(self):
        self.process = None
        self.log = None
        self.identity = None
        self.endpoint = None
        self.rate = None
        self.lock = threading.RLock()
        self.disabled = False
        # Ignore all system proxy settings for the owned loopback transport.
        self.http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def close(self):
        with self.lock:
            self._close()

    def shutdown(self):
        with self.lock:
            self.disabled = True
            self._close()

    def _close(self):
        process, self.process = self.process, None
        if process is not None:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=3)
        if self.log:
            self.log.close()
            self.log = None
        self.identity = None

    def ensure(self, folder, cancel):
        if self.disabled:
            raise RuntimeError('Voice session has shut down')
        if self.process is not None:
            if self.process.poll() is not None or fingerprint() != self.identity:
                self.close()
                raise RuntimeError('Loaded voice runtime changed or exited; request stopped')
            return True
        # Detect mutations during the full verification as well as later reuse.
        before = fingerprint()
        cli = prepare_runtime()
        if fingerprint() != before:
            raise RuntimeError('Voice runtime changed during integrity verification')
        check_cancelled(cancel)
        server = cli.with_name('breeze-server.exe')
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        self.endpoint = f'http://127.0.0.1:{port}'
        with self.lock:
            if self.disabled:
                raise RuntimeError('Voice session has shut down')
            self.log = (folder / 'resident-engine.log').open('wb')
            self.process = subprocess.Popen([str(server), str(MODEL), '--host', '127.0.0.1',
                '--port', str(port), '--ws-port', '-1', '--parallel', '1', '--no-warmup', '--voices-dir', str(VOICES)],
                cwd=ROOT, stdout=self.log, stderr=subprocess.STDOUT,
                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            check_cancelled(cancel)
            if self.process is None or self.process.poll() is not None:
                raise RuntimeError('Owned voice engine exited during loading')
            try:
                with self.http.open(self.endpoint + '/health', timeout=.5) as response:
                    health = json.load(response)
                if health.get('status') != 'ok' or health.get('sample_rate') != 24000 or health.get('ws_port') != 0:
                    raise RuntimeError('Unexpected voice engine health identity')
                self.rate = health['sample_rate']
                self.identity = before
                return False
            except (OSError, urllib.error.URLError):
                time.sleep(.1)
        raise RuntimeError('Voice engine loading timed out')

    def generate(self, text, instruction, voice, output, cancel):
        from urllib.parse import urlencode
        if resolve_voice(voice['id']) != voice:
            raise RuntimeError('Saved voice identity changed')
        started = time.perf_counter()
        reused = self.ensure(output.parent, cancel)
        with self.http.open(self.endpoint + '/v1/voices/' + voice['id'], timeout=2) as response:
            cached_voice = json.load(response)
        # A name must resolve to the original saved reference, never voice design.
        if not isinstance(cached_voice, dict):
            raise RuntimeError('Saved reference unavailable in resident engine')
        prepared = time.perf_counter()
        data = urlencode({'text': text, 'instruction': instruction, 'voice_id': voice['id'],
            'cfg_scale': '1', 'seed': str(DEFAULT_SEED), 'max_new_tokens': str(MAX_NEW_TOKENS)}).encode('utf-8')
        request = urllib.request.Request(self.endpoint + '/v1/audio/speech', data=data,
            headers={'Content-Type': 'application/x-www-form-urlencoded'})
        first_audio = None
        chunks, size = [], 0
        with self.http.open(request, timeout=90) as response:
            if (response.headers.get('X-Sample-Rate') != str(self.rate)
                    or response.headers.get('X-Sample-Format') != 's16le'
                    or response.headers.get_content_type() != 'audio/pcm'):
                raise RuntimeError('Unexpected voice PCM format')
            while True:
                check_cancelled(cancel)
                block = response.read1(65536)
                if not block:
                    break
                if first_audio is None:
                    first_audio = (time.perf_counter() - prepared) * 1000
                chunks.append(block)
                size += len(block)
                if size > self.rate * 2 * MAX_AUDIO_SECONDS:
                    raise RuntimeError('Voice audio exceeded frame cap')
        check_cancelled(cancel)
        if not size or size % 2 or self.process is None or self.process.poll() is not None:
            raise RuntimeError('Incomplete or empty voice PCM')
        pcm = b''.join(chunks)
        require_below_frame_cap(len(pcm) // 2, self.rate)
        stats = audio_stats(np.frombuffer(pcm, dtype='<i2').astype(np.float32) / 32768, self.rate)
        with wave.open(str(output), 'wb') as stream:
            stream.setparams((1, 2, self.rate, 0, 'NONE', 'not compressed'))
            stream.writeframes(pcm)
        # Recheck loaded reference and runtime metadata before exposing the result.
        if resolve_voice(voice['id']) != voice or fingerprint() != self.identity:
            raise RuntimeError('Voice dependencies changed during synthesis')
        elapsed = time.perf_counter() - started
        return {'engine': 'breeze-cpp', 'runtimeVersion': SOURCES['runtime']['version'],
            'modelRevision': SOURCES['model']['revision'], 'quantization': 'Q8_0',
            'text': text, 'instruction': instruction, 'seed': DEFAULT_SEED,
            'voiceMode': 'saved-reference', 'savedVoice': voice, 'audio': str(output), **stats,
            'processSeconds': round(elapsed, 3), 'preparationMs': round((prepared-started)*1000),
            'generationMs': round((time.perf_counter()-prepared)*1000),
            'engineFirstAudioMs': round(first_audio, 1) if first_audio is not None else None,
            'modelReused': reused, 'runtimeIntegrity': 'full-sha256-then-session-file-identity',
            'auditoryReview': 'pending', 'qqConnected': False}
