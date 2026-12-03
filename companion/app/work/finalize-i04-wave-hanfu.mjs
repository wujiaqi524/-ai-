import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { REFERENCE_PLAN_VERSION } from '../image-reference-plan.mjs';
const dir = 'docs/review-20261129/i-04-wave-hanfu';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const observations = {
  'wave-initial': '抬一只手挥手，嘴明显张开且发色偏浅；整体模型仅配色失败，实际嘴型也不符合闭嘴要求。',
  'hanfu-initial': '仍戴女仆头饰，交领和裙装未充分落实，一只手挥手而非双臂垂下，发色偏浅；不通过。',
  'wave-after': '挥手动作和配色改善，但嘴仍是有面积开口；不通过。',
  'hanfu-after': '交领、腰带和双臂下垂改善，仍残留女仆头饰；整体通过不足，嘴型模型意见冲突。',
  'wave-after2': '嘴为细弯曲闭合线条，挥手和配色接近要求；旧全图嘴部核验误判张嘴，新近景结果为闭嘴。保留原失败记录，未整体重新验收。',
  'hanfu-after2': '双臂下垂，嘴为闭合线条，但仍有女仆头饰及围裙，换装未彻底；新近景核验返回不确定，不放行。',
};
const rows = [], layers = [];
for (const [index, id] of Object.keys(observations).entries()) {
  const report = read(`${dir}/${id}.json`), render = read(report.renderRecordFile);
  assert.equal(report.seed, id.startsWith('wave') ? 42101 : 42102);
  assert.equal(report.previewOnly, true); assert.equal(report.qqSends, 0); assert.equal(report.productionGalleryWrites, 0);
  assert.equal(render.outputSha256, hashFile(report.file));
  assert.equal(render.state, 'failed');
  rows.push({ id, file: report.file, sha256: hashFile(report.file), seed: report.seed, observation: observations[id],
    completeSampleApproved: false, originalModelFailedChecks: report.error.failedChecks });
  const left = index % 2 * 512, top = Math.floor(index / 2) * 552;
  const title = id.replace('initial', 'baseline').replace('after2', 'closed-mouth prompt').replace('after', 'regions + hand prompt');
  layers.push({ input: Buffer.from(`<svg width="512" height="40"><rect width="512" height="40" fill="#edf2f8"/><text x="15" y="26" font-family="Arial" font-size="17">${title} / original check rejected</text></svg>`), left, top });
  layers.push({ input: await sharp(report.file).resize(512, 512).png().toBuffer(), left, top: top + 40 });
}
await sharp({ create: { width: 1024, height: 1656, channels: 4, background: '#edf2f8' } }).composite(layers).png().toFile(`${dir}/six-previews.png`);
write(`${dir}/visual-review.json`, { reviewedAt: new Date().toISOString(), cases: rows, generatedImagesInBatch: 6,
  completeSampleApprovals: 0, overallPresetApprovals: 0, qqSends: 0 });
const mouth = read(`${dir}/mouth-closeup-verification.json`);
assert.equal(mouth.cases.length, 4);
assert.equal(mouth.cases.filter(item => item.matchesVisualExpectation === true).length, 3);
assert.equal(mouth.cases.find(item => item.id === 'hanfu-after2-closed').audit.match, false);
for (const item of mouth.cases) assert.equal(item.audit.sourceSha256, hashFile(item.file));
const response = await fetch('http://127.0.0.1:9528/health', { redirect: 'error', signal: AbortSignal.timeout(10000) });
assert.ok(response.ok); const health = await response.json();
assert.equal(health.imageGeneration.referencePolicyVersion, REFERENCE_PLAN_VERSION);
assert.equal(health.taskRecovery.activeJobs, 0);
const runtime = read(`${dir}/runtime-after.json`), reload = read(`${dir}/reload-process.json`), guard = read(`${dir}/reload-guard.json`);
assert.equal(runtime.exitCode, 0); assert.equal(runtime.components.transport.state, 'ready');
assert.ok(reload.OnlyImagesReloaded && !reload.DshRestarted && !reload.QqRestarted && reload.ImageJobsIdle);
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.equal(hashFile('companion/app/voice-profile.json'), hashFile('companion/app/backup/i04-wave-hanfu-20261130/companion/app/voice-profile.json'));
const bytes = fs.readFileSync(`${dir}/full-checks.log`), text = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
assert.doesNotMatch(text, /ℹ fail [1-9]|✖/u);
assert.match(text, /all offline tests and 5 regression scripts/u);
assert.match(text, /Offline image check passed: 9 checks/u);
const registry = read('companion/app/image-engine/reference-reviews.json'); assert.equal(registry.samples.length, 0);
const crops = read('companion/app/image-engine/reference-crops.json'); assert.equal(crops.crops.length, 16);
const summary = { checkedAt: new Date().toISOString(), task: 'I-04 second batch: wave and hanfu regression plus mouth verification correction',
  policyVersion: REFERENCE_PLAN_VERSION, actualWorkerVersion: health.imageGeneration.referencePolicyVersion,
  generatedImagesInBatch: 6, fixedSeeds: [42101, 42102], newImagesGeneratedForMouthAudit: 0,
  realExistingImagesMouthChecked: 4, mouthChecksMatchingVisualReview: 3, mouthChecksUncertain: 1,
  successfulOverallSamples: 0, initialMouthFalsePassFound: true, laterMouthFalseRejectionFound: true,
  noRequestedExpressionDiscarded: true, noSeedRerolls: true, extraOutfitRegions: 4,
  allOutfitConflictsResolved: false, hanfuHeadbandAndApronStillNeedWork: true,
  formalPresetApprovalsAdded: 0, sampleLedgerApprovalsAdded: 0, qqSends: 0, productionGalleryWrites: 0,
  runtimeExitCode: 0, qqOnline: true, onlyImageWorkerReloaded: true, fiveVoicesByteIdentical: true,
  tests: { fullGroups: [...text.matchAll(/ℹ tests (\d+)/gu)].map(item => Number(item[1])),
    chatRegressionScripts: 5, imageIntegrationChecks: 9, countsMayOverlap: true },
  sourceHashes: Object.fromEntries(['companion/app/image-reference-plan.mjs', 'companion/app/character-art.mjs', 'companion/app/image-engine.mjs',
    'companion/app/image-engine/reference-crops.json'].map(file => [file, hashFile(file)])),
  next: 'Separate hanfu garment and pose information without carrying maid headwear/apron; continue validating uncertain closeup localization using saved images. No more prompt-only rerenders in this batch.' };
write(`${dir}/completion-summary.json`, summary);
let localLinksChecked = 0;
for (const match of fs.readFileSync(`${dir}/挥手换装验证与修复.md`, 'utf8').matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/gu)) {
  assert.ok(fs.existsSync(path.resolve(dir, match[1])), match[1]); localLinksChecked++;
}
console.log(JSON.stringify({ ...summary, localLinksChecked }, null, 2));
