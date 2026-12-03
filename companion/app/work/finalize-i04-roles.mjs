// Sanitize runtime evidence and record a narrowly scoped human visual pass; no QQ writes.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { REFERENCE_PLAN_VERSION } from '../image-reference-plan.mjs';
const dir = 'docs/review-20261129/i-04';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const preview = read(`${dir}/controlled-preview.json`), actual = read(preview.renderRecordFile);
const baseline = read(preview.baselineRenderRecordFile), checkedAt = new Date().toISOString();
assert.equal(preview.modelVerification.passed, true); assert.deepEqual(preview.modelVerification.failedChecks, []);
assert.equal(actual.referenceAudit.version, REFERENCE_PLAN_VERSION);
assert.deepEqual(actual.references.map(item => item.facet), ['identity', 'pose', 'expression', 'scene']);
assert.equal(actual.referenceAudit.resolvedScene, preview.resolvedScene);
for (const key of ['seed', 'width', 'height', 'steps', 'cfgScale', 'sampler', 'backend']) assert.equal(actual[key], baseline[key]);
assert.equal(actual.outputSha256, hashFile(preview.file));
assert.notEqual(hashFile(preview.file), hashFile(preview.baselineFile));
for (const reference of actual.references) {
  assert.equal(reference.sha256, hashFile(reference.file));
  assert.equal(reference.sourceSha256, hashFile(reference.sourceFile));
}
const visual = { reviewedAt: checkedAt, file: preview.file, sha256: hashFile(preview.file), seed: preview.seed,
  baselineFile: preview.baselineFile, baselineSha256: hashFile(preview.baselineFile), passed: true,
  scope: 'This exact local request, resolved scene, seed and rendering policy only; not a blanket image capability approval',
  observations: ['双上臂向下，双手低于腰部，没有旧图明显的双前臂托掌外展；右手仍略向外张。',
    '深靛蓝发顶及主体蓝色占比更合理，浅色主要在卷发末端；不把整体输入策略的效果归因于单一因素。',
    '双腿和鞋分别可见，单条鲸尾位于腿后侧且分开；闭嘴微笑，海滩环境可见。'],
  modelAndVisualAgree: true, formalPresetApprovalAdded: false, productionGalleryWrites: 0, qqSends: 0 };
write(`${dir}/controlled-visual-review.json`, visual);
preview.visualReview = 'passed-for-fixed-local-scene'; preview.sampleApproved = true;
preview.sampleApprovalScope = visual.scope; preview.visualEvidence = `${dir}/controlled-visual-review.json`;
write(`${dir}/controlled-preview.json`, preview);
const label = text => Buffer.from(`<svg width="512" height="40"><rect width="512" height="40" fill="#f0f4f9"/><text x="16" y="26" font-family="Arial" font-size="18">${text}</text></svg>`);
await sharp({ create: { width: 1024, height: 552, channels: 4, background: '#f0f4f9' } }).composite([
  { input: label('Before: rejected'), left: 0, top: 0 }, { input: label('After: fixed-scene pass'), left: 512, top: 0 },
  { input: await sharp(preview.baselineFile).resize(512, 512).png().toBuffer(), left: 0, top: 40 },
  { input: await sharp(preview.file).resize(512, 512).png().toBuffer(), left: 512, top: 40 },
]).png().toFile(`${dir}/before-after.png`);
const healthResponse = await fetch('http://127.0.0.1:9528/health', { signal: AbortSignal.timeout(10000), redirect: 'error' });
assert.ok(healthResponse.ok); const health = await healthResponse.json();
assert.equal(health.ok, true); assert.equal(health.imageGeneration.referencePolicyVersion, REFERENCE_PLAN_VERSION);
assert.equal(health.taskRecovery.activeJobs, 0);
const runtime = read(`${dir}/runtime-after.json`), reload = read(`${dir}/reload-process.json`), guard = read(`${dir}/reload-guard.json`);
assert.equal(runtime.exitCode, 0); assert.equal(runtime.components.transport.state, 'ready');
assert.ok(reload.OnlyImagesReloaded && !reload.DshRestarted && !reload.QqRestarted && !reload.NewBackgroundServices && reload.ImageJobsIdle);
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.equal(hashFile('companion/app/voice-profile.json'), hashFile('companion/app/backup/i04-reference-roles-20261130/companion/app/voice-profile.json'));
const bytes = fs.readFileSync(`${dir}/full-checks.log`), log = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
assert.doesNotMatch(log, /ℹ fail [1-9]|✖/u); assert.match(log, /all offline tests and 5 regression scripts/u);
assert.match(log, /Offline image check passed: 9 checks/u);
const counts = [...log.matchAll(/ℹ tests (\d+)/gu)].map(item => Number(item[1]));
const crops = read('companion/app/image-engine/reference-crops.json'); assert.equal(crops.crops.length, 12);
assert.equal(read('companion/app/image-engine/reference-reviews.json').samples.length, 0);
const summary = { checkedAt, task: 'I-04 first batch: reference responsibilities and fixed local comparison',
  policyVersion: REFERENCE_PLAN_VERSION, actualWorkerVersion: health.imageGeneration.referencePolicyVersion,
  faceCropsReviewed: 12, overlappingHandFaceCropExcluded: true, referenceMaximum: 5, controlledBeforeReferences: baseline.references.length,
  controlledAfterReferences: actual.references.length, realImagesGenerated: 1, controlledLocalSamplePassed: true,
  fixedRequestSceneSeedModelsAndRendererSettings: true, formalPresetApprovalsAdded: 0, formalSampleLedgerUnchanged: true,
  allFacetPixelIsolationComplete: false, runtimeExitCode: 0, qqOnline: true, onlyImageWorkerReloaded: true,
  fiveVoicesByteIdentical: true, qqSends: 0, productionGalleryWrites: 0,
  tests: { newPlanUnitChecks: 7, newGeneratorChecks: 2, newServiceFailureChecks: 2, fullGroups: counts,
    chatRegressionScripts: 5, imageIntegrationChecks: 9, countsMayOverlap: true },
  sourceHashes: Object.fromEntries(['companion/app/image-reference-plan.mjs', 'companion/app/image-engine.mjs', 'companion/app/selfie.mjs',
    'companion/app/image-engine/reference-crops.json'].map(file => [file, hashFile(file)])),
  next: 'Validate wave and outfit combinations with controlled local previews, then continue qualified reading-gaze materials; I-03 and I-04 remain in progress.' };
write(`${dir}/completion-summary.json`, summary);
let linksChecked = 0;
for (const match of fs.readFileSync(`${dir}/参考职责与受控对照.md`, 'utf8').matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/gu)) {
  assert.ok(fs.existsSync(path.resolve(dir, match[1])), match[1]); linksChecked++;
}
console.log(JSON.stringify({ ...summary, localLinksChecked: linksChecked }, null, 2));
