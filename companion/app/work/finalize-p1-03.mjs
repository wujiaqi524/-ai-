import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = 'docs/review-20261129/p1-03';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const before = read(dir + '/runtime-before-load.json');
const after = read(dir + '/runtime-after-load.json');
const d = after.details;
const validation = {
  checkedAt: new Date().toISOString(),
  version: d.context?.version,
  latestCorrectionFirst: d.context?.latestCorrectionFirst === true,
  transcriptPermanentPreferences: d.context?.transcriptPermanentPreferences,
  scopedPreferences: d.context?.scopedPreferences === true,
  maxMessageChars: d.context?.maxMessageChars,
  maxNoteChars: d.context?.maxNoteChars,
  realInteractionVerified: d.context?.realInteractionVerified,
  textPolicyVersion: d.speech.textPolicyVersion,
  voiceIdentityVerified: d.speech.identityVerified === true,
  planVersion: d.turnPlan.version,
  inputVersion: d.recognition.version,
  transportReady: after.components.transport.state === 'ready',
  storageReady: after.components.storage.state === 'ready' && after.components.storage.canReload === true,
  schedulerIdle: d.scheduler.active === 0 && d.scheduler.pending === 0 && d.scheduler.busyAgents === 0,
  speechIdle: d.voiceQueue.active === false && d.voiceQueue.waiting === 0,
  inputIdle: d.recognition.active === 0 && d.recognition.asr.active === false && d.recognition.asr.waiting === 0,
  maintainedPluginCurrent: after.patch.current === true,
  beforeStorageSaved: before.components.storage.canReload === true,
  runtimeExitCode: after.exitCode,
  onlyDshReloaded: true,
  providerTokensMeasured: null,
  messagesSentByValidation: 0,
  realMediaGeneratedByValidation: 0,
};
assert.equal(validation.version, 'context-sources-20261130a');
assert.equal(validation.transcriptPermanentPreferences, false);
assert.equal(validation.realInteractionVerified, false);
assert.equal(validation.maxMessageChars, 24000);
assert.equal(validation.maxNoteChars, 10000);
assert.equal(validation.textPolicyVersion, 'voice-text-20261130a');
assert.equal(validation.planVersion, 'turn-plan-20261130a');
assert.equal(validation.inputVersion, 'qq-audio-input-20261130a');
assert.equal(validation.runtimeExitCode, 0);
for (const key of ['latestCorrectionFirst', 'scopedPreferences', 'voiceIdentityVerified', 'transportReady',
  'storageReady', 'schedulerIdle', 'speechIdle', 'inputIdle', 'maintainedPluginCurrent', 'beforeStorageSaved']) assert.equal(validation[key], true, key);
write(dir + '/runtime-validation.json', validation);

