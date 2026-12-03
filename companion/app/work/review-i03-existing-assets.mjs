// Explicit human visual observations; never infer approval from labels or call a model/QQ.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { buildImageCapabilities, checkReferenceApprovals } from '../image-capabilities.mjs';
import { selectCommunityReference } from '../character-art.mjs';
import { imageEngineStatus } from '../image-engine.mjs';

const dir = path.resolve('docs/review-20261129/i-03');
const root = path.resolve('companion/app/image-engine/references');
const ledgerFile = path.resolve('companion/app/image-engine/reference-reviews.json');
const hash = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const candidates = read(path.join(dir, 'existing-candidates.json'));
const sources = read(path.join(root, '90_管理/asset-index.json'));
const observations = {
  1: '双前臂向两侧伸出，手心向上；不是双臂自然垂下。',
  2: '侧身图只能确认近侧手的位置，远侧手臂遮挡；不能证明双臂均自然下垂。',
  3: '背面头发和服装遮住手臂与双手；不能证明完整双臂位置。',
  4: '双前臂外展、手心向上；3/4朝向不改变动作不符的事实。',
  5: '双手叉腰，肘部向外；不能代替双臂垂下。',
  6: '双手在胸前合十；不是自然垂臂。',
  7: '前臂向两侧伸出、手心向上；标题含半身不能证明自然垂臂。',
  8: '双手抬在胸前且画面不含完整双腿；只能作为相应用途的候选，不能证明自然垂臂或全身构图。',
  9: '六视图正面和3/4的双臂向两侧伸出；侧面远侧手遮挡，背面双臂被发遮挡。不能裁切后当作双臂均可见的垂臂参考。',
  10: '无人书房背景，仅有环境信息；没有人物、手臂或看向书页的眼睛。',
  11: '双手捧打开的书、双眼完全闭合。可保留闭眼捧书候选用途；不能证明开放或半闭眼视线指向书页，也不是自然垂臂。',
};
const reviewedAt = new Date().toISOString();
const evidence = 'docs/review-20261129/i-03/现有素材审阅结论.md';
const rows = [];
for (const candidate of candidates) {
  const file = path.resolve(candidate.absoluteFile);
  const relative = path.relative(root, file).replaceAll('\\', '/');
  assert.ok(!relative.startsWith('../') && !path.isAbsolute(relative));
  const provenance = sources.find(item => item.file === relative);
  assert.ok(provenance?.sourceUrl && provenance?.license);
  const meta = await sharp(file).metadata();
  rows.push({ number: candidate.number, assetId: hash(relative).slice(0, 24), file: relative,
    sha256: hash(fs.readFileSync(file)), bytes: fs.statSync(file).size, width: meta.width, height: meta.height,
    title: candidate.title, source: candidate.source, sourceUrl: provenance.sourceUrl,
    license: provenance.license, licenseUrl: provenance.licenseUrl ?? null,
    observation: observations[candidate.number], reviewedAt, evidence });
}
const entries = rows.filter(item => item.number !== 10).map(item => ({
  assetId: item.assetId, file: item.file, dimension: 'pose', kind: 'arms-down', caseIds: ['arms-down'],
  form: 'chibi', sha256: item.sha256, status: 'rejected', reviewedAt, evidence, note: item.observation,
}));
const reading = rows.find(item => item.number === 11);
entries.push({ assetId: reading.assetId, file: reading.file, dimension: 'gaze', kind: 'reading-pages',
  caseIds: ['reading-gaze'], form: 'chibi', sha256: reading.sha256, status: 'rejected', reviewedAt, evidence,
  note: '双眼完全闭合，无法证明视线看向书页；拒绝的仅为书页视线用途，不是拒绝所有捧书或闭眼场景。' });
