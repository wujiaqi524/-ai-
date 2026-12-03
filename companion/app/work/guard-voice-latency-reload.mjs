// Verify no in-flight work and no fresh owner message; never stores private text.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { userRegistry } from '../user-registry.mjs';
async function api(name, body = {}) {
  const response = await fetch('http://127.0.0.1:3081/self/api/' + name, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  const result = await response.json();
  assert.equal(result.ok, true);
  return result.value;
}
const [scheduler, storage, voice, recognition, history] = await Promise.all([
  api('chat-scheduler-status'), api('chat-storage-status'), api('voice-status'), api('recognition-status'),
  api('chat-history', { agentId: 'qq:' + userRegistry.read().owner })]);
assert.equal(scheduler.active, 0); assert.equal(scheduler.pending, 0); assert.equal(scheduler.busyAgents, 0);
assert.ok(['idle', 'saved'].includes(storage.primary?.state) && storage.primary.pending === 0
  && storage.primary.requestedRevision === storage.primary.savedRevision && !storage.primary.error);
assert.ok(['idle', 'saved', 'disabled'].includes(storage.mirror?.state) && storage.mirror.pending === 0);
assert.equal(voice.queue.active, false); assert.equal(voice.queue.waiting, 0);
assert.equal(recognition.active, 0);
const latest = history.messages.findLast(m => m.role === 'user');
const raw = latest?.ts ?? latest?.timestamp ?? latest?.createdAt ?? latest?.time;
const timestamp = typeof raw === 'number' ? raw : Date.parse(raw);
assert.ok(Number.isFinite(timestamp), 'Latest owner message timestamp unavailable');
const ageMs = Date.now() - timestamp;
assert.ok(ageMs >= 30000, 'Owner message is still fresh; do not reload');
const report = { checkedAt: new Date().toISOString(), schedulerIdle: true, storageSafe: true,
  voiceQueueIdle: true, recognitionIdle: true, latestOwnerMessageAgeMs: ageMs, privateTextStored: false };
await fs.writeFile('docs/review-20261129/voice-latency/reload-guard.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
