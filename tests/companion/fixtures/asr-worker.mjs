// A real disposable child process for protocol, queue and cancellation tests.
import readline from 'node:readline';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const mode = process.env.ASR_FIXTURE_MODE;
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
if (mode === 'startup-hang') setInterval(() => {}, 1000);
else if (mode === 'bad-ready') send({ type: 'ready', version: 'old' });
else if (mode === 'fatal') send({ type: 'fatal', code: 'integrity-mismatch' });
else {
  send({ type: 'ready', version: 'sensevoice-adapter-20261130a', loadMs: 1,
    dependenciesVerified: true, modelLoadVerified: true, decoderVerified: true, networkDisabled: true });
  readline.createInterface({ input: process.stdin }).on('line', line => {
    const request = JSON.parse(line), name = path.basename(request.path);
    if (name.startsWith('nested')) {
      const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { windowsHide: true, stdio: 'ignore' });
      fs.writeFileSync(request.path + '.pid', String(child.pid));
      return;
    }
    if (name.startsWith('hang')) return;
    if (name.startsWith('crash')) return process.exit(3);
    if (name.startsWith('broken')) return process.stdout.write('not json\n');
    if (name.startsWith('decode')) return send({ type: 'error', id: request.id, code: 'decode-failed' });
    const value = { text: 'fixture speech', duration: 1, hasMoreAudio: name.startsWith('partial'),
      segments: [{ text: 'fixture speech', language: 'en', audioEvent: 'Speech', start: 0, end: 1 }],
      status: 'transcribed', inputQuality: 'not-assessed', audioUploaded: false, emotion: 'do not forward', file: 'do not forward' };
    setTimeout(() => send({ type: 'result', id: request.id, value, processingMs: 1 }), name.startsWith('slow') ? 250 : 0);
  });
}
