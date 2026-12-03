import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = 'docs/review-20261129/voice-latency';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const log = file => {
  const b = fs.readFileSync(file);
  return b.toString(b[0] === 0xff && b[1] === 0xfe ? 'utf16le' : 'utf8');
};
const runtime = read(dir + '/runtime-after-load.json');
assert.equal(runtime.exitCode, 0);
assert.equal(runtime.details.voiceQueue.worker.version, 'voice-resident-20261130a');
assert.equal(runtime.details.speech.textPolicyVersion, 'voice-text-20261130b');
assert.equal(runtime.details.speech.identityVerified, true);
assert.equal(runtime.details.recognition.available, true);
const chat = log(dir + '/chat-checks.log'), policy = log(dir + '/policy-checks.log');
assert.match(chat, /all offline tests and 5 regression scripts/u);
assert.ok(!/fail [1-9]/u.test(chat));
assert.match(policy, /tests 60/u); assert.match(policy, /fail 0/u);
assert.match(log(dir + '/python-checks.log'), /Ran 18 tests[\s\S]*OK/u);
const comparison = read(dir + '/local-comparison-no-warmup.json');
assert.equal(comparison.qqMessagesSent, 0);
assert.equal(comparison.results[2].modelReused, true);
assert.equal(comparison.results[3].modelReused, true);
const audition = read('companion/app/voice-engine/breeze/output/delivery-tune-20261130/summary.json');
assert.equal(audition.productionInstructionChanged, false);
let links = 0;
for (const file of ['README.md', 'docs/项目完善方案-20261129.md', dir + '/语音等待与自然语气优化.md']) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  assert.ok(!text.includes('\uFFFD'));
  assert.equal((text.match(/^```/gmu) ?? []).length % 2, 0);
  for (const m of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = m[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), link)), file + ': ' + link);
    links++;
  }
}
const summary = { checkedAt: new Date().toISOString(), task: 'Reduce voice latency and improve natural spoken wording',
  userFeedback: { playbackConfirmed: true, voiceIdentityAccepted: true, latencyAndDeliveryNeedImprovement: true },
  version: 'voice-resident-20261130a', textPolicyVersion: 'voice-text-20261130b',
  originalSavedVoiceAndModelPreserved: true, productionTtsInstructionChanged: false,
  onlyDshReloaded: true, runtimeExitCode: 0, developerQQTestMessagesSent: 0,
  localComparison: comparison.results, idleReleaseMs: 90000,
  verification: { chatGroupCounts: [...chat.matchAll(/tests (\d+)/gu)].map(m => +m[1]),
    chatRegressionScripts: 5, policyTests: 60, pythonTests: 18, newResidentTests: 8,
    countsMayOverlap: true, localLinksChecked: links },
  limitations: ['Cold startup still about 14 seconds in measured sample', 'Local timings exclude LLM and QQ transport',
    'Warm PCM not byte identical despite same saved voice and seed', 'Relaxed delivery candidate is not enabled'],
  pending: ['Real continuous conversation speed', 'Subjective naturalness after new wording', 'User comparison of optional relaxed delivery'],
  next: 'Tune delivery based on audition feedback and actual voice stage timings; I-01 remains after voice experience stabilizes',
  evidence: ['local-comparison-no-warmup.json', 'local-comparison.json', 'pcm-comparison.json', 'chat-checks.log',
    'policy-checks.log', 'python-checks.log', 'runtime-before-load.json', 'reload-guard.json', 'runtime-after-load.json', '语音等待与自然语气优化.md'] };
write(dir + '/completion-summary.json', summary);
const validationFile = 'docs/review-20261129/plan-v4-validation.json', validation = read(validationFile);
write(validationFile, { ...validation, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'voice-latency/completion-summary.json', nextTask: summary.next,
  scope: 'User confirmed voice playback and accepted timbre. Resident synthesis and natural phrasing loaded; warm local generation about 2.1s, cold about 14s. Relaxed direction sample awaits listening; no automated QQ test sends.' });
console.log(JSON.stringify({ runtimeExitCode: 0, loaded: summary.version, checks: summary.verification, instructionCandidateEnabled: false }));
