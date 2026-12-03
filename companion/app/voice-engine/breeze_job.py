"""One local application job. JSON input on stdin; persistent JSON result; no sends."""
import json
import sys
import uuid

from breeze_preview import ROOT, DELIVERIES, resolve_voice, prepare_runtime, generate_preview, check_cancelled
from model_files import atomic_json
from voice_policy import require_reviewed_voice, require_selected_request, voice_delivery_instruction


def main():
    request = json.loads(sys.stdin.read(16385))
    job_id = request['jobId']
    if str(uuid.UUID(job_id)) != job_id:
        raise ValueError('Invalid job ID')
    job = ROOT / 'jobs' / job_id
    job.mkdir(parents=True, exist_ok=True)
    cancel = job / 'cancel'
    output = ROOT / 'output' / ('app-job-' + job_id)
    result_file = job / 'result.json'
    try:
        text, delivery = request['text'], request.get('delivery', 'chat')
        if not isinstance(text, str) or not text.strip() or len(text) > 300 or delivery not in DELIVERIES:
            raise ValueError('Use 1-300 characters and a configured delivery')
        check_cancelled(cancel)
        expected = request.get('expectedVoice')
        voice = resolve_voice(expected.get('id') if isinstance(expected, dict) and expected.get('scope') else None)
        require_reviewed_voice(voice, expected=expected)
        revision = require_selected_request(voice, request.get('expectedVoice'))
        cli = prepare_runtime()
        check_cancelled(cancel)
        output.mkdir(parents=True)
        instruction = voice_delivery_instruction(voice, delivery, DELIVERIES[delivery]['instruction'], expected=expected, text=text)
        record = generate_preview(cli, output / 'sample.wav', text, instruction,
                                  voice=voice, delivery=delivery, cancel_file=cancel)
        require_reviewed_voice(voice, expected=expected)
        require_selected_request(voice, request.get('expectedVoice'))
        record['selectionRevision'] = revision
        check_cancelled(cancel)
        atomic_json(output / 'summary.json', {'complete': True, 'expectedRuns': 1, 'runs': [record],
                    'jobId': job_id, 'auditoryReview': 'pending', 'qqConnected': False})
        from breeze_catalog import refresh_catalog
        refresh_catalog()
        check_cancelled(cancel)
        result = {'ok': True, 'jobId': job_id, 'record': record}
        atomic_json(result_file, result)
    except Exception as error:
        # A cancelled request must never become a usable complete result.
        if output.exists():
            atomic_json(output / 'summary.json', {'complete': False, 'expectedRuns': 1,
                        'runs': [], 'jobId': job_id, 'error': str(error), 'qqConnected': False})
            from breeze_catalog import refresh_catalog
            refresh_catalog()
        atomic_json(result_file, {'ok': False, 'jobId': job_id, 'error': str(error),
                    'code': 'CANCELLED' if isinstance(error, InterruptedError) else 'FAILED'})
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