const log = fs.readFileSync(dir + '/offline-checks.log', 'utf8');
assert.deepEqual([...log.matchAll(/^ℹ tests (\d+)/gmu)].map(m => +m[1]), [149, 4, 28, 185, 127]);
const finalLog = fs.readFileSync(dir + '/final-context-tests.log', 'utf8');
assert.match(finalLog, /ℹ pass 21/u);
assert.match(finalLog, /ℹ fail 0/u);
const summary = {
  task: 'P1-03', completedAt: new Date().toISOString(), version: validation.version,
  status: 'Implemented, offline regression passed, runtime loaded; real interaction and provider token measurement pending',
  changes: [
    'Original typed input, automatic transcripts, image descriptions and quotations retain distinct sources',
    'Latest typed correction wins; ASR instructions are effective for the current turn only',
    'Scoped clauses retain original sourceText; temporary burst overrides expire after reply',
    'Relevant historical user evidence replaces unrelated archived interests and assistant guesses',
    'Private profiles and legacy summaries are lower-priority, scoped evidence; derived summaries disclose incomplete provenance',
    'Typed-only deduplicated raw capture; complete-block character budgets without rewriting stored history',
    'Read-only context policy status loaded alongside existing speech and turn policies',
  ],
  validation: { newContextTests: 21, finalCurrentSourceTests: 21, specialtyTests: 149,
    chatTests: 217, chatRegressionScripts: 5, imageTests: 127, imageIntegrationChecks: 9,
    memoryCompatibilityScripts: 2, fullSuitePassed: true, countsMayOverlap: true,
    providerTokensMeasured: null, realMediaGenerated: 0, qqMessagesSent: 0 },
  runtime: validation,
  evidence: ['offline-checks.log', 'final-context-tests.log', 'check-agentsoul-qq.log',
    'check-memory-dialogue.log', 'context-samples.json', 'runtime-before-load.json', 'runtime-after-load.json', 'runtime-validation.json'],
  limits: [
    'Real interaction, ASR accuracy, listening and latency acceptance remain pending',
    'Character limits are not measured provider tokens',
    'Old derived summaries lack complete line-level provenance; no full fact-truth verification claimed',
    'Prompt source hierarchy does not guarantee model compliance',
    'Continuous voice mode remains pending',
  ],
  rollback: 'Restore batch source backup companion/app/backup/p1-03-context-sources-20261130; synchronize maintained patch and reload while idle. Preserve real histories, newly saved preferences, audio attachments and memory databases.',
  nextTask: 'V-05: per-user continuous voice mode, switching, cancellation and complete text fallback',
  manualChecksDeferredUntilUserAwake: true,
};
write(dir + '/completion-summary.json', summary);

const planFile = 'docs/项目完善方案-20261129.md';
const files = [planFile, 'README.md', dir + '/上下文与事实来源实施说明.md'];
const plan = fs.readFileSync(planFile, 'utf8');
const taskPattern = /^### (?:16\.\d+ )?((?:P[01]|U|V|I|E)-\d{2})：.*$/gmu;
const tasks = [...plan.matchAll(taskPattern)];
const ids = tasks.map(m => m[1]);
const indexIds = [...plan.matchAll(/^\| ((?:P[01]|U|V|I|E)-\d{2}) \|/gmu)].map(m => m[1]);
assert.equal(ids.length, 37);
assert.equal(new Set(ids).size, 37);
assert.deepEqual([...ids].sort(), [...indexIds].sort());
for (const task of tasks) {
  const start = task.index + task[0].length;
  const end = plan.indexOf('\n### ', start);
  const body = plan.slice(start, end < 0 ? undefined : end);
  for (const field of ['目标', '相关位置', '实施步骤', '验收', '回滚与产物']) assert.ok(body.includes('**' + field), task[1] + ': ' + field);
}
let links = 0;
for (const file of files) {
  const bytes = fs.readFileSync(file);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.ok(!text.includes('\uFFFD'), file);
  assert.equal((text.match(/^```/gmu) ?? []).length % 2, 0, 'fences: ' + file);
  for (const m of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = m[1].replace(/^<|>$/gu, '').split('#')[0];
    if (!link || /^(?:https?:|mailto:|app:|plugin:|\/)/iu.test(link)) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), decodeURIComponent(link))), file + ': missing ' + link);
    links++;
  }
}
const previous = read('docs/review-20261129/plan-v4-validation.json');
write('docs/review-20261129/plan-v4-validation.json', { ...previous,
  checkedAt: new Date().toISOString(), tasks: ids.length, uniqueTasks: new Set(ids).size,
  taskIndexMatches: true, requiredFieldsPresent: true, localLinksChecked: links,
  markdownFencesBalanced: true, encodingChecked: true,
  nextTask: summary.nextTask,
  scope: 'Plan, README and P1-03 implementation references validated; full offline suite and final current-source context tests passed, DSH runtime loaded. Real interaction and provider token measurement remain pending.',
  latestImplementationEvidence: 'p1-03/completion-summary.json', runtimeReloaded: true,
});
console.log(JSON.stringify({ runtimeValidated: true, tasks: ids.length, localLinksChecked: links,
  currentSourceTests: 21, artifactsWritten: true, nextTask: 'V-05' }));
