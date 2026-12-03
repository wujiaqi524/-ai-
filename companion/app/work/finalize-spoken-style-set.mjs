import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
import { voiceRuntimeStatus } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/spoken-style-voices';
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const [preparation, pipeline, runtime] = await Promise.all([
  read(dir + '/preparation.json'), read(dir + '/selected-pipeline.json'), read(dir + '/runtime-after.json')]);
const library = voiceLibrary.list(), status = voiceRuntimeStatus();
assert.equal(library.currentId, 'spoken-sweet-v2-20261130');
assert.equal(library.voices.length, 3);
assert.ok(library.voices.every(voice => voice.available && voice.previewAvailable && voice.listeningReview === 'pending'));
assert.equal(status.speech.identityVerified, true);
assert.equal(status.speech.authorized, true);
assert.equal(status.speech.reviewed, false);
assert.equal(runtime.exitCode, 0);
assert.equal(pipeline.results.length, 2);
assert.equal(pipeline.results[1].modelReused, true);
assert.ok(pipeline.results.every(result => result.codecValid && result.identityVerified));
const checks = [];
for (const voice of library.voices) {
  const response = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + voice.id);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes, voiceLibrary.sample(voice.id));
  checks.push({ id: voice.id, label: voice.label, sampleHttpStatus: response.status, sampleIdentityVerified: true });
}
for (const id of preparation.retiredCurrentIds) {
  const response = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + id);
  assert.equal(response.status, 404);
}
let links = 0;
for (const file of ['用户使用说明.md', 'README.md', 'docs/项目完善方案-20261129.md', 'companion/app/voice-api.md', dir + '/按视频参考调整音色.md']) {
  const text = await fs.readFile(file, 'utf8');
  assert.ok(!text.includes('\uFFFD'));
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    await fs.access(path.resolve(path.dirname(file), link)); links++;
  }
}
const manual = await fs.readFile('用户使用说明.md', 'utf8');
assert.equal([...manual.matchAll(/\[[^\]]+\]\([^)]*\.wav\)/gu)].length, 3);
assert.ok(!manual.includes('girlish-auditions-20261130'));
const logBytes = await fs.readFile(dir + '/library-checks.log');
const log = logBytes.toString(logBytes[0] === 0xff && logBytes[1] === 0xfe ? 'utf16le' : 'utf8');
assert.match(log, /tests 15[\s\S]*fail 0/u);
const summary = { checkedAt: new Date().toISOString(), task: 'Replace rejected voices using two spoken style references',
  currentId: library.currentId, currentLabel: status.voiceLabel, voices: checks, retiredVoicesHidden: true,
  referenceAnalysis: 'Both complete spoken recordings separated locally; full original mixed song and 20-second isolated excerpt examined',
  privateReferencesUploaded: false, referenceCloningPerformed: false, developerQQMessagesSent: 0,
  listeningReview: 'pending', subjectiveSimilarityVerified: false, actualSelectedPipelineVerified: true,
  modelReusedInSecondRequest: true, runtimeExitCode: runtime.exitCode, onlyDshReloaded: true,
  regressionTests: 15, regressionEvidence: 'library-checks.log',
  codeScope: 'New synthesis/verification scripts and voice data only; live switching implementation unchanged',
  localLinksChecked: links,
  next: 'User compares these three neutral samples to supplied spoken references; refine chosen style before image work',
  evidence: ['reference-analysis.json', 'first-trial-analysis.json', 'candidate-analysis.json', 'preparation.json',
    'selected-pipeline.json', 'runtime-after.json', 'library-checks.log', '按视频参考调整音色.md'] };
await fs.writeFile(dir + '/completion-summary.json', JSON.stringify(summary, null, 2) + '\n');
const validation = 'docs/review-20261129/plan-v4-validation.json', previous = await read(validation);
await fs.writeFile(validation, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'spoken-style-voices/completion-summary.json', nextTask: summary.next,
  scope: 'All rejected voices removed from menu. Three original spoken-style candidates replace the set; soft-sweet selected. Local source analysis, fixed identity, codec, selected pipeline, HTTP samples, old sample rejection, and runtime checks pass; subjective resemblance pending.' }, null, 2) + '\n');
console.log(JSON.stringify({ currentLabel: summary.currentLabel, voices: 3, runtimeExitCode: 0,
  sampleLinksVerified: true, retiredSamplesRejected: true, listeningReview: 'pending', localLinksChecked: links }));
