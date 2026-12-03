import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectChatPatch } from '../maintain-chat-patch.mjs';
import { TURN_PLAN_VERSION } from '../turn-plan.mjs';
import { IMAGE_ADJUSTMENT_VERSION } from '../image-adjustment.mjs';

const dir = 'docs/review-20261129/i-01-adjustment';
const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const hash = value => createHash('sha256').update(value).digest('hex');
const log = async name => {
  const bytes = await fs.readFile(`${dir}/${name}`);
  const content = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
  assert.doesNotMatch(content, /ℹ fail [1-9]|✖/u, name); return content;
};
const [runtime, guard, reload, profile, before, specialized, full] = await Promise.all([
  read(`${dir}/runtime-after.json`), read(`${dir}/reload-guard.json`), read(`${dir}/reload-process.json`),
  fs.readFile('companion/app/voice-profile.json'),
  fs.readFile('companion/app/backup/i01-adjustment-20261130/companion/app/voice-profile.json'),
  log('adjustment-checks.log'), log('full-checks.log'),
]);
assert.equal(runtime.exitCode, 0); assert.equal(runtime.components.transport.state, 'ready');
assert.equal(runtime.details.turnPlan.version, TURN_PLAN_VERSION); assert.equal(TURN_PLAN_VERSION, 'turn-plan-20261130c');
assert.ok(inspectChatPatch().current); assert.equal(hash(profile), hash(before));
const voice = JSON.parse(profile.toString('utf8'));
assert.equal(voice.voice.id, 'library-shaonv-20261130'); assert.equal(voice.voices.length, 5);
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.ok(reload.StoppedOnlyDsh && reload.ImageIdle && !reload.OtherServicesRestarted && reload.QqTestSends === 0);
assert.match(specialized, /ℹ tests 86/u);
const groups = [...full.matchAll(/ℹ tests (\d+)/gu)].map(match => +match[1]);
assert.deepEqual(groups, [259, 4, 37, 207, 132]);
assert.match(full, /all offline tests and 5 regression scripts/u);
assert.match(full, /Offline image check passed: 9 checks/u);
let links = 0;
for (const file of ['README.md', '用户使用说明.md', 'docs/项目完善方案-20261129.md',
  'docs/review-20261129/i-01/图片闭环实施计划.md', `${dir}/图片调整与替代实施说明.md`]) {
  const content = await fs.readFile(file, 'utf8'); assert.ok(!content.includes('\uFFFD'), file);
  for (const match of content.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0]; if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    const target = path.resolve(path.dirname(file), link);
    if (target !== path.resolve(`${dir}/completion-summary.json`)) await fs.access(target);
    links++;
  }
}
const sources = ['companion/app/turn-plan.mjs', 'companion/app/image-adjustment.mjs', 'companion/app/image-intent.mjs',
  'companion/app/conversation-actions.mjs', 'companion/app/media-intent.mjs', 'companion/app/qq-message-history.mjs',
  'companion/app/task-store.mjs', 'companion/app/reply-review.mjs', 'companion/patches/dsh-self/lib/index.js'];
const sourceHashes = Object.fromEntries(await Promise.all(sources.map(async file => [file, hash(await fs.readFile(file))])));
const summary = { checkedAt: new Date().toISOString(), task: 'I-01 batch 3: image adjustments and replacement lifecycle',
  planVersion: TURN_PLAN_VERSION, adjustmentVersion: IMAGE_ADJUSTMENT_VERSION, runtimeExitCode: 0, qqOnline: true,
  keepsOriginalRequestAndRoute: true, savesRelationsBeforeCancellation: true, waitsForKnownOriginalOutcome: true,
  deliveryOrUnknownDoesNotRecreate: true, missingOrOverLimitRequestRequiresFinalSpecification: true,
  acknowledgementCarriesWaitingAdjustmentInSameRuntime: true, oldJobsNeverReplayed: true,
  cancellationAndAdjustmentRepliesChecked: true, defaultVoiceAndFiveProfilesUnchanged: true,
  onlyDshReloaded: true, qqTestMessagesSent: 0, realMediaGenerated: false, realHistoriesRewritten: false,
  i01RulesImplemented: true, i01EntireTaskComplete: false, realMobileDeliveryAndNaturalnessVerified: false,
  tests: { newUnitChecks: 10, newActualHandlerChecks: 10, specialty: 86, fullGroups: groups,
    imageIntegration: 9, chatRegressionScripts: 5, countsMayOverlap: true }, localLinksChecked: links, sourceHashes,
  next: 'I-02: read-only material coverage and supported image capabilities; preserve pending real-world I-01 acceptance',
  evidence: ['adjustment-checks.log', 'full-checks.log', 'runtime-before.json', 'runtime-after.json',
    'reload-guard.json', 'reload-process.json', '图片调整与替代实施说明.md'] };
await fs.writeFile(`${dir}/completion-summary.json`, JSON.stringify(summary, null, 2) + '\n');
await fs.access(`${dir}/completion-summary.json`);
const file = 'docs/review-20261129/plan-v4-validation.json', previous = await read(file);
await fs.writeFile(file, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'i-01-adjustment/completion-summary.json', nextTask: summary.next,
  scope: 'All three I-01 rule batches implemented and loaded. Original request and route retained on adjustment; relation saved before cancellation, replacement gated by known original outcome. Delivery/unknown states do not silently recreate. Only DSH reloaded, QQ and accepted five voices retained. Offline validation passed; mobile delivery and naturalness remain pending.',
  runtimeReloaded: true }, null, 2) + '\n');
console.log(JSON.stringify({ completedBatch: 3, runtimeExitCode: 0, qqOnline: true,
  defaultVoiceUnchanged: true, tests: summary.tests, localLinksChecked: links, next: summary.next }, null, 2));
