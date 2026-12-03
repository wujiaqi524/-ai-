import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectChatPatch } from '../maintain-chat-patch.mjs';
import { TURN_PLAN_VERSION } from '../turn-plan.mjs';
import { IMAGE_CAPABILITIES_VERSION } from '../image-capabilities.mjs';
const dir = 'docs/review-20261129/i-02';
const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const log = async name => { const bytes = await fs.readFile(`${dir}/${name}`); const text = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
  assert.doesNotMatch(text, /ℹ fail [1-9]|✖/u, name); return text; };
const [runtime, guard, reload, audit, profile, baseline, full, specialty] = await Promise.all([
  read(`${dir}/runtime-after.json`), read(`${dir}/reload-guard.json`), read(`${dir}/reload-process.json`), read(`${dir}/audit-summary.json`),
  fs.readFile('companion/app/voice-profile.json'), fs.readFile('companion/app/backup/i02-capabilities-20261130/companion/app/voice-profile.json'),
  log('full-checks.log'), log('capability-checks.log')]);
assert.equal(runtime.exitCode, 0); assert.equal(runtime.details.turnPlan.version, TURN_PLAN_VERSION);
assert.equal(TURN_PLAN_VERSION, 'turn-plan-20261130d'); assert.equal(runtime.components.transport.state, 'ready');
assert.ok(inspectChatPatch().current); assert.equal(hash(profile), hash(baseline));
const voice = JSON.parse(profile); assert.equal(voice.voice.id, 'library-shaonv-20261130'); assert.equal(voice.voices.length, 5);
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.ok(reload.StoppedOnlyDshAndImage && reload.ImageJobsIdle && !reload.QqRestarted && !reload.NewBackgroundServices);
assert.deepEqual([...full.matchAll(/ℹ tests (\d+)/gu)].map(m => +m[1]), [271, 4, 37, 210, 146]);
assert.match(specialty, /ℹ tests 93/u); assert.match(full, /all offline tests and 5 regression scripts/u);
assert.match(full, /Offline image check passed: 9 checks/u);
assert.equal(audit.activeAssets, 80); assert.equal(audit.missingFiles, 0); assert.equal(audit.candidates, 6);
assert.equal(audit.reviewedPresets, 0); assert.equal(audit.verifiedSamples, 0);
assert.equal(hash(await fs.readFile('companion/app/image-engine/references/90_管理/community/community-assets.json')), audit.referenceCatalogSha256);
assert.equal(hash(await fs.readFile('companion/app/image-engine/reference-reviews.json')), audit.reviewRegistrySha256);
const registry = await read('companion/app/image-engine/reference-reviews.json');
assert.equal(registry.assets.length, 0); assert.equal(registry.samples.length, 0);
async function api(url, post = false) {
  const response = await fetch(url, { ...(post ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
    signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok); const data = await response.json(); assert.equal(data.ok, true); return data;
}
const [application, worker, health] = await Promise.all([
  api('http://127.0.0.1:3081/self/api/image-capabilities', true), api('http://127.0.0.1:9528/capabilities'), api('http://127.0.0.1:9528/health')]);
for (const facts of [application.value, worker.capabilities]) {
  assert.equal(facts.version, IMAGE_CAPABILITIES_VERSION); assert.equal(facts.state, 'available');
  assert.equal(facts.inventory.length, 80); assert.equal(facts.cases.length, 8);
  assert.equal(facts.cases.filter(item => item.canAttempt).length, 6);
  assert.ok(facts.cases.every(item => !item.materialsReviewed && !item.sampleVerified));
}
assert.equal(health.imageCapabilities.version, IMAGE_CAPABILITIES_VERSION); assert.equal(health.taskRecovery.activeJobs, 0);
await fs.writeFile(`${dir}/runtime-capability-verification.json`, JSON.stringify({ checkedAt: new Date().toISOString(),
  appVersion: application.value.version, imageWorkerVersion: worker.capabilities.version, healthVersion: health.imageCapabilities.version,
  activeAssets: 80, presets: 8, candidates: 6, reviewedPresets: 0, verifiedSamples: 0, activeImageJobs: 0, sends: 0 }, null, 2) + '\n');
let links = 0;
for (const file of ['README.md', '用户使用说明.md', 'docs/项目完善方案-20261129.md', `${dir}/素材能力查询实施说明.md`, `${dir}/素材覆盖矩阵.md`]) {
  const content = await fs.readFile(file, 'utf8'); assert.ok(!content.includes('\uFFFD'));
  for (const match of content.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0]; if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    const target = path.resolve(path.dirname(file), link);
    if (target !== path.resolve(`${dir}/completion-summary.json`)) await fs.access(target); links++;
  }
}
const files = ['companion/app/image-capabilities.mjs', 'companion/app/character-art.mjs', 'companion/app/image-engine.mjs',
  'companion/app/selfie.mjs', 'companion/app/turn-plan.mjs', 'companion/app/reply-review.mjs', 'companion/patches/dsh-self/lib/index.js'];
const sourceHashes = Object.fromEntries(await Promise.all(files.map(async file => [file, hash(await fs.readFile(file))])));
const summary = { checkedAt: new Date().toISOString(), task: 'I-02 reference coverage and capability facts',
  version: IMAGE_CAPABILITIES_VERSION, planVersion: TURN_PLAN_VERSION, runtimeExitCode: 0, qqOnline: true,
  inventory: { activeAssets: 80, missingFiles: 0, presets: 8, candidates: 6, reviewedPresets: 0, verifiedSamples: 0 },
  newReviewApprovals: 0, capabilityQuestionsDoNotSendOrCancel: true, preflightAndRenderShareMissingReferenceRules: true,
  changedApprovalsBlockBeforeModelAndAreRecheckedBeforeRender: true, inventoryAndQueriesReadOnly: true,
  appAndImageWorkerCapabilitiesLoaded: true, onlyDshAndImageReloaded: true, acceptedFiveVoicesByteIdentical: true,
  qqTestMessagesSent: 0, realMediaGenerated: false, realHistoriesRewritten: false, realImageQualityVerified: false,
  tests: { newUnitAndServiceChecks: 12, newActualHandlerChecks: 3, newGeneratorChecks: 2, specialty: 93,
    fullGroups: [271, 4, 37, 210, 146], chatRegressionScripts: 5, imageIntegrationChecks: 9, countsMayOverlap: true },
  localLinksChecked: links, sourceHashes,
  next: 'I-03: review existing assets and fill genuine arms-down / page-directed reading-gaze gaps before adding approved references',
  evidence: ['capability-checks.log', 'full-checks.log', 'audit-summary.json', 'reference-inventory.json', 'capability-snapshot.json',
    'runtime-after.json', 'runtime-capability-verification.json', 'reload-guard.json', 'reload-process.json', '素材覆盖矩阵.md', '素材能力查询实施说明.md'] };
await fs.writeFile(`${dir}/completion-summary.json`, JSON.stringify(summary, null, 2) + '\n');
await fs.access(`${dir}/completion-summary.json`);
const validation = 'docs/review-20261129/plan-v4-validation.json', previous = await read(validation);
await fs.writeFile(validation, JSON.stringify({ ...previous, checkedAt: summary.checkedAt,
  latestImplementationEvidence: 'i-02/completion-summary.json', nextTask: summary.next,
  scope: 'I-02 implemented, tested and loaded. Inventory: 80 active assets, 8 presets, 6 candidate combinations, no inferred visual approvals or sample passes. Capability-only questions cannot submit/cancel images. Shared reference checks reject invalidated reviews before prompt and render. Only idle DSH/image services reloaded; QQ and five accepted voices preserved.',
  runtimeReloaded: true }, null, 2) + '\n');
console.log(JSON.stringify({ completed: 'I-02', runtimeExitCode: 0, capabilityVersion: IMAGE_CAPABILITIES_VERSION,
  inventory: summary.inventory, tests: summary.tests, localLinksChecked: links, next: summary.next }, null, 2));
