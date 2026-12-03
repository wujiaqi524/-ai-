// Data-only live update, with version guards and owned worker release via API.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/everyday-phrasing', file = 'companion/app/voice-profile.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = value => JSON.parse(fs.readFileSync(value, 'utf8'));
async function api(route, body = {}) {
  const response = await fetch('http://127.0.0.1:3081/self/api/' + route, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const result = await response.json();
  if (!response.ok || !result.ok) throw Error(result.error?.message || 'Local status unavailable');
  return result.value;
}
const before = read('companion/app/backup/everyday-phrasing-20261130/profile-before.json');
const suite = read('companion/app/voice-engine/breeze/output/everyday-phrasing-20261130/summary.json');
assert.equal(suite.complete, true);
assert.equal(suite.runs.length, 4);
const girlId = 'library-shaonv-20261130', rejectedId = 'library-luoli-20261130';
const approvedGirl = before.voices.find(voice => voice.id === girlId);
assert.ok(approvedGirl);
const updates = [];
for (const record of suite.runs) {
  const entry = before.voices.find(voice => voice.id === record.savedVoice.id);
  assert.equal(record.savedVoice.sha256, entry.sha256);
  assert.equal(hash(fs.readFileSync(path.join('companion/app/voice-engine/breeze/voices', entry.id + '.breeze'))), entry.sha256);
  const encoded = await encodeVoiceForQq(record);
  updates.push({ id: entry.id, label: entry.label, identityUnchanged: true, codecValid: true, durationMs: encoded.durationMs });
}
const initial = await api('voice-library-list');
await api('voice-library-select', { id: girlId, expectedRevision: initial.revision });
const state = await api('voice-status');
assert.equal(state.queue.active, false); assert.equal(state.queue.waiting, 0);
const current = read(file);
assert.equal(current.voice.id, girlId);
const voices = current.voices.filter(voice => voice.id !== rejectedId).map(voice => {
  if (voice.id === girlId) return { ...voice, timbreReview: 'approved', listeningReview: 'approved',
    listeningReviewBasis: '用户明确要求默认用最后一个少女，认可其说话语气；本批保留声音、指令和样音原值' };
  const record = suite.runs.find(run => run.savedVoice.id === voice.id);
  assert.ok(record);
  return { ...voice, listeningReview: 'pending',
    listeningReviewBasis: '用户反馈其他声音有端着说话的感觉，本批仅调整日常语气，等待试听',
    sample: path.relative(path.resolve('companion/app'), record.audio).split(path.sep).join('/'),
    sampleSha256: hash(fs.readFileSync(record.audio)), durationSeconds: record.durationSeconds,
    deliveryInstructions: { ...voice.deliveryInstructions, chat: record.instruction },
    deliveryRevision: 'everyday-phrasing-20261130a' };
});
assert.equal(voices.length, 5);
const unchangedGirl = voices.find(voice => voice.id === girlId);
for (const key of ['id', 'sha256', 'sample', 'sampleSha256', 'referenceAudio', 'deliveryInstructions'])
  assert.deepEqual(unchangedGirl[key], approvedGirl[key], 'Accepted girl must stay unchanged: ' + key);
const next = { ...current, revision: current.revision + 1, voices,
  activeAuthorization: { type: 'owner-selection', at: new Date().toISOString(),
    basis: '用户指定少女默认、拒绝萝莉感，并要求其他声音更像日常说话' } };
const temporary = file + '.' + randomUUID() + '.tmp';
try { fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' }); fs.renameSync(temporary, file); }
finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
// Same-ID selection also releases any idle model with the old catalog fingerprint.
const selected = await api('voice-library-select', { id: girlId, expectedRevision: next.revision });
assert.equal(selected.library.currentId, girlId);
assert.equal(selected.library.voices.length, 5);
assert.equal(selected.runtime.speech.reviewed, true);
const report = { checkedAt: new Date().toISOString(), defaultId: girlId, removedId: rejectedId,
  acceptedDefaultIdentityInstructionAndSampleUnchanged: true, totalVoices: 5, otherDeliveryUpdates: updates,
  runtimeReloadRequired: false, developerQQMessagesSent: 0, newDeliveryListeningReview: 'pending',
  previousSamples: suite.runs.map(run => ({ id: run.savedVoice.id, file: run.previousSample })) };
fs.writeFileSync(dir + '/application.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
