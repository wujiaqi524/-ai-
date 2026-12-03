// One local controlled comparison; fixed prior request/scene/seed and strict original verification.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { generateLocalImage } from '../image-engine.mjs';
import { requestModel } from '../model-request.mjs';
import { createReferenceInputPlan } from '../image-reference-plan.mjs';
import { selectCommunityReference } from '../character-art.mjs';
if (!process.argv.includes('--run')) throw Error('Explicit --run required');
const dir = 'docs/review-20261129/i-04';
const baseline = JSON.parse(await fs.readFile('docs/review-20261129/i-03/arms-down-preview.json', 'utf8'));
const originalVerification = JSON.parse(await fs.readFile(baseline.file + '.verification.json', 'utf8'));
const originalRender = JSON.parse(await fs.readFile(baseline.renderRecordFile, 'utf8'));
const health = await (await fetch('http://127.0.0.1:9528/health', { signal: AbortSignal.timeout(10000) })).json();
assert.equal(health.ok, true); assert.equal(health.taskRecovery.activeJobs, 0);
const reportFile = `${dir}/controlled-preview.json`;
try { await fs.access(reportFile); throw Error('Comparison already recorded; do not reroll'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const jobId = 'i04-controlled-arms-down-20261130-1';
const report = { startedAt: new Date().toISOString(), jobId, request: baseline.request, seed: baseline.seed,
  baselineFile: baseline.file, baselineRenderRecordFile: baseline.renderRecordFile, resolvedScene: originalVerification.scene,
  changed: ['Reference roles, order and face crops', 'Exclude swatch sheets from rendering; retain them for verification'],
  heldFixed: ['Original request', 'Resolved English scene', 'Seed', 'Models', '512x512', '4 steps', 'Sampler/CFG/backend', 'Strict original verification'],
  referencePlan: createReferenceInputPlan(selectCommunityReference(baseline.request), { outfitRequested: true }),
  previewOnly: true, productionGalleryWrites: 0, qqSends: 0, stages: [], sampleApproved: false, visualReview: 'pending' };
const save = () => fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
await save();
try {
  const result = await generateLocalImage(report.request, { character: true, previewOnly: true, seed: report.seed, requestId: jobId, recipient: 'local-i04-review',
    model: (messages, options) => options.json ? requestModel(messages, options) : Promise.resolve(report.resolvedScene),
    onProgress: progress => { if (progress) { report.stages.push({ stage: progress.stage, at: new Date().toISOString() }); console.log(JSON.stringify({ stage: progress.stage })); } } });
  report.file = result.file; report.renderRecordFile = result.renderRecordFile;
  report.modelVerification = { passed: result.verification.passed, failedChecks: result.verification.failedChecks };
} catch (error) {
  report.error = { code: error.code ?? error.name, message: String(error.message).slice(0, 1200), failedChecks: error.failedChecks ?? [] };
  const root = 'companion/app/image-engine/render-records';
  for (const file of await fs.readdir(root)) {
    if (!file.endsWith('.json')) continue;
    const record = JSON.parse(await fs.readFile(`${root}/${file}`, 'utf8'));
    if (record.jobId === jobId) { report.file = record.outputFile; report.renderRecordFile = `${root}/${file}`; }
  }
} finally {
  if (report.renderRecordFile) {
    const actual = JSON.parse(await fs.readFile(report.renderRecordFile, 'utf8'));
    for (const key of ['seed', 'width', 'height', 'steps', 'cfgScale', 'sampler', 'backend']) assert.equal(actual[key], originalRender[key], key);
    assert.deepEqual(actual.models.map(item => [item.file, item.declaredSha256]), originalRender.models.map(item => [item.file, item.declaredSha256]));
    report.actualReferenceCount = actual.references.length;
  }
  report.finishedAt = new Date().toISOString(); await save();
}
console.log(JSON.stringify({ file: report.file ?? null, modelVerification: report.modelVerification ?? null,
  error: report.error ?? null, sampleApproved: false, qqSends: 0 }));
