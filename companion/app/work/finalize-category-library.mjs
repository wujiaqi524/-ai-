import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
import { voiceRuntimeStatus } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/voice-categories';
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const [profile, before, preparation, actual, runtime] = await Promise.all([
  read('companion/app/voice-profile.json'), read('companion/app/backup/voice-categories-20261130/profile-before.json'),
  read(dir + '/preparation.json'), read(dir + '/actual-selected-pipeline.json'), read(dir + '/runtime-after.json')]);
const library = voiceLibrary.list(), status = voiceRuntimeStatus();
assert.equal(library.voices.length, 6);
assert.equal(library.currentId, 'spoken-sweet-v2-20261130');
const original = before.voices.find(voice => voice.id === before.voice.id);
const current = profile.voices.find(voice => voice.id === profile.voice.id);
for (const key of ['id', 'sha256', 'sample', 'sampleSha256', 'deliveryInstructions', 'referenceAudio'])
  assert.deepEqual(current[key], original[key]);
assert.equal(current.listeningReview, 'approved');
assert.equal(status.speech.identityVerified, true);
assert.equal(status.speech.reviewed, true);
assert.equal(actual.defaultRestored, true);
assert.equal(actual.results[0].codecValid, true);
assert.equal(actual.results[0].instructionVerified, true);
assert.ok(preparation.newVoices.every(voice => voice.identityVerified && voice.codecValid));
const liveResponse = await fetch('http://127.0.0.1:3081/self/api/voice-library-list', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
const live = await liveResponse.json();
assert.equal(live.ok, true);
assert.deepEqual(live.value, library);
const samples = [];
for (const voice of library.voices) {
  const response = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + voice.id);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), voiceLibrary.sample(voice.id));
  samples.push({ id: voice.id, label: voice.label, sampleHttpStatus: response.status });
}
const rejectedId = 'spoken-playful-v2-20261130';
assert.ok(!library.voices.some(voice => voice.id === rejectedId));
assert.equal((await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + rejectedId)).status, 404);
assert.equal(runtime.components.speech.state, 'ready');
const offline = runtime.components.transport.state !== 'ready';
assert.equal(runtime.exitCode, offline ? 1 : 0);
const logBytes = await fs.readFile(dir + '/library-checks.log');
const log = logBytes.toString(logBytes[0] === 0xff && logBytes[1] === 0xfe ? 'utf16le' : 'utf8');
assert.match(log, /tests 6[\s\S]*fail 0/u);
let links = 0;
for (const file of ['用户使用说明.md', 'README.md', 'docs/项目完善方案-20261129.md', 'companion/app/voice-api.md', dir + '/音色分类扩充方案.md']) {
  const text = await fs.readFile(file, 'utf8');
  assert.ok(!text.includes('\uFFFD'));
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    await fs.access(path.resolve(path.dirname(file), link)); links++;
  }
}
const summary = { checkedAt: new Date().toISOString(), task: 'Add four requested voice categories, preserve accepted default',
  currentId: library.currentId, voices: samples, categories: preparation.newVoices.map(voice => voice.category),
  acceptedDefaultVoiceUnchanged: true, acceptedDefaultInstructionUnchanged: true, acceptedDefaultSampleUnchanged: true,
  acceptedDefaultListeningReview: 'approved', newVoicesListeningReview: 'pending',
  selectedNewVoicePipelineVerified: true, defaultRestored: true, sampleHttpVerified: true, rejectedVoiceStillHidden: true,
  voiceLibraryTests: 6, localLinksChecked: links, onlyDshReloaded: true, developerQQMessagesSent: 0,
  runtimeExitCode: runtime.exitCode, qqOnline: !offline,
  limitation: offline ? 'QQ connection service was already unavailable before reload; local synthesis/menu pass, QQ messaging requires service recovery' : null,
  next: 'User compares the four new categories while the approved soft-sweet voice remains default; restore QQ connection before messaging',
  evidence: ['preparation.json', 'sample-analysis.json', 'actual-selected-pipeline.json', 'library-checks.log',
    'runtime-before.json', 'runtime-after.json', '音色分类扩充方案.md'] };
await fs.writeFile(dir + '/completion-summary.json', JSON.stringify(summary, null, 2) + '\n');
const validationFile = 'docs/review-20261129/plan-v4-validation.json', previous = await read(validationFile);
await fs.writeFile(validationFile, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'voice-categories/completion-summary.json', nextTask: summary.next,
  scope: 'Accepted soft-sweet voice/delivery/sample preserved and approval saved. Four original styles added, six choices verified through HTTP and codec. One added style passed selected application synthesis. QQ transport unavailable before and after reload; local checks do not claim QQ delivery.' }, null, 2) + '\n');
console.log(JSON.stringify({ voices: 6, categories: summary.categories, defaultPreserved: true,
  samplesVerified: true, runtimeExitCode: runtime.exitCode, qqOnline: !offline, newListeningReview: 'pending' }));