const ledger = read(ledgerFile);
if (process.argv.includes('--apply')) {
  for (const entry of entries) {
    const previous = ledger.assets.findLast(item => item.assetId === entry.assetId && item.dimension === entry.dimension && item.kind === entry.kind);
    if (previous) {
      assert.equal(previous.sha256, entry.sha256, 'Changed image needs a new visual review');
      assert.equal(previous.status, entry.status, 'Do not overwrite another review decision');
    } else ledger.assets.push(entry);
  }
  ledger.note = 'Explicit visual reviews bound to current file bytes and a stated use. Rejection of one pose/gaze use does not reject unrelated identity, style or closed-eye uses. No new approvals or sample passes inferred.';
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2) + '\n');
}
assert.equal(ledger.assets.filter(item => item.status === 'approved').length, 0);
const facts = buildImageCapabilities({ engine: imageEngineStatus() });
assert.equal(facts.state, 'available');
if (process.argv.includes('--apply') || ledger.assets.some(item => item.assetId === reading.assetId && item.dimension === 'gaze')) {
  const capability = facts.cases.find(item => item.id === 'reading-gaze');
  assert.equal(capability.dimensions.gaze.state, 'rejected');
  assert.equal(capability.canAttempt, false);
  assert.deepEqual(checkReferenceApprovals(selectCommunityReference(capability.request)).invalid, ['视线']);
  for (const request of ['Q版鲸鱼娘微笑', 'Q版鲸鱼娘挥手微笑', 'Q版鲸鱼娘闭眼捧书', 'Q版鲸鱼娘读书，看镜头']) {
    assert.deepEqual(checkReferenceApprovals(selectCommunityReference(request)).invalid, []);
  }
}
fs.writeFileSync(path.join(dir, 'visual-reviews.json'), JSON.stringify({ reviewedAt, reviewMethod: 'Human visual inspection of contact sheet, full six-view sheet and original reading image',
  evidenceImages: ['existing-candidates.png', 'six-views-full.png', 'reading-full.png'].map(file => ({ file, sha256: hash(fs.readFileSync(path.join(dir, file))) })),
  assets: rows, scope: 'Only explicit observations and rejected uses; no full-character approval or generated sample pass' }, null, 2) + '\n');
fs.writeFileSync(path.join(dir, 'capability-snapshot.json'), JSON.stringify(facts, null, 2) + '\n');
const summary = { checkedAt: reviewedAt, version: facts.version, inspectedAssets: rows.length,
  rejectionEntries: ledger.assets.filter(item => item.evidence === evidence && item.status === 'rejected').length,
  newApprovals: 0, formalAssets: facts.inventory.length, missingFiles: facts.inventory.filter(item => !item.exists).length,
  candidates: facts.cases.filter(item => item.canAttempt).length,
  reviewedPresets: facts.cases.filter(item => item.materialsReviewed).length,
  verifiedSamples: facts.cases.filter(item => item.sampleVerified).length,
  gaps: facts.cases.filter(item => !item.referencesPresent).map(({ id, missing }) => ({ id, missing })),
  registrySha256: hash(fs.readFileSync(ledgerFile)),
  manifestSha256: hash(fs.readFileSync(path.join(root, '90_管理/community/community-assets.json'))),
  downloadedAssets: 0, generatedImages: 0, qqSends: 0 };
fs.writeFileSync(path.join(dir, 'audit-summary.json'), JSON.stringify(summary, null, 2) + '\n');
const matrix = '# I-03首批：素材覆盖矩阵\n\n核查日期：2026-11-30（北京时间）。拒绝的用途不再计入可尝试组合；其他未审用途不因此获得批准。\n\n'
  + '| 请求 | 引擎 | 参考状态 | 完整审阅 | 样图 |\n| --- | --- | --- | --- | --- |\n'
  + facts.cases.map(item => `| ${item.label} | ${item.engineReady ? '就绪' : '未就绪'} | ${item.referencesPresent ? '有候选' : '缺：' + item.missing.join('、')} | ${item.materialsReviewed ? '完成' : '未完成'} | ${item.sampleVerified ? '通过' : '未验证'} |`).join('\n')
  + `\n\n正式素材${summary.formalAssets}项，文件缺失${summary.missingFiles}项，${summary.candidates}/8类有可尝试候选，完整组合审阅/样图通过${summary.reviewedPresets}/${summary.verifiedSamples}。看书视线由“待审”明确为“不符合”；不能将候选数量减少说成新增故障。\n\n[逐项审阅及来源](visual-reviews.json) · [完整快照](capability-snapshot.json) · [结论与下一步](现有素材审阅结论.md)\n`;
fs.writeFileSync(path.join(dir, '素材覆盖矩阵.md'), matrix);
console.log(JSON.stringify(summary, null, 2));
