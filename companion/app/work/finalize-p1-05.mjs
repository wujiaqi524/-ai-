import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const dir = 'docs/review-20261129/p1-05';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const before = read(dir + '/runtime-before-load.json'), after = read(dir + '/runtime-after-load.json');
const d = after.details, processCheck = read(dir + '/runtime-process-check.json');
const validation = {
  checkedAt: new Date().toISOString(), version: d.dialogue?.version,
  sourceAwareWorkingInput: d.dialogue?.sourceAwareWorkingInput === true,
  quotedClosingIsNotFarewell: d.dialogue?.quotedClosingIsNotFarewell === true,
  respectsNoComfort: d.dialogue?.respectsNoComfort === true,
  maxRepairAttempts: d.dialogue?.maxRepairAttempts,
  subjectiveNaturalnessVerified: d.dialogue?.subjectiveNaturalnessVerified,
  contextVersion: d.context.version, continuousVersion: d.mode.version,
  inputVersion: d.recognition.version, textPolicyVersion: d.speech.textPolicyVersion,
  planVersion: d.turnPlan.version, voiceIdentityVerified: d.speech.identityVerified === true,
  transportReady: after.components.transport.state === 'ready',
  storageReady: after.components.storage.state === 'ready' && after.components.storage.canReload === true,
  schedulerIdle: d.scheduler.active === 0 && d.scheduler.pending === 0 && d.scheduler.busyAgents === 0,
  speechIdle: !d.voiceQueue.active && d.voiceQueue.waiting === 0,
  inputIdle: d.recognition.active === 0 && !d.recognition.asr.active && d.recognition.asr.waiting === 0,
  beforeReloadIdle: before.components.storage.canReload === true && before.details.scheduler.active === 0
    && before.details.scheduler.pending === 0 && !before.details.voiceQueue.active && before.details.recognition.active === 0,
  maintainedPluginCurrent: after.patch.current === true, runtimeExitCode: after.exitCode, ...processCheck,
  onlyDshReloaded: true, messagesSentByValidation: 0, realMediaGeneratedByValidation: 0,
  liveModelCallsByValidation: 0, realInteractionVerified: false,
};
assert.equal(validation.version, 'natural-dialogue-20261130a');
assert.equal(validation.maxRepairAttempts, 1); assert.equal(validation.subjectiveNaturalnessVerified, false);
assert.equal(validation.contextVersion, 'context-sources-20261130a');
assert.equal(validation.continuousVersion, 'continuous-voice-20261130a');
assert.equal(validation.inputVersion, 'qq-audio-input-20261130a');
assert.equal(validation.textPolicyVersion, 'voice-text-20261130a');
assert.equal(validation.planVersion, 'turn-plan-20261130a'); assert.equal(validation.runtimeExitCode, 0);
for (const key of ['sourceAwareWorkingInput', 'quotedClosingIsNotFarewell', 'respectsNoComfort', 'voiceIdentityVerified',
  'transportReady', 'storageReady', 'schedulerIdle', 'speechIdle', 'inputIdle', 'beforeReloadIdle',
  'maintainedPluginCurrent', 'listenerUnique', 'executableVerified', 'commandVerified', 'startedAfterLatestSources']) assert.equal(validation[key], true, key);
write(dir + '/runtime-validation.json', validation);
const log = fs.readFileSync(dir + '/offline-checks.log', 'utf8');
assert.deepEqual([...log.matchAll(/^ℹ tests (\d+)/gmu)].map(m => +m[1]), [202, 4, 28, 185, 127]);
assert.ok(!/^ℹ fail [1-9]/mu.test(log));
assert.match(log, /PASS: all offline tests and 5 regression scripts/u);
assert.match(log, /Offline image check passed: 9 checks/u);
const baseline = read(dir + '/scenarios-before.json'), current = read(dir + '/scenarios-after.json');
assert.equal(baseline.total, 20); assert.equal(baseline.passed, 12);
assert.equal(current.total, 20); assert.equal(current.passed, 20);
assert.equal(current.naturalnessAccepted, false); assert.equal(current.modelCalls, 0);
const sources = ['companion/app/conversation-input.mjs', 'companion/app/conversation-flow.mjs', 'companion/app/reply-review.mjs',
  'companion/patches/dsh-self/lib/index.js', 'scripts/test-all.mjs', 'scripts/check-natural-dialogue.mjs',
  'scripts/capture-companion-status.mjs', 'tests/fixtures/natural-dialogue.mjs', 'tests/companion/natural-dialogue.test.mjs',
  'tests/companion/turn-budget.test.mjs', 'companion/app/work/gallery-context.test.mjs', 'companion/app/work/image-reply-state.test.mjs'];
