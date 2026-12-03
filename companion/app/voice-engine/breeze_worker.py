"""NDJSON application worker; private local synthesis only, no QQ sends."""
import json
import queue
import sys
import threading
import uuid

from breeze_preview import ROOT, DELIVERIES, resolve_voice, check_cancelled
from breeze_session import BreezeSession
from model_files import atomic_json
from voice_policy import require_reviewed_voice, require_selected_request, voice_delivery_instruction


def serve():
    session, requests = BreezeSession(), queue.Queue(maxsize=4)
    ended = threading.Event()

    def read_input():
        try:
            while True:
                line = sys.stdin.readline(16386)
                if not line:
                    break
                if len(line) > 16384 or not line.endswith('\n'):
                    break
                requests.put(line)
        finally:
            ended.set()
            session.shutdown()  # Closing the parent pipe also reaps the owned server.

    threading.Thread(target=read_input, daemon=True).start()
    try:
        while not ended.is_set():
            try:
                line = requests.get(timeout=.2)
            except queue.Empty:
                continue
            request = json.loads(line)
            job_id = request['jobId']
            if str(uuid.UUID(job_id)) != job_id:
                raise ValueError('Invalid voice job ID')
            job = ROOT / 'jobs' / job_id
            job.mkdir(parents=True, exist_ok=True)
            output = ROOT / 'output' / ('app-job-' + job_id)
            cancel = job / 'cancel'
            try:
                text, delivery = request['text'], request.get('delivery', 'chat')
                if not isinstance(text, str) or not text.strip() or len(text) > 300 or delivery not in DELIVERIES:
                    raise ValueError('Invalid voice request')
                check_cancelled(cancel)
                expected = request.get('expectedVoice')
                voice = require_reviewed_voice(resolve_voice(expected.get('id') if isinstance(expected, dict) and expected.get('scope') else None), expected=expected)
                revision = require_selected_request(voice, request.get('expectedVoice'))
                output.mkdir(parents=True)
                instruction = voice_delivery_instruction(voice, delivery, DELIVERIES[delivery]['instruction'], expected=expected, text=text)
                record = session.generate(text, instruction, voice, output / 'sample.wav', cancel)
                require_reviewed_voice(record['savedVoice'], expected=expected)
                require_selected_request(voice, request.get('expectedVoice'))
                check_cancelled(cancel)
                if ended.is_set():
                    break
                record['delivery'] = delivery
                record['selectionRevision'] = revision
                atomic_json(output / 'sample.json', record)
                atomic_json(output / 'summary.json', {'complete': True, 'expectedRuns': 1, 'runs': [record],
                    'jobId': job_id, 'auditoryReview': 'pending', 'qqConnected': False})
                result = {'ok': True, 'jobId': job_id, 'record': record}
            except Exception as error:
                session.close()
                if output.exists():
                    atomic_json(output / 'summary.json', {'complete': False, 'expectedRuns': 1,
                        'runs': [], 'jobId': job_id, 'error': type(error).__name__, 'qqConnected': False})
                result = {'ok': False, 'jobId': job_id, 'error': 'Local voice generation failed: ' + type(error).__name__}
            atomic_json(job / 'result.json', result)
            print(json.dumps(result, ensure_ascii=True), flush=True)
    finally:
        session.close()


if __name__ == '__main__':
    serve()
