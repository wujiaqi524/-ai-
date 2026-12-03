import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildImageCapabilities, checkReferenceApprovals, imageCapabilityReply } from '../image-capabilities.mjs';
import { selectCommunityReference } from '../character-art.mjs';
import { imageEngineStatus } from '../image-engine.mjs';
const dir = 'docs/review-20261129/i-03';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hashFile = file => hash(fs.readFileSync(file));
const checkedAt = new Date().toISOString();
const candidates = read(`${dir}/supplement-candidates.json`);
const observations = {
  'AATINF-C70': '双前臂向两侧伸出、手心向上，不符合自然垂臂。',
  'AATINF-C76': '一手抬起打招呼、另一手外展，不符合自然垂臂。',
  'HY-base-idle': '三帧动画不可整体当作单人参考；左侧完整首帧双上臂向下、双手低于腰部且向下放松可见，批准该独立帧的自然垂臂动作用途。',
  'HY-base-office-idle': '一手下垂、另一手在胸前握物，不是双臂均垂下。',
  'HY-base-sport-idle': '双手叉腰，运动服为短裤，不是自然垂臂或运动裙。',
  'HY-base-sakura-idle': '紫发和紫尾变体、三帧动画，不作为当前角色身份或配色参考；未批准动作用途。',
  'HY-base-sakura-reading': '两帧均双眼闭合，不符合开放或半闭眼看向书页。',
};
for (const row of candidates.assets) assert.equal(hashFile(row.file), row.sha256);
write(`${dir}/supplement-visual-reviews.json`, { reviewedAt: checkedAt, evidence: 'supplement-candidates.png',
  assets: candidates.assets.map(row => ({ id: row.id, sha256: row.sha256, observation: observations[row.id], status: row.id === 'HY-base-idle' ? 'complete-frame-derivative-approved-for-pose-only' : 'not-qualified-for-target-use' })) });
const preview = read(`${dir}/arms-down-preview.json`);
assert.ok(preview.file && fs.existsSync(preview.file));
assert.equal(preview.previewOnly, true); assert.equal(preview.seed, 42021);
assert.equal(preview.error.code, 'artwork_validation_failed');
const render = read(preview.renderRecordFile);
assert.equal(render.jobId, preview.jobId); assert.equal(render.state, 'failed');
assert.equal(render.outputSha256, hashFile(preview.file));
assert.ok(render.references.some(item => item.file.endsWith('HY-idle-frame0.png')));
const visual = { reviewedAt: checkedAt, file: preview.file, sha256: hashFile(preview.file), seed: preview.seed,
  passed: false, observation: '实际目视：双前臂向两侧外展且手心向上，没有自然下垂；发色中段过早转浅青，浅色占比偏大。与模型失败项一致。',
  failedChecks: ['poseMatch', 'poseReferenceMatch', 'paletteMatch'], productionGalleryWrites: 0, qqSends: 0 };
