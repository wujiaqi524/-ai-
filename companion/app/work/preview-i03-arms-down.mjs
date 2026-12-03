// One explicit local preview. Never archive into the production gallery or call QQ.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { generateLocalImage } from '../image-engine.mjs';
import { selectCommunityReference } from '../character-art.mjs';
import { checkReferenceApprovals } from '../image-capabilities.mjs';
if (!process.argv.includes('--run')) throw Error('Explicit --run required for the single real local preview');
const health = await (await fetch('http://127.0.0.1:9528/health', { signal: AbortSignal.timeout(10000) })).json();
assert.equal(health.ok, true); assert.equal(health.taskRecovery.activeJobs, 0);
const directory = 'docs/review-20261129/i-03';
const request = 'Q版鲸鱼娘，经典女仆装，在晴天海滩全身站姿，双臂自然垂下，双手向下放松，闭嘴微笑。不要挥手，不拿东西。';
const referencePlan = selectCommunityReference(request);
assert.deepEqual(referencePlan.missingFacets, []);
assert.deepEqual(checkReferenceApprovals(referencePlan).invalid, []);
const jobId = 'i03-arms-down-20261130-1';
const record = { startedAt: new Date().toISOString(), jobId, request, seed: 42021, previewOnly: true,
  referencePlan, qqSends: 0, productionGalleryWrites: 0, visualReview: 'pending', sampleApproved: false, stages: [] };
const save = () => fs.writeFile(`${directory}/arms-down-preview.json`, JSON.stringify(record, null, 2) + '\n');
await save();
try {
  const result = await generateLocalImage(request, { character: true, previewOnly: true, seed: record.seed, requestId: jobId,
    onProgress: progress => { record.stages.push({ stage: progress.stage, at: new Date().toISOString() }); console.log(JSON.stringify({ stage: progress.stage })); } });
  record.file = result.file; record.renderRecordFile = result.renderRecordFile;
  record.modelVerification = { passed: result.verification.passed, failedChecks: result.verification.failedChecks };
} catch (error) {
  record.error = { code: error.code ?? error.name, message: String(error.message).slice(0, 1000), failedChecks: error.failedChecks ?? [] };
  const root = 'companion/app/image-engine/render-records';
  for (const file of await fs.readdir(root).catch(() => [])) {
    if (!file.endsWith('.json')) continue;
    const render = JSON.parse(await fs.readFile(`${root}/${file}`, 'utf8'));
    if (render.jobId === jobId) { record.file = render.outputFile; record.renderRecordFile = `${root}/${file}`; }
  }
} finally {
  record.finishedAt = new Date().toISOString(); await save();
}
console.log(JSON.stringify({ file: record.file ?? null, modelVerification: record.modelVerification ?? null,
  error: record.error ?? null, visualReview: record.visualReview, sampleApproved: false, qqSends: 0 }));
