// Register verified original styles, then select through the live idle guard.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { encodeVoiceForQq } from '../reply-voice.mjs';
import { voiceLibrary } from '../voice-library.mjs';

const dir = 'docs/review-20261129/girlish-voices';
await fs.mkdir(dir, { recursive: true });
async function api(route, body = {}) {
  const response = await fetch('http://127.0.0.1:3081/self/api/' + route, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok || !data.ok) throw Error(data.error?.message || 'Local management API unavailable');
  return data.value;
}
const root = path.resolve('companion/app'), target = path.join(root, 'voice-profile.json');
const entries = JSON.parse(await fs.readFile(path.join(root, 'voice-engine/breeze/output/girlish-auditions-20261130/entries.json'), 'utf8'));
assert.equal(entries.length, 3);
const checks = [];
for (const entry of entries) {
  const bytes = await fs.readFile(path.join(root, 'voice-engine/breeze/voices', entry.id + '.breeze'));
  assert.equal(bytes.subarray(0, 4).toString(), 'BRZV');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
  const encoded = await encodeVoiceForQq({ audio: path.join(root, entry.sample) });
  checks.push({ id: entry.id, label: entry.label, durationMs: encoded.durationMs, fixedIdentityVerified: true, codecValid: true });
}
const voice = await api('voice-status');
assert.equal(voice.queue.active, false, 'Wait for active synthesis before registering voices');
assert.equal(voice.queue.waiting, 0, 'Wait for queued synthesis before registering voices');
const before = await fs.readFile(target, 'utf8'), profile = JSON.parse(before);
assert.equal(profile.schemaVersion, 2);
await fs.writeFile(path.join(dir, 'profile-before.json'), before, { flag: 'wx' });
const previous = profile.voices.filter(old => !entries.some(entry => entry.id === old.id));
const next = { ...profile, revision: profile.revision + 1, voices: [...entries, ...previous] };
const temporary = target + '.' + randomUUID() + '.tmp';
try { await fs.writeFile(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' }); await fs.rename(temporary, target); }
finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
const selected = await api('voice-library-select', { id: entries[0].id, expectedRevision: next.revision });
assert.equal(selected.library.currentId, 'girl-clear-20261130');
assert.equal(selected.library.voices.length, 6);
assert.equal(selected.runtime.speech.identityVerified, true);
const report = { checkedAt: new Date().toISOString(), request: 'User requested all three girlish styles',
  styles: checks, currentId: selected.library.currentId, voiceCount: selected.library.voices.length,
  revision: selected.library.revision, listeningReview: 'pending', qqMessagesSent: 0,
  switchingThroughLiveIdleGuard: true, serviceRestartRequired: false };
await fs.writeFile(path.join(dir, 'registration.json'), JSON.stringify(report, null, 2) + '\n');
assert.equal(voiceLibrary.list().currentId, selected.library.currentId);
console.log(JSON.stringify(report));
