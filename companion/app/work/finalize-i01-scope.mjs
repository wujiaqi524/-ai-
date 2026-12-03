import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
const dir = 'docs/review-20261129/i-01';
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const log = async file => { const bytes = await fs.readFile(file); return bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8'); };
const [runtime, transport, profile] = await Promise.all([read(dir + '/runtime-after.json'),
  read('docs/review-20261129/qq-recovery/transport-verification.json'), read('companion/app/voice-profile.json')]);
assert.equal(runtime.exitCode, 0);
assert.equal(transport.allOnline, true);
assert.ok(transport.checks.every(account => account.boundConfigVerified && account.eventPushConfigured));
assert.equal(transport.qqMessagesSent, 0);
assert.equal(profile.voice.id, 'library-shaonv-20261130');
assert.equal(profile.voices.length, 5);
const checks = { specialty: await log(dir + '/task-scope-checks.log'), image: await log(dir + '/image-checks.log'),
  recovery: await log(dir + '/recovery-plan-checks.log'), chat: await log(dir + '/chat-checks.log') };
for (const value of Object.values(checks)) assert.ok(!/ℹ fail [1-9]/u.test(value));
assert.match(checks.specialty, /tests 19/u);
assert.match(checks.image, /tests 130/u);
assert.match(checks.image, /Image offline suite passed/u);
assert.match(checks.recovery, /tests 30/u);
assert.match(checks.chat, /all offline tests and 5 regression scripts/u);
let links = 0;
for (const file of ['README.md', '用户使用说明.md', 'docs/项目完善方案-20261129.md', dir + '/图片闭环实施计划.md']) {
  const text = await fs.readFile(file, 'utf8'); assert.ok(!text.includes('\uFFFD'));
  for (const m of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = m[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    await fs.access(path.resolve(path.dirname(file), link)); links++;
  }
}
const summary = { checkedAt: new Date().toISOString(), task: 'QQ connection recovery and first I-01 image lifecycle patch',
  scope: 'Original bot account retained across image poll/cancel/recovery; wrong-account cancellation rejected',
  qqRecoveredAfterUserScan: true, qqOnline: true, onebotConfigurationMatches: true, callbackConfigured: true,
  newInboundDeliveryVerified: false, runtimeExitCode: 0, defaultVoiceUnchanged: true,
  voiceTuningPausedByUser: true, voices: 5, newQQTestMessagesSent: 0, realHistoriesRewritten: false,
  onlyDshAndImageReloaded: true, oldJobsReplayed: false,
  tests: { specialty: 19, image: 130, imageIntegration: 9, recoveryAndPlan: 30,
    chatGroups: [...checks.chat.matchAll(/ℹ tests (\d+)/gu)].map(m => +m[1]), chatRegressionScripts: 5, countsMayOverlap: true },
  localLinksChecked: links, i01EntireTaskComplete: false,
  next: 'I-01 next batch: distinguish current image request, old-image question, progress and casual conversation; then replacement/supplement loop',
  evidence: ['task-scope-checks.log', 'image-checks.log', 'chat-checks.log', 'recovery-plan-checks.log',
    'runtime-before.json', 'runtime-after.json', '../qq-recovery/transport-verification.json', '图片闭环实施计划.md'] };
await fs.writeFile(dir + '/completion-summary.json', JSON.stringify(summary, null, 2) + '\n');
const validationFile = 'docs/review-20261129/plan-v4-validation.json', previous = await read(validationFile);
await fs.writeFile(validationFile, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'i-01/completion-summary.json', nextTask: summary.next,
  scope: 'Voice tuning paused; accepted girl and five choices preserved. User reauthenticated QQ; login, bound OneBot and callback config verified. First I-01 account-scoped poll/cancel/recovery fix tested and loaded, runtime 0. No test sends. Full I-01 remains in progress.' }, null, 2) + '\n');
console.log(JSON.stringify({ qqOnline: true, runtimeExitCode: 0, firstImageBatchLoaded: true,
  defaultVoiceUnchanged: true, testsPassed: true, next: summary.next }));
