// Fixed local regression scenes. No QQ calls, production gallery writes, or seed retries.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { generateLocalImage } from '../image-engine.mjs';
import { requestModel } from '../model-request.mjs';
import { selectCommunityReference } from '../character-art.mjs';
import { createReferenceInputPlan, REFERENCE_PLAN_VERSION } from '../image-reference-plan.mjs';
if (!process.argv.includes('--run')) throw Error('Explicit --run required');
const directory = 'docs/review-20261129/i-04-wave-hanfu';
await fs.mkdir(directory, { recursive: true });
const cases = [
  { id: 'wave', seed: 42101, request: 'Q版鲸鱼娘，经典女仆装，在晴天海滩全身站着，一只手挥手打招呼，另一只手自然垂下，闭嘴微笑。',
    scene: 'One chibi whale girl, approximately 2.5 heads tall, full-body on a sunny sandy beach with a blue sky and ocean. Classic navy-and-warm-white maid outfit. Exactly one hand raised in a friendly wave with visible separated fingers; the other arm hangs relaxed down. Two distinct connected arms and hands, two separate legs and shoes. One dark navy whale tail attached behind the pelvis and separated from the legs. Gentle closed-mouth smile, open cornflower-blue eyes. Deep indigo crown and bangs, muted blue along most hair lengths, pale blue only on the curled tips. Single 2D anime illustration.' },
  { id: 'hanfu', seed: 42102, request: 'Q版鲸鱼娘，换成浅色汉服，在晴天海滩全身站姿，双臂自然垂下，闭嘴微笑。不要女仆装、围裙和女仆头饰。',
    scene: 'One chibi whale girl, approximately 2.5 heads tall, full-body on a sunny sandy beach with a blue sky and ocean. She wears pale warm-white crossed-collar hanfu ruqun with flowing wide sleeves, a tied waist sash, long pleated skirt and restrained blue-gray trim, replacing the whole maid uniform, apron and maid headband. Preserve the same blue-haired whale-girl face, blue eyes, side fin ears and curved ahoge. Both arms hang relaxed downward, two visible small hands separate from the sleeves. Two separate legs and shoes, one dark navy whale tail behind the pelvis and separated from the legs. Gentle closed-mouth smile. Deep indigo crown and bangs, muted blue along most hair lengths, pale blue only on the curled tips. Single 2D anime illustration.' },
];
for (const item of cases) {
  const file = `${directory}/${item.id}-initial.json`;
  try { await fs.access(file); throw Error('Case already recorded; do not reroll'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
for (const item of cases) {
  const health = await (await fetch('http://127.0.0.1:9528/health', { redirect: 'error', signal: AbortSignal.timeout(10000) })).json();
  assert.equal(health.ok, true); assert.equal(health.taskRecovery.activeJobs, 0);
  assert.equal(health.imageGeneration.referencePolicyVersion, REFERENCE_PLAN_VERSION);
  const jobId = `i04-${item.id}-20261130-1`;
  const profile = selectCommunityReference(item.request);
  assert.deepEqual(profile.missingFacets, []);
  const report = { ...item, jobId, startedAt: new Date().toISOString(), referencePolicy: REFERENCE_PLAN_VERSION,
    inputPlan: createReferenceInputPlan(profile, { outfitRequested: item.id === 'hanfu' }),
    promptStageUsesFixedScene: true, previewOnly: true, qqSends: 0, productionGalleryWrites: 0,
    sampleApproved: false, visualReview: 'pending', stages: [] };
  const save = () => fs.writeFile(`${directory}/${item.id}-initial.json`, JSON.stringify(report, null, 2) + '\n');
  await save();
  try {
    const result = await generateLocalImage(item.request, { character: true, previewOnly: true, seed: item.seed, requestId: jobId, recipient: 'local-i04-review',
      model: (messages, options) => options.json ? requestModel(messages, options) : Promise.resolve(item.scene),
      onProgress: progress => { if (progress) { report.stages.push({ stage: progress.stage, at: new Date().toISOString() }); console.log(JSON.stringify({ case: item.id, stage: progress.stage })); } } });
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
    report.finishedAt = new Date().toISOString(); await save();
  }
  console.log(JSON.stringify({ case: item.id, file: report.file ?? null, modelVerification: report.modelVerification ?? null, error: report.error ?? null }));
}