const sourceSha256 = Object.fromEntries(sources.map(file => [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
const nextTask = 'U-04: necessary owner/friend isolation across interleaved dialogue, voice mode, cancellation, preferences and facts';
write(dir + '/completion-summary.json', {
  task: 'P1-05', completedAt: new Date().toISOString(), version: validation.version,
  status: 'Deterministic dialogue fixes implemented and loaded; synthetic boundary checks passed, live model scenarios and subjective naturalness acceptance remain pending',
  changes: ['Twenty synthetic scenarios with multiple accepted examples and explicit forbidden behavior',
    'Reply flow and review share pending transcript plus typed corrections; raw attachment source preserved',
    'Quoted farewells do not close the conversation; an explicit new question survives a closing clause',
    'No-comfort and no-advice controls respected with latest explicit reversal winning',
    'Continuation, accepted offers, lists and code retain necessary detail',
    'Empty-output fallback respects closing, correction and unheard audio without another model call',
    'Specified-topic repair failure does not substitute an old persona topic',
    'Working input bounded at 24000 characters while original histories remain unchanged',
    'At most one necessary repair; read-only policy status, compatible reply policy history tag'],
  validation: { scenarios: 20, baselineBoundaryPasses: 12, currentBoundaryPasses: 20,
    newNaturalDialogueTests: 29, newActualMainReplyTests: 1, specialtyTests: 202,
    chatTests: 217, chatRegressionScripts: 5, imageTests: 127, imageIntegrationChecks: 9,
    countsMayOverlap: true, fullSuitePassed: true, liveModelCalls: 0, realMediaGenerated: 0, qqMessagesSent: 0 },
  runtime: validation, sourceSha256,
  evidence: ['scenarios-before.json', 'scenarios-after.json', 'offline-checks.log', 'runtime-before-load.json',
    'runtime-after-load.json', 'runtime-process-check.json', 'runtime-validation.json'],
  limits: ['Handwritten accepted variants are not generated model outputs or a subjective naturalness score',
    'Conservative Chinese rules do not cover every ellipsis, irony, dialect or nested quotation',
    'Real QQ dialogue, ASR, continuous playback, listening and latency acceptance remain pending',
    'Fallback admits missing output; it does not pretend to complete a substantive answer',
    'No permission changes, cross-service GPU lease or general task recovery in this batch'],
  rollback: 'Restore source backup companion/app/backup/p1-05-natural-dialogue-20261130; synchronize maintained patch and reload while idle. Preserve all real histories, personal voice settings and media receipts.',
  nextTask, manualChecksDeferredUntilUserAwake: true,
});
const planFile = 'docs/项目完善方案-20261129.md';
const docs = [planFile, 'README.md', dir + '/自然接话实施说明.md'];
const plan = fs.readFileSync(planFile, 'utf8');
const tasks = [...plan.matchAll(/^### (?:16\.\d+ )?((?:P[01]|U|V|I|E)-\d{2})：.*$/gmu)];
const ids = tasks.map(m => m[1]);
const indexIds = [...plan.matchAll(/^\| ((?:P[01]|U|V|I|E)-\d{2}) \|/gmu)].map(m => m[1]);
assert.equal(ids.length, 37); assert.equal(new Set(ids).size, 37);
assert.deepEqual([...ids].sort(), [...indexIds].sort());
for (const task of tasks) {
  const start = task.index + task[0].length, end = plan.indexOf('\n### ', start);
  const body = plan.slice(start, end < 0 ? undefined : end);
  for (const field of ['目标', '相关位置', '实施步骤', '验收', '回滚与产物']) assert.ok(body.includes('**' + field), task[1] + ': ' + field);
}
let links = 0;
for (const file of [...docs, ...sources]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  assert.ok(!text.includes('\uFFFD'), file);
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
  scope: 'Plan, README and P1-05 references validated. Twenty synthetic boundary scenarios and full offline regression passed; DSH policy loaded. Actual model scenario outputs and subjective naturalness acceptance remain pending.',
  latestImplementationEvidence: 'p1-05/completion-summary.json', runtimeReloaded: true,
});
console.log(JSON.stringify({ task: 'P1-05', runtimeValidated: true, syntheticScenarios: 20, boundaryPasses: 20,
  newTests: 30, specialtyTests: 202, tasks: 37, localLinksChecked: links, nextTask: 'U-04' }));
