import fs from 'node:fs';
import path from 'node:path';
import { checkRuntime } from '../../../scripts/check-runtime.mjs';

// Read-only inspection; never request histories, account details or model output.
const stage = process.argv[2];
if (!['before', 'after'].includes(stage)) throw Error('Expected before or after');
const dir = path.resolve('docs/review-20261129/p1-03');
async function api(name, optional = false) {
  const response = await fetch('http://127.0.0.1:3081/self/api/' + name, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (optional && response.status === 404) return null;
  const data = await response.json();
  if (!response.ok || data.ok !== true) throw Error('Status API unavailable: ' + name);
  return data.value;
}
const runtime = await checkRuntime();
const [scheduler, storage, voice, recognition, access, turnPlan, context] = await Promise.all([
  api('chat-scheduler-status'), api('chat-storage-status'), api('voice-status'),
  api('recognition-status'), api('access-status'), api('turn-plan-status'),
  api('context-policy-status', stage === 'before'),
]);
const snapshot = { ...runtime, details: { scheduler, storage,
  speech: voice.speech, voiceQueue: voice.queue,
  recognition: { version: recognition.version, active: recognition.active, asr: recognition.asr,
    available: recognition.available, realQQInputVerified: recognition.realQQInputVerified },
  ingress: access.ingress, turnPlan, context } };
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, `runtime-${stage}-load.json`), JSON.stringify(snapshot, null, 2) + '\n');
console.log(JSON.stringify({ stage, runtimeExitCode: runtime.exitCode, scheduler, storage,
  voiceKeys: Object.keys(voice), speech: voice.speech, voiceQueue: voice.queue,
  recognition: snapshot.details.recognition, ingress: access.ingress, context }, null, 2));
process.exitCode = runtime.exitCode;