write(`${dir}/arms-down-sample-visual-review.json`, visual);
preview.visualReview = 'rejected'; preview.visualReviewEvidence = `${dir}/arms-down-sample-visual-review.json`;
preview.sampleApproved = false; write(`${dir}/arms-down-preview.json`, preview);
const facts = buildImageCapabilities({ engine: imageEngineStatus() });
assert.equal(facts.state, 'available'); assert.equal(facts.inventory.length, 81);
assert.equal(facts.cases.filter(item => item.canAttempt).length, 6);
const arms = facts.cases.find(item => item.id === 'arms-down');
assert.equal(arms.dimensions.pose.state, 'reviewed'); assert.equal(arms.materialsReviewed, false); assert.equal(arms.sampleVerified, false);
assert.deepEqual(checkReferenceApprovals(selectCommunityReference(arms.request)).invalid, []);
assert.ok(checkReferenceApprovals(selectCommunityReference('Q版鲸鱼娘读书，视线看向书页')).invalid.includes('视线'));
const ledger = read('companion/app/image-engine/reference-reviews.json');
assert.equal(ledger.assets.filter(item => item.status === 'approved').length, 1);
assert.equal(ledger.assets.filter(item => item.status === 'rejected').length, 11);
assert.equal(ledger.samples.length, 0);
async function api(url, post = false) {
  const response = await fetch(url, { ...(post ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
    redirect: 'error', signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok); const result = await response.json(); assert.equal(result.ok, true); return result;
}
const [app, worker, health] = await Promise.all([
  api('http://127.0.0.1:3081/self/api/image-capabilities', true), api('http://127.0.0.1:9528/capabilities'), api('http://127.0.0.1:9528/health')]);
for (const actual of [app.value, worker.capabilities]) {
  assert.equal(actual.version, facts.version); assert.equal(actual.inventory.length, 81);
  assert.equal(actual.cases.filter(item => item.canAttempt).length, 6);
  assert.equal(actual.cases.find(item => item.id === 'arms-down').dimensions.pose.state, 'reviewed');
  assert.equal(actual.cases.find(item => item.id === 'reading-gaze').dimensions.gaze.state, 'rejected');
  assert.match(imageCapabilityReply(actual, '你会画看书吗'), /缺合格的视线参考/);
}
assert.equal(health.taskRecovery.activeJobs, 0);
const runtime = read(`${dir}/supplement-runtime-after.json`);
const qqOnline = runtime.components.transport.state === 'ready';
if (qqOnline) assert.equal(runtime.exitCode, 0);
else {
  assert.equal(runtime.components.transport.state, 'offline');
  for (const component of ['scheduler', 'chat', 'storage', 'speech', 'recognition', 'image']) assert.equal(runtime.components[component].state, 'ready');
}
assert.equal(hashFile('companion/app/voice-profile.json'), hashFile('companion/app/backup/i03-supplement-20261130/companion/app/voice-profile.json'));
function logCounts(file) {
  const bytes = fs.readFileSync(`${dir}/${file}`);
  const text = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
  assert.doesNotMatch(text, /ℹ fail [1-9]|✖/u);
  return { text, counts: [...text.matchAll(/ℹ tests (\d+)/gu)].map(item => Number(item[1])) };
}
const specialty = logCounts('supplement-checks.log'), full = logCounts('supplement-full-checks.log');
assert.match(full.text, /all offline tests and 5 regression scripts/u); assert.match(full.text, /Offline image check passed: 9 checks/u);
write(`${dir}/supplement-capability-snapshot.json`, facts);
const matrix = '# I-03第二批：最新覆盖矩阵\n\n日期：2026-11-30（北京时间）。新增垂臂动作用途批准；真实样图未通过，不计样图验收。\n\n'
  + '| 请求 | 引擎 | 参考 | 动作/视线 | 完整组合审阅 | 样图 |\n| --- | --- | --- | --- | --- | --- |\n'
  + facts.cases.map(item => `| ${item.label} | ${item.engineReady ? '就绪' : '未就绪'} | ${item.referencesPresent ? '有候选' : '缺：' + item.missing.join('、')} | ${item.dimensions.gaze?.required ? item.dimensions.gaze.state : item.dimensions.pose?.state ?? '未要求'} | ${item.materialsReviewed ? '完成' : '未完成'} | ${item.sampleVerified ? '通过' : '未通过/未验证'} |`).join('\n')
  + '\n\n正式素材81项，无缺失，6/8类有可尝试参考。自然垂臂已补合格动作，但样图仍抬手且配色偏浅；阅读视线、运动裙仍缺。完整组合审阅和固定样图通过均为0。\n\n[补充说明](垂臂参考补充与审阅.md) · [失败样图视觉结论](arms-down-sample-visual-review.json) · [交付证据](supplement-completion-summary.json)\n';
fs.writeFileSync(`${dir}/最新素材覆盖矩阵.md`, matrix);
const summary = { checkedAt, task: 'I-03 second batch: one qualified arms-down pose and one rejected real local sample',
  candidateFilesReviewed: 7, newFilesDownloaded: 3, reusedLocalFiles: 4, downloadedBytes: 536512,
  newFormalAssets: 1, formalAssets: 81, missingFiles: 0, candidatePresets: 6, poseApprovals: 1, rejectedUses: 11,
  fullCombinationApprovals: 0, samplePasses: 0, realImagesGenerated: 1, realSampleVisuallyRejected: true,
  sampleFailedChecks: visual.failedChecks, sampleFile: preview.file, fixedSeed: preview.seed,
  appVersion: app.value.version, imageWorkerVersion: worker.capabilities.version, dataLoadedWithoutRestart: true,
  runtimeExitCode: runtime.exitCode, qqOnline, qqLoginNeedsRecovery: !qqOnline,
  fiveVoicesByteIdentical: true, qqSends: 0, productionGalleryWrites: 0,
  registrySha256: hashFile('companion/app/image-engine/reference-reviews.json'),
  manifestSha256: hashFile('companion/app/image-engine/references/90_管理/community/community-assets.json'),
  tests: { specialty: specialty.counts, fullGroups: full.counts, chatRegressionScripts: 5, imageIntegrationChecks: 9, countsMayOverlap: true },
  next: 'Bring I-04 reference responsibilities forward to investigate conflicting identity/expression/pose conditioning, then continue reading-gaze material work. I-03 remains in progress.' };
write(`${dir}/supplement-completion-summary.json`, summary);
let linksChecked = 0;
for (const file of [`${dir}/垂臂参考补充与审阅.md`, `${dir}/最新素材覆盖矩阵.md`]) for (const match of fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/gu)) {
  if (/^(?:https?:|\/)/iu.test(match[1])) continue;
  assert.ok(fs.existsSync(path.resolve(path.dirname(file), match[1])), match[1]); linksChecked++;
}
console.log(JSON.stringify({ ...summary, localLinksChecked: linksChecked }, null, 2));
