import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
import { voiceRuntimeStatus } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/natural-delivery';
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const library = voiceLibrary.list(), status = voiceRuntimeStatus();
assert.equal(library.voices.length, 2);
assert.ok(library.voices.every(voice => voice.timbreReview === 'approved' && voice.listeningReview === 'pending'));
assert.equal(library.currentId, 'spoken-sweet-v2-20261130');
assert.equal(status.speech.identityVerified, true);
const [preparation, pipeline, runtime] = await Promise.all([
  read(dir + '/preparation.json'), read(dir + '/actual-pipeline.json'), read(dir + '/runtime-after.json')]);
assert.equal(runtime.exitCode, 0);
assert.ok(pipeline.results.every(result => result.instructionApplied && result.codecValid && result.selectedIdentityVerified));
assert.equal(pipeline.results[1].modelReused, true);
assert.equal(pipeline.qqMessagesSent, 0);
for (const voice of library.voices) {
  const response = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + voice.id);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), voiceLibrary.sample(voice.id));
}
const rejected = await fetch('http://127.0.0.1:3081/self/api/voice-sample?id=' + preparation.rejectedId);
assert.equal(rejected.status, 404);
const readLog = async file => {
  const bytes = await fs.readFile(file);
  return bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
};
const chat = await readLog(dir + '/chat-checks.log'), policy = await readLog(dir + '/policy-checks.log');
assert.match(chat, /all offline tests and 5 regression scripts/u);
assert.ok(!/fail [1-9]/u.test(chat));
assert.match(policy, /tests 66[\s\S]*fail 0/u);
assert.match(await readLog(dir + '/python-checks.log'), /Ran 21 tests[\s\S]*OK/u);
let links = 0;
for (const file of ['用户使用说明.md', 'README.md', 'docs/项目完善方案-20261129.md', 'companion/app/voice-api.md', dir + '/保留音色调整自然语气.md']) {
  const text = await fs.readFile(file, 'utf8');
  assert.ok(!text.includes('\uFFFD'));
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    await fs.access(path.resolve(path.dirname(file), link)); links++;
  }
}
const summary = { checkedAt: new Date().toISOString(), task: 'Keep accepted timbres and refine everyday delivery',
  currentId: library.currentId, voices: library.voices, rejectedVoiceRemoved: true,
  voiceFilesUnchanged: preparation.checks.every(check => check.voiceFileUnchanged),
  newDeliveryConfigured: true, actualInstructionAppliedInResidentAndOneShot: true,
  timbreUserAccepted: true, newDeliveryUserAccepted: false, developerQQMessagesSent: 0,
  verification: { chatGroupCounts: [...chat.matchAll(/tests (\d+)/gu)].map(match => +match[1]),
    chatRegressionScripts: 5, policyTests: 66, pythonTests: 21, countsMayOverlap: true,
    sampleHttpVerified: true, rejectedSampleHttpStatus: 404, actualPipelineRequests: pipeline.results.length,
    runtimeExitCode: runtime.exitCode, localLinksChecked: links },
  next: 'Compare two updated delivery samples with user; keep accepted identities and tune pauses/emphasis/endings',
  evidence: ['preparation.json', 'sample-audio-analysis.json', 'actual-pipeline.json', 'chat-checks.log',
    'policy-checks.log', 'python-checks.log', 'runtime-after.json', '保留音色调整自然语气.md'] };
await fs.writeFile(dir + '/completion-summary.json', JSON.stringify(summary, null, 2) + '\n');
const validationFile = 'docs/review-20261129/plan-v4-validation.json', previous = await read(validationFile);
await fs.writeFile(validationFile, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'natural-delivery/completion-summary.json', nextTask: summary.next,
  scope: 'User accepted first/third timbre, rejected second. Rejected removed; accepted identities unchanged with per-voice casual delivery applied in both synthesis paths. Same-text A/B samples, codec, regression and runtime passed; naturalness pending.' }, null, 2) + '\n');
console.log(JSON.stringify({ voices: 2, rejectedRemoved: true, voiceFilesUnchanged: summary.voiceFilesUnchanged,
  naturalDeliveryLoaded: true, runtimeExitCode: runtime.exitCode, newDeliveryUserAccepted: false,
  checks: summary.verification }));
