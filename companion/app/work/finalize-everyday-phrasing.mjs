import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
const dir = 'docs/review-20261129/everyday-phrasing';
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const [profile, before, application, pipeline, runtime] = await Promise.all([
  read('companion/app/voice-profile.json'), read('companion/app/backup/everyday-phrasing-20261130/profile-before.json'),
  read(dir + '/application.json'), read(dir + '/actual-default-pipeline.json'), read(dir + '/runtime-after.json')]);
const library = voiceLibrary.list();
assert.equal(library.currentId, 'library-shaonv-20261130');
assert.equal(library.voices.length, 5);
const accepted = before.voices.find(voice => voice.id === library.currentId);
const current = profile.voices.find(voice => voice.id === library.currentId);
for (const key of ['id', 'sha256', 'sample', 'sampleSha256', 'referenceAudio', 'deliveryInstructions'])
  assert.deepEqual(current[key], accepted[key]);
assert.equal(current.listeningReview, 'approved');
assert.equal(pipeline.defaultIdentityAndInstructionUnchanged, true);
assert.equal(pipeline.codecValid, true);
assert.equal(pipeline.developerQQMessagesSent, 0);
assert.equal(application.otherDeliveryUpdates.length, 4);
assert.ok(application.otherDeliveryUpdates.every(record => record.identityUnchanged && record.codecValid));
for (const voice of profile.voices) {
  assert.equal(voice.sha256, before.voices.find(old => old.id === voice.id).sha256);
  if (voice.id !== current.id) assert.equal(voice.listeningReview, 'pending');
}
async function api(route, data) {
  const response = await fetch('http://127.0.0.1:3081/self/api/' + route, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data ?? {}) });
  return { status: response.status, data: await response.json() };
}
const live = await api('voice-library-list');
assert.equal(live.data.ok, true);
assert.deepEqual(live.data.value, library);
const samples = [];
for (const voice of library.voices) {
  const response = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + voice.id);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), voiceLibrary.sample(voice.id));
  samples.push({ id: voice.id, label: voice.label, sampleHttpStatus: 200 });
}
const rejectedId = 'library-luoli-20261130';
assert.equal((await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + rejectedId)).status, 404);
const rejectedSelection = await api('voice-library-select', { id: rejectedId, expectedRevision: library.revision });
assert.equal(rejectedSelection.status, 400);
assert.equal(rejectedSelection.data.ok, false);
assert.equal(voiceLibrary.list().currentId, library.currentId);
assert.equal(voiceLibrary.list().revision, library.revision);
assert.equal(runtime.components.speech.state, 'ready');
const transportOnline = runtime.components.transport.state === 'ready';
let links = 0;
for (const file of ['用户使用说明.md', 'README.md', 'docs/项目完善方案-20261129.md', 'companion/app/voice-api.md', dir + '/少女默认与日常语气调整.md']) {
  const text = await fs.readFile(file, 'utf8');
  assert.ok(!text.includes('\uFFFD'));
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    await fs.access(path.resolve(path.dirname(file), link)); links++;
  }
}
const manual = await fs.readFile('用户使用说明.md', 'utf8');
assert.ok(!manual.includes('library-luoli-20261130.wav'));
assert.equal([...manual.matchAll(/\[[^\]]+\]\([^)]*\.wav\)/gu)].length, 5);
const summary = { checkedAt: new Date().toISOString(), task: 'Select accepted girl voice; remove rejected loli; relax other deliveries',
  defaultId: library.currentId, defaultLabel: current.label, acceptedDefaultVoiceInstructionAndSampleUnchanged: true,
  rejectedVoiceRemovedFromListAndSelection: true, totalVoices: 5, samples,
  otherFourVoiceIdentitiesUnchanged: true, otherFourDeliveryUpdated: true, otherDeliveryUserAccepted: false,
  sameTextComparisonAvailable: true, actualDefaultPipelineVerified: true, runtimeReloadRequired: false,
  productionImplementationChanged: false, developerQQMessagesSent: 0, sampleHttpVerified: true,
  rejectedVoiceSampleStatus: 404, rejectedVoiceSelectStatus: 400, localLinksChecked: links,
  runtimeExitCode: runtime.exitCode, qqOnline: transportOnline,
  limitation: transportOnline ? null : 'QQ connection service remains offline; local samples and synthesis passed, QQ delivery requires connection recovery',
  next: 'Keep approved girl delivery unchanged; refine other four only from user listening feedback',
  evidence: ['application.json', 'sample-checks.json', 'actual-default-pipeline.json', 'runtime-after.json', '少女默认与日常语气调整.md'] };
await fs.writeFile(dir + '/completion-summary.json', JSON.stringify(summary, null, 2) + '\n');
const validationFile = 'docs/review-20261129/plan-v4-validation.json', previous = await read(validationFile);
await fs.writeFile(validationFile, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'everyday-phrasing/completion-summary.json', nextTask: summary.next,
  scope: 'Accepted girl selected with identical identity/delivery/sample; loli removed and API rejection verified. Other four identities retained with shorter casual direction and same-text comparisons. Five HTTP samples and actual default synthesis/codec pass. No reload. QQ transport status recorded separately.' }, null, 2) + '\n');
console.log(JSON.stringify({ default: current.label, voices: 5, acceptedDefaultUnchanged: true,
  rejectedVoiceRemoved: true, otherNewDeliveriesPending: true, runtimeExitCode: runtime.exitCode,
  qqOnline: transportOnline, localLinksChecked: links }));
