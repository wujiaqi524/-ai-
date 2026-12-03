import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const dir = 'docs/review-20261129/u-04';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const before = read(dir + '/runtime-before-load.json'), after = read(dir + '/runtime-after-load.json');
const d = after.details, processCheck = read(dir + '/runtime-process-check.json');
const validation = {
  checkedAt: new Date().toISOString(), version: d.isolation?.version,
  exclusivePrivateAgent: d.isolation?.exclusivePrivateAgent === true,
  memoryFailureUsesPublicPersona: d.isolation?.memoryFailureUsesPublicPersona === true,
  nightlyRechecksAuthorization: d.isolation?.nightlyRechecksAuthorization === true,
  nightlySingleFlight: d.isolation?.nightlySingleFlight === true,
  bindingsReady: d.isolation?.bindings?.ready === true,
  bindingConflicts: d.isolation?.bindings?.conflicts,
  boundPeople: d.isolation?.bindings?.boundPeople,
  historyMigration: d.isolation?.historyMigration,
  realMultiUserInteractionVerified: d.isolation?.realMultiUserInteractionVerified,
  contextVersion: d.context.version, continuousVersion: d.mode.version,
  dialogueVersion: d.dialogue.version, inputVersion: d.recognition.version,
  textPolicyVersion: d.speech.textPolicyVersion, planVersion: d.turnPlan.version,
  voiceIdentityVerified: d.speech.identityVerified === true,
  transportReady: after.components.transport.state === 'ready',
  storageReady: after.components.storage.state === 'ready' && after.components.storage.canReload === true,
  schedulerIdle: d.scheduler.active === 0 && d.scheduler.pending === 0 && d.scheduler.busyAgents === 0,
  speechIdle: !d.voiceQueue.active && d.voiceQueue.waiting === 0,
  inputIdle: d.recognition.active === 0 && !d.recognition.asr.active && d.recognition.asr.waiting === 0,
  beforeReloadIdle: before.components.storage.canReload === true && before.details.scheduler.active === 0
    && before.details.scheduler.pending === 0 && !before.details.voiceQueue.active && before.details.recognition.active === 0,
  maintainedPluginCurrent: after.patch.current === true, runtimeExitCode: after.exitCode, ...processCheck,
  onlyDshReloaded: true, messagesSentByValidation: 0, realMediaGeneratedByValidation: 0,
  realUserRegistryChanged: false, liveModelCallsByValidation: 0,
};
assert.equal(validation.version, 'peer-isolation-20261130a');
assert.equal(validation.bindingConflicts, 0); assert.equal(validation.historyMigration, false);
assert.equal(validation.realMultiUserInteractionVerified, false);
assert.equal(validation.contextVersion, 'context-sources-20261130a');
assert.equal(validation.continuousVersion, 'continuous-voice-20261130a');
assert.equal(validation.dialogueVersion, 'natural-dialogue-20261130a');
assert.equal(validation.inputVersion, 'qq-audio-input-20261130a');
assert.equal(validation.textPolicyVersion, 'voice-text-20261130a');
assert.equal(validation.planVersion, 'turn-plan-20261130a'); assert.equal(validation.runtimeExitCode, 0);
for (const key of ['exclusivePrivateAgent', 'memoryFailureUsesPublicPersona', 'nightlyRechecksAuthorization', 'nightlySingleFlight',
  'bindingsReady', 'voiceIdentityVerified', 'transportReady', 'storageReady', 'schedulerIdle', 'speechIdle', 'inputIdle',
  'beforeReloadIdle', 'maintainedPluginCurrent', 'listenerUnique', 'executableVerified', 'commandVerified', 'startedAfterLatestSources']) assert.equal(validation[key], true, key);
write(dir + '/runtime-validation.json', validation);
const log = fs.readFileSync(dir + '/offline-checks.log', 'utf8');
assert.deepEqual([...log.matchAll(/^ℹ tests (\d+)/gmu)].map(m => +m[1]), [219, 4, 28, 185, 127]);
assert.ok(!/^ℹ fail [1-9]/mu.test(log));
assert.match(log, /PASS: all offline tests and 5 regression scripts/u);
assert.match(log, /Offline image check passed: 9 checks/u);
const sources = ['companion/app/peer-isolation.mjs', 'companion/app/agentsoul/qq-bridge.mjs',
  'companion/patches/dsh-self/lib/index.js', 'scripts/test-all.mjs', 'scripts/capture-companion-status.mjs',
  'tests/companion/peer-isolation.test.mjs', 'tests/companion/turn-budget.test.mjs', 'companion/app/work/preference-scope.test.mjs'];
