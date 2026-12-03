import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const dir = 'docs/review-20261129/v-05';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const before = read(dir + '/runtime-before-final-load.json');
const after = read(dir + '/runtime-after-load.json');
const processCheck = read(dir + '/runtime-process-check.json');
const d = after.details;
const validation = {
  checkedAt: new Date().toISOString(), version: d.mode?.version,
  modeReady: d.mode?.ready === true && d.continuous?.ready === true,
  defaultMode: d.mode?.defaultMode, scope: d.mode?.scope,
  configuredScopes: d.mode?.configuredScopes, replyMode: d.replyMode,
  typedDurableControlsOnly: d.mode?.typedControlsOnly === true,
  realInteractionVerified: d.mode?.realInteractionVerified,
  textPolicyVersion: d.speech.textPolicyVersion, voiceIdentityVerified: d.speech.identityVerified === true,
  contextVersion: d.context.version, inputVersion: d.recognition.version, planVersion: d.turnPlan.version,
  transportReady: after.components.transport.state === 'ready',
  storageReady: after.components.storage.state === 'ready' && after.components.storage.canReload === true,
  schedulerIdle: d.scheduler.active === 0 && d.scheduler.pending === 0 && d.scheduler.busyAgents === 0,
  speechIdle: !d.voiceQueue.active && d.voiceQueue.waiting === 0,
  inputIdle: d.recognition.active === 0 && !d.recognition.asr.active && d.recognition.asr.waiting === 0,
  beforeReloadIdle: before.components.storage.canReload === true && before.details.scheduler.active === 0
    && before.details.scheduler.pending === 0 && !before.details.voiceQueue.active && before.details.recognition.active === 0,
  maintainedPluginCurrent: after.patch.current === true,
  runtimeExitCode: after.exitCode,
  ...processCheck,
  onlyDshReloaded: true, messagesSentByValidation: 0, realMediaGeneratedByValidation: 0,
  realVoiceDeliveryVerified: false, listeningAcceptancePending: true,
};
assert.equal(validation.version, 'continuous-voice-20261130a');
assert.equal(validation.defaultMode, 'text');
assert.equal(validation.scope, 'bot-account-and-private-peer');
assert.equal(validation.replyMode, 'explicit-or-personal-continuous');
assert.equal(validation.realInteractionVerified, false);
assert.equal(validation.configuredScopes, 0);
assert.equal(validation.textPolicyVersion, 'voice-text-20261130a');
assert.equal(validation.contextVersion, 'context-sources-20261130a');
assert.equal(validation.inputVersion, 'qq-audio-input-20261130a');
assert.equal(validation.planVersion, 'turn-plan-20261130a');
assert.equal(validation.runtimeExitCode, 0);
for (const key of ['modeReady', 'typedDurableControlsOnly', 'voiceIdentityVerified', 'transportReady', 'storageReady',
  'schedulerIdle', 'speechIdle', 'inputIdle', 'beforeReloadIdle', 'maintainedPluginCurrent',
  'listenerUnique', 'executableVerified', 'commandVerified', 'startedAfterLatestSources']) assert.equal(validation[key], true, key);
write(dir + '/runtime-validation.json', validation);

const log = fs.readFileSync(dir + '/offline-checks.log', 'utf8');
assert.deepEqual([...log.matchAll(/^ℹ tests (\d+)/gmu)].map(m => +m[1]), [172, 4, 28, 185, 127]);
assert.ok(!/^ℹ fail [1-9]/mu.test(log));
assert.match(log, /PASS: all offline tests and 5 regression scripts/u);
assert.match(log, /Offline image check passed: 9 checks/u);
const finalLog = fs.readFileSync(dir + '/final-mode-tests.log', 'utf8');
assert.match(finalLog, /ℹ tests 58/u); assert.match(finalLog, /ℹ pass 58/u); assert.match(finalLog, /ℹ fail 0/u);

const sourceFiles = ['companion/app/voice-reply-mode.mjs', 'companion/app/reply-voice.mjs', 'companion/app/turn-plan.mjs',
  'companion/app/voice-chat-settings.mjs', 'companion/app/preference-scope.mjs', 'companion/patches/dsh-self/lib/index.js',
  'companion/patches/dsh-self/lib/client.js', 'scripts/capture-companion-status.mjs', 'tests/companion/voice-mode.test.mjs',
  'scripts/test-all.mjs', 'companion/app/work/qq-input-history.test.mjs'];
