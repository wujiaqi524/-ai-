// Read-only, sanitized runtime evidence. Never fetch private histories or model output.
import fs from 'node:fs';
import path from 'node:path';
import { checkRuntime } from './check-runtime.mjs';

const target = process.argv[2];
if (!target || path.extname(target) !== '.json') throw Error('Supply a JSON evidence file');
async function api(name, optional = false) {
  const response = await fetch('http://127.0.0.1:3081/self/api/' + name, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{}', redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (optional && response.status === 404) return null;
  const data = await response.json();
  if (!response.ok || data.ok !== true) throw Error('Status unavailable: ' + name);
  return data.value;
}
const [runtime, scheduler, storage, voice, recognition, access, turnPlan, context, mode, dialogue, isolation, recovery] = await Promise.all([
  checkRuntime(), api('chat-scheduler-status'), api('chat-storage-status'), api('voice-status'),
  api('recognition-status'), api('access-status'), api('turn-plan-status'), api('context-policy-status'), api('voice-mode-status', true), api('dialogue-policy-status', true), api('peer-isolation-status', true), api('task-recovery-status', true),
]);
const report = { ...runtime, details: { scheduler, storage, speech: voice.speech, voiceQueue: voice.queue,
  continuous: voice.continuous ?? null, replyMode: voice.replyMode, outputEnabled: voice.enabled,
  recognition: { version: recognition.version, active: recognition.active, asr: recognition.asr,
    available: recognition.available, realQQInputVerified: recognition.realQQInputVerified },
  access: { version: access.version, leaseVersion: access.leaseVersion ?? null,
    registryReady: access.registryReady, ownerAnchorVerified: access.ownerAnchorVerified },
  ingress: access.ingress, turnPlan, context, mode, dialogue, isolation, recovery } };
fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
fs.writeFileSync(target, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ runtimeExitCode: runtime.exitCode, storageCanReload: runtime.components.storage.canReload,
  scheduler, voiceQueue: voice.queue, asrActive: recognition.active, continuous: report.details.continuous,
  contextVersion: context.version, mode, dialogue, isolation, recovery, evidence: target }, null, 2));
process.exitCode = runtime.exitCode;