const sourceSha256 = Object.fromEntries(sources.map(file => [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
const nextTask = 'P1-04: necessary restart/task recovery, truthful interrupted/unknown delivery status, no blind replay';
write(dir + '/completion-summary.json', {
  task: 'U-04', completedAt: new Date().toISOString(), version: validation.version,
  status: 'Necessary isolation boundaries implemented, synthetic three-peer checks and full offline suite passed, runtime loaded; real three-person interaction acceptance pending',
  changes: ['Exclusive agent reuse rejects shared or contradictory ownership and duplicate/colliding role identities',
    'Registry confirmed before new in-memory role admission; existing histories preserved on failure or collision',
    'Private prompt verifies whole memory result owner; failures use public shared personality, never legacy private persona',
    'Public QQ prompt excludes private configured default persona',
    'Nightly authorization checked around model and all writes; late revoked results discarded without marking raw input distilled',
    'One nightly run per bridge instance; overlapping calls busy and failures release protection',
    'Owner and two synthetic friends tested across SQLite reopen, preferences/mode reread, interleaved ingress and scoped cancellation',
    'Fixed conflict notice only to the affected peer; policy diagnostics expose aggregate binding counts only'],
  validation: { newPeerIsolationTests: 16, newActualMainReplyTests: 1, specialtyTests: 219,
    chatTests: 217, chatRegressionScripts: 5, imageTests: 127, imageIntegrationChecks: 9,
    countsMayOverlap: true, fullSuitePassed: true, syntheticPeers: 3,
    liveModelCalls: 0, realMediaGenerated: 0, qqMessagesSent: 0, realRegistryMutations: 0 },
  runtime: validation, sourceSha256,
  evidence: ['offline-checks.log', 'runtime-before-load.json', 'runtime-after-load.json', 'runtime-process-check.json', 'runtime-validation.json'],
  limits: ['Real owner and two-friend interleaved interaction remains unverified',
    'No full multi-bot history migration or multi-tenant storage redesign',
    'Ambiguous legacy bindings preserved and refused; no guessed data reassignment',
    'No general crash transaction across registry/host-agent files; P1-04 remains pending',
    'Nightly single-flight guard is process-local; completed writes and started sends cannot be recalled',
    'Four synthetic directories from interrupted tests retained after automatic approval denied recursive cleanup'],
  cleanup: { retainedSyntheticFixtureDirectories: 4, automaticApprovalRejected: true,
    action: 'recursive removal of four explicitly identified test-only work directories', reason: 'blocked by policy', bypassed: false },
  rollback: 'Restore source backup companion/app/backup/u-04-peer-isolation-20261130, synchronize maintained patch and reload while idle. Preserve real names, preferences, modes, histories, databases and media receipts.',
  nextTask, manualChecksDeferredUntilUserAwake: true,
});

const planFile = 'docs/项目完善方案-20261129.md';
const docs = [planFile, 'README.md', dir + '/多人隔离实施说明.md'];
const plan = fs.readFileSync(planFile, 'utf8');
const tasks = [...plan.matchAll(/^### (?:16\.\d+ )?((?:P[01]|U|V|I|E)-\d{2})：.*$/gmu)];
const ids = tasks.map(m => m[1]);
const indexIds = [...plan.matchAll(/^\| ((?:P[01]|U|V|I|E)-\d{2}) \|/gmu)].map(m => m[1]);
assert.equal(ids.length, 37); assert.equal(new Set(ids).size, 37); assert.deepEqual([...ids].sort(), [...indexIds].sort());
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
  tasks: 37, uniqueTasks: 37, taskIndexMatches: true, requiredFieldsPresent: true,
  localLinksChecked: links, markdownFencesBalanced: true, encodingChecked: true, nextTask,
  scope: 'Plan, README and U-04 implementation references validated. Three synthetic peers, real isolated SQLite stores and full offline regression passed; DSH isolation policy loaded. Real three-person use and subjective naturalness acceptance remain pending.',
  latestImplementationEvidence: 'u-04/completion-summary.json', runtimeReloaded: true,
});
console.log(JSON.stringify({ task: 'U-04', runtimeValidated: true, syntheticPeers: 3,
  newTests: 17, specialtyTests: 219, tasks: 37, localLinksChecked: links, nextTask: 'P1-04' }));