const hashes = Object.fromEntries(sourceFiles.map(file => [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
const nextTask = 'P1-05: natural conversation scenarios and targeted fixes; U-04 isolation as needed';
write(dir + '/completion-summary.json', {
  task: 'V-05', completedAt: new Date().toISOString(), version: validation.version,
  status: 'Implemented, offline regression passed, DSH runtime loaded; real continuous playback and listening acceptance pending',
  changes: [
    'Account-and-peer voice/text mode with typed durable controls, one-shot and temporary overrides',
    'Immediate mode control before ASR/vision and input collection; latest typed input supersedes old voice',
    'Versioned settings with atomic replacement, readback, corrupt-file preservation and no raw IDs',
    'Original pending control input filtered by bot account; ASR controls affect this turn only',
    'Voice mode controls excluded from duplicate generic preference storage while adjacent style scope survives',
    'Mode, global output, turn, authorization and reviewed identity rechecked around queue/generation/send',
    'Complete text fallback after unsuitable content or explicit failure; uncertain delivery never duplicated',
    'Read-only policy status and updated settings-page copy; A voice and synthesis parameters preserved',
  ],
  validation: { newModeTests: 23, specialtyTests: 172, chatTests: 217, chatRegressionScripts: 5,
    imageTests: 127, imageIntegrationChecks: 9, finalRelatedTests: 58,
    fullSuitePassed: true, finalCurrentSourceRelatedChecksPassed: true, countsMayOverlap: true,
    qqMessagesSent: 0, realMediaGenerated: 0, realUserModeChanged: false },
  runtime: validation,
  evidence: ['offline-checks.log', 'final-mode-tests.log', 'runtime-before-load.json', 'runtime-before-final-load.json',
    'runtime-after-load.json', 'runtime-process-check.json', 'runtime-validation.json'],
  sourceSha256: hashes,
  limits: ['Real QQ continuous delivery, playback, ASR accuracy, listening, naturalness and latency remain pending',
    'Existing queue is process-local; cross-service GPU lease remains V-04',
    'No restart replay or general task-store recovery; P1-04 remains pending',
    'Direct control grammar is conservative; prompts do not guarantee model compliance',
    'An already started platform send cannot be recalled; unknown delivery is not retried',
    'Singing remains separately unapproved'],
  rollback: 'Restore source backup companion/app/backup/v-05-continuous-voice-20261130, synchronize maintained patch and reload while idle; preserve per-user modes, real histories and voice receipts',
  nextTask, manualChecksDeferredUntilUserAwake: true,
});

const planFile = 'docs/项目完善方案-20261129.md';
const files = [planFile, 'README.md', 'companion/app/voice-api.md', dir + '/连续语音实施说明.md'];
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
for (const file of [...files, ...sourceFiles]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  assert.ok(!text.includes('\uFFFD'), file);
  if (!files.includes(file)) continue;
  assert.equal((text.match(/^```/gmu) ?? []).length % 2, 0, 'fences: ' + file);
  for (const m of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = m[1].replace(/^<|>$/gu, '').split('#')[0];
    if (!link || /^(?:https?:|mailto:|app:|plugin:|\/)/iu.test(link)) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), decodeURIComponent(link))), file + ': missing ' + link); links++;
  }
}
const previous = read('docs/review-20261129/plan-v4-validation.json');
write('docs/review-20261129/plan-v4-validation.json', { ...previous, checkedAt: new Date().toISOString(),
  tasks: 37, uniqueTasks: 37, taskIndexMatches: true, requiredFieldsPresent: true,
  localLinksChecked: links, markdownFencesBalanced: true, encodingChecked: true, nextTask,
  scope: 'Plan, README, voice API and V-05 implementation references validated; full offline suite and final current-source related tests passed, DSH runtime loaded. Real continuous playback and interaction acceptance remain pending.',
  latestImplementationEvidence: 'v-05/completion-summary.json', runtimeReloaded: true,
});
console.log(JSON.stringify({ completed: 'V-05', runtimeValidated: true, newModeTests: 23, finalRelatedTests: 58,
  tasks: 37, localLinksChecked: links, nextTask: 'P1-05' }));
