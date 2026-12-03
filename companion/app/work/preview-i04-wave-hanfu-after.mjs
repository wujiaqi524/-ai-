// One attempt per prior fixed case after a concrete code change. Never change seeds or send QQ.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { generateLocalImage } from '../image-engine.mjs';
import { requestModel } from '../model-request.mjs';
import { REFERENCE_PLAN_VERSION } from '../image-reference-plan.mjs';
if (!process.argv.includes('--run')) throw Error('Explicit --run required');
const dir = 'docs/review-20261129/i-04-wave-hanfu';
for (const id of ['wave', 'hanfu']) {
  try { await fs.access(`${dir}/${id}-after.json`); throw Error('After case already recorded; do not reroll'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
for (const id of ['wave', 'hanfu']) {
  const before = JSON.parse(await fs.readFile(`${dir}/${id}-initial.json`, 'utf8'));
  const original = JSON.parse(await fs.readFile(before.renderRecordFile, 'utf8'));
  const health = await (await fetch('http://127.0.0.1:9528/health', { signal: AbortSignal.timeout(10000) })).json();
  assert.equal(health.ok, true); assert.equal(health.taskRecovery.activeJobs, 0);
  const jobId = `i04-${id}-20261130-after-1`;
  const report = { id, jobId, request: before.request, scene: before.scene, seed: before.seed,
    beforeReport: `${dir}/${id}-initial.json`, beforeFile: before.file, beforeRenderRecordFile: before.renderRecordFile,
    policyVersion: REFERENCE_PLAN_VERSION, startedAt: new Date().toISOString(), previewOnly: true,
    heldFixed: ['Request', 'English scene', 'Seed', 'Models', 'Render resolution/steps/sampler/CFG/backend'],
    changes: ['Positive wave-hand text only when a wave was requested', 'Reviewed headwear-free outfit regions and front garment crop', 'Separate explicit closed-mouth audit'],
    sampleApproved: false, visualReview: 'pending', qqSends: 0, productionGalleryWrites: 0, stages: [] };
  const save = () => fs.writeFile(`${dir}/${id}-after.json`, JSON.stringify(report, null, 2) + '\n');
  await save();
  try {
    const result = await generateLocalImage(report.request, { character: true, previewOnly: true, seed: report.seed, requestId: jobId, recipient: 'local-i04-review',
      model: (messages, options) => options.json ? requestModel(messages, options) : Promise.resolve(report.scene),
      onProgress: progress => { if (progress) { report.stages.push({ stage: progress.stage, at: new Date().toISOString() }); console.log(JSON.stringify({ case: id, stage: progress.stage })); } } });
    report.file = result.file; report.renderRecordFile = result.renderRecordFile;
    report.modelVerification = { passed: result.verification.passed, failedChecks: result.verification.failedChecks, mouthAudit: result.verification.mouthAudit };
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
      for (const key of ['seed', 'width', 'height', 'steps', 'cfgScale', 'sampler', 'backend']) assert.equal(actual[key], original[key], key);
      assert.deepEqual(actual.models.map(item => [item.file, item.declaredSha256]), original.models.map(item => [item.file, item.declaredSha256]));
      report.actualReferenceCount = actual.references.length;
    }
    report.finishedAt = new Date().toISOString(); await save();
  }
  console.log(JSON.stringify({ case: id, file: report.file ?? null, verification: report.modelVerification ?? null, error: report.error ?? null }));
}
