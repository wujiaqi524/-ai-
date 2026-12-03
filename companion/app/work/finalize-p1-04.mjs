import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const dir = 'docs/review-20261129/p1-04';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const before = read(dir + '/runtime-before-final-load.json'), after = read(dir + '/runtime-after-load.json');
const image = read(dir + '/image-after-load.json'), processes = read(dir + '/runtime-process-check.json');
const d = after.details;
const validation = {
  checkedAt: new Date().toISOString(), version: d.recovery?.version,
  singleStore: d.recovery?.store === 'existing-chat-history', autoReplay: d.recovery?.autoReplay,
  queuedAfterRestart: d.recovery?.queuedAfterRestart, uncertainAfterRestart: d.recovery?.uncertainAfterRestart,
  realCrashDeliveryVerified: d.recovery?.realCrashDeliveryVerified,
  imageRecoveryVersion: image.taskRecovery?.version,
  imageReadOnlyReceiptRecovery: image.taskRecovery?.readOnlyReceiptRecovery === true,
  imageIdle: image.ok === true && image.busy === false && image.taskRecovery?.activeJobs === 0,
  contextVersion: d.context.version, continuousVersion: d.mode.version, dialogueVersion: d.dialogue.version,
  isolationVersion: d.isolation.version, inputVersion: d.recognition.version, textPolicyVersion: d.speech.textPolicyVersion,
  planVersion: d.turnPlan.version, voiceIdentityVerified: d.speech.identityVerified === true,
  transportReady: after.components.transport.state === 'ready',
  storageReady: after.components.storage.state === 'ready' && after.components.storage.canReload === true,
  schedulerIdle: d.scheduler.active === 0 && d.scheduler.pending === 0 && d.scheduler.busyAgents === 0,
  speechIdle: !d.voiceQueue.active && d.voiceQueue.waiting === 0,
  inputIdle: d.recognition.active === 0 && !d.recognition.asr.active && d.recognition.asr.waiting === 0,
  beforeReloadIdle: before.components.storage.canReload === true && before.details.scheduler.active === 0
    && before.details.scheduler.pending === 0 && !before.details.voiceQueue.active && before.details.recognition.active === 0,
  maintainedPluginCurrent: after.patch.current === true, runtimeExitCode: after.exitCode,
  dshProcessVerified: processes.dsh.listenerUnique && processes.dsh.executableVerified && processes.dsh.commandVerified && processes.dsh.startedAfterSources,
  imageProcessVerified: processes.image.listenerUnique && processes.image.executableVerified && processes.image.commandVerified && processes.image.startedAfterSources,
  onlyDshAndImagesReloaded: true, messagesSentByValidation: 0, realMediaGeneratedByValidation: 0,
  liveModelCallsByValidation: 0, realUserHistoryMigrated: false,
};
assert.equal(validation.version, 'task-recovery-20261130a'); assert.equal(validation.imageRecoveryVersion, validation.version);
assert.equal(validation.autoReplay, false); assert.equal(validation.queuedAfterRestart, 'interrupted');
assert.equal(validation.uncertainAfterRestart, 'unconfirmed'); assert.equal(validation.realCrashDeliveryVerified, false);
assert.equal(validation.contextVersion, 'context-sources-20261130a');
assert.equal(validation.continuousVersion, 'continuous-voice-20261130a');
assert.equal(validation.dialogueVersion, 'natural-dialogue-20261130a');
assert.equal(validation.isolationVersion, 'peer-isolation-20261130a');
assert.equal(validation.inputVersion, 'qq-audio-input-20261130a');
assert.equal(validation.textPolicyVersion, 'voice-text-20261130a');
assert.equal(validation.planVersion, 'turn-plan-20261130a'); assert.equal(validation.runtimeExitCode, 0);
for (const key of ['singleStore', 'imageReadOnlyReceiptRecovery', 'imageIdle', 'voiceIdentityVerified', 'transportReady',
  'storageReady', 'schedulerIdle', 'speechIdle', 'inputIdle', 'beforeReloadIdle', 'maintainedPluginCurrent',
  'dshProcessVerified', 'imageProcessVerified']) assert.equal(validation[key], true, key);
write(dir + '/runtime-validation.json', validation);

const log = fs.readFileSync(dir + '/offline-checks.log', 'utf8');
assert.deepEqual([...log.matchAll(/^ℹ tests (\d+)/gmu)].map(m => +m[1]), [235, 4, 28, 188, 127]);
assert.ok(!/^ℹ fail [1-9]/mu.test(log)); assert.match(log, /PASS: all offline tests and 5 regression scripts/u);
assert.match(log, /Offline image check passed: 9 checks/u);
const finalLog = fs.readFileSync(dir + '/final-recovery-tests.log', 'utf8');
assert.match(finalLog, /ℹ tests 75/u); assert.match(finalLog, /ℹ pass 75/u); assert.match(finalLog, /ℹ fail 0/u);
const sources = ['companion/app/task-store.mjs', 'companion/app/qq-message-history.mjs', 'companion/app/reply-voice.mjs',
  'companion/app/image-client.mjs', 'companion/app/selfie.mjs', 'companion/patches/dsh-self/lib/index.js',
  'scripts/test-all.mjs', 'scripts/capture-companion-status.mjs', 'tests/companion/task-recovery.test.mjs',
  'tests/companion/voice-mode.test.mjs', 'tests/companion/peer-isolation.test.mjs', 'companion/app/work/qq-input-history.test.mjs'];
const sourceSha256 = Object.fromEntries(sources.map(file => [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
const nextTask = 'I-01: image requests, existing-image questions and natural follow-up without duplicate generation or delivery';
write(dir + '/completion-summary.json', {
  task: 'P1-04', completedAt: new Date().toISOString(), version: validation.version,
  status: 'Necessary persisted task state and conservative restart recovery implemented, regression passed, DSH/image runtime loaded; real platform crash acceptance pending',
  changes: ['Existing main history remains the single task source; normalized task view, runtime IDs, ownership refs, stages, deadlines and proof',
    'Image submission, voice sending and text delivery wait for required durable state; failure blocks side effects',
    'Terminal results resist stale progress; successful proof survives cancellation and partial text remains distinguishable',
    'Restart interprets old unstarted work as interrupted and uncertain work as unconfirmed, with no automatic replay',
    'Explicit image status questions reconcile original bot/peer/job only; running-worker proof updates current view',
    'Image progress can recover persisted original-job receipts after service restart without resubmission',
    'Read-only aggregate recovery status and image active-job/version health; no task content exposure'],
  validation: { newTaskTests: 16, newActualIngressReconciliationTests: 3, specialtyTests: 235,
    chatTests: 220, chatRegressionScripts: 5, imageTests: 127, imageIntegrationChecks: 9, finalRelatedTests: 75,
    fullSuitePassed: true, finalCurrentSourceRelatedChecksPassed: true, countsMayOverlap: true,
    realQQSends: 0, realMediaGenerated: 0, liveModelCalls: 0 },
  runtime: validation, sourceSha256,
  evidence: ['offline-checks.log', 'final-recovery-tests.log', 'runtime-before-load.json', 'runtime-before-final-load.json',
    'runtime-after-load.json', 'image-before-load.json', 'image-after-load.json', 'runtime-process-check.json', 'runtime-validation.json'],
  planAdjustment: 'Queued work is not automatically resumed after restart; restore truthful state and wait for a fresh user request. No second task ledger or permanent idempotency database.',
  limits: ['No real QQ power-loss/crash delivery experiment or exactly-once cross-system guarantee',
    'Deduplication and task history remain bounded by retained chat history',
    'Voice/text without persisted receipt stay unknown; platform success before failed write cannot be invented',
    'Read-only image observation may change after query; missing progress is not cancellation proof',
    'No automatic background task replay, cross-service GPU lease or new public posting work'],
  rollback: 'Restore source backup companion/app/backup/p1-04-task-recovery-20261130, synchronize maintained patch and reload idle DSH/images; preserve new task fields, confirmed receipts, real histories and user settings.',
  nextTask, manualChecksDeferredUntilUserAwake: true,
});
const planFile = 'docs/项目完善方案-20261129.md';
const docs = [planFile, 'README.md', dir + '/任务状态与重启恢复实施说明.md'];
const plan = fs.readFileSync(planFile, 'utf8');
const tasks = [...plan.matchAll(/^### (?:16\.\d+ )?((?:P[01]|U|V|I|E)-\d{2})：.*$/gmu)];
const ids = tasks.map(m => m[1]), indexIds = [...plan.matchAll(/^\| ((?:P[01]|U|V|I|E)-\d{2}) \|/gmu)].map(m => m[1]);
assert.equal(ids.length, 37); assert.equal(new Set(ids).size, 37); assert.deepEqual([...ids].sort(), [...indexIds].sort());
for (const task of tasks) {
  const start = task.index + task[0].length, end = plan.indexOf('\n### ', start), body = plan.slice(start, end < 0 ? undefined : end);
  for (const field of ['目标', '相关位置', '实施步骤', '验收', '回滚与产物']) assert.ok(body.includes('**' + field), task[1] + ': ' + field);
}
let links = 0;
for (const file of [...docs, ...sources]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file)); assert.ok(!text.includes('\uFFFD'), file);
  if (!docs.includes(file)) continue;
  assert.equal((text.match(/^```/gmu) ?? []).length % 2, 0, file);
  for (const m of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = m[1].replace(/^<|>$/gu, '').split('#')[0];
    if (!link || /^(?:https?:|mailto:|app:|plugin:|\/)/iu.test(link)) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), decodeURIComponent(link))), file + ': missing ' + link); links++;
  }
}
const previous = read('docs/review-20261129/plan-v4-validation.json');
write('docs/review-20261129/plan-v4-validation.json', { ...previous, checkedAt: new Date().toISOString(),
  tasks: 37, uniqueTasks: 37, taskIndexMatches: true, requiredFieldsPresent: true, localLinksChecked: links,
  markdownFencesBalanced: true, encodingChecked: true, nextTask,
  scope: 'Plan, README and P1-04 references validated. Full offline regression and final related recovery checks passed; DSH/image policy loaded. Actual QQ crash delivery and subjective interaction acceptance remain pending.',
  latestImplementationEvidence: 'p1-04/completion-summary.json', runtimeReloaded: true,
});
console.log(JSON.stringify({ task: 'P1-04', runtimeValidated: true, newTests: 19, specialtyTests: 235,
  finalRelatedTests: 75, tasks: 37, localLinksChecked: links, nextTask: 'I-01' }));
