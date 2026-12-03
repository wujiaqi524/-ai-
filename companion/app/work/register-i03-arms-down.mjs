// Promote one explicitly viewed pose only. No whole-image or sample approval.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
const root = 'companion/app/image-engine/references';
const manifestFile = `${root}/90_管理/community/community-assets.json`;
const sourcesFile = `${root}/90_管理/asset-index.json`;
const reviewsFile = 'companion/app/image-engine/reference-reviews.json';
const evidenceRoot = 'docs/review-20261129/i-03';
const evidence = `${evidenceRoot}/垂臂参考补充与审阅.md`;
const file = '02_动作/Q版/双臂自然垂下__HY-idle-frame0.png';
const originalFile = '90_管理/sources/HY-idle-original-c61a805.png';
const noticeFile = '90_管理/sources/HY-NOTICE-c61a805.md';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const source = (await read(`${evidenceRoot}/supplement-candidates.json`)).assets.find(item => item.id === 'HY-base-idle');
const extraction = await read(`${evidenceRoot}/idle-frame0-extraction.json`);
const [original, frame, notice] = await Promise.all([fs.readFile(source.file), fs.readFile(extraction.file), fs.readFile('companion/app/work/i03-candidates/NOTICE.md')]);
assert.equal(hash(original), extraction.sourceSha256);
assert.equal(hash(frame), extraction.sha256);
assert.equal(extraction.sha256, '0a8c45986c6782b70a76edc42c32309d573880e0576d6464364b23f0baee67c9');
assert.ok((await sharp(frame).raw().toBuffer()).equals(await sharp(original).extract(extraction.rectangle).raw().toBuffer()));
const [manifest, sources, reviews] = await Promise.all([read(manifestFile), read(sourcesFile), read(reviewsFile)]);
assert.ok(!(manifest.assets.some(item => item.file.endsWith('HY-idle-frame0.png'))), 'Already registered; do not duplicate');
assert.equal(manifest.assets.length, 80); assert.equal(reviews.assets.length, 11);
const reviewedAt = new Date().toISOString();
const note = '逐帧目视检查：双肩放松、双上臂向下、前臂轻微外斜，双手低于腰部且朝下可见，没有抬手、托掌或握物。批准自然垂臂动作用途；不批准手指解剖、完整人物、配色或书页视线。原图为768×256三帧图，只提取左侧完整256×256帧，未裁掉肢体、尾巴或重绘。';
const review = { kind: 'arms-down', sha256: hash(frame), reviewedAt, evidence, note };
manifest.assets.push({ file: '../../' + file, tags: ['Q版', '双臂自然垂下', '自然站姿', '放松站姿', '站姿'],
  source: 'Henryang777/whale-girl-plus', title: 'Q版双臂自然垂下（站立动画完整首帧）', form: 'chibi', category: 'poses/chibi', poseReview: review });
sources.push({ source: 'Henryang777/whale-girl-plus', category: 'poses/chibi', form: 'chibi', title: 'Q版双臂自然垂下（站立动画完整首帧）',
  tags: ['Q版', '双臂自然垂下', '自然站姿', '放松站姿', '站姿'], file, sourceUrl: source.sourceUrl, sourcePage: source.sourcePage,
  license: source.license, licenseUrl: source.licenseUrl, bytes: frame.length, sha256: hash(frame),
  derivation: { originalFile, originalSha256: hash(original), upstreamGitBlobSha: source.gitBlobSha, commit: source.commit,
    rectangle: extraction.rectangle, operation: extraction.operation, noticeFile } });
const entry = { assetId: hash(file).slice(0, 24), file, dimension: 'pose', kind: 'arms-down', caseIds: ['arms-down'],
  form: 'chibi', status: 'approved', sha256: hash(frame), reviewedAt, evidence, note };
reviews.assets.push(entry);
if (!process.argv.includes('--apply')) { console.log(JSON.stringify({ ready: true, planned: file, scope: entry.dimension })); process.exit(0); }
const backupRoot = 'companion/app/backup/i03-supplement-20261130';
for (const target of [manifestFile, sourcesFile, reviewsFile, 'companion/app/voice-profile.json',
  'companion/app/work/image-coverage-cases.test.mjs', 'companion/app/work/outfit-reference-matching.test.mjs', 'companion/app/work/image-engine-routing.test.mjs']) {
  const backup = path.join(backupRoot, target);
  await fs.mkdir(path.dirname(backup), { recursive: true });
  await fs.writeFile(backup, await fs.readFile(target), { flag: 'wx' });
}
for (const [relative, bytes] of [[file, frame], [originalFile, original], [noticeFile, notice]]) {
  const target = path.join(root, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes, { flag: 'wx' });
}
// Publish the formal catalog last so a newly selectable file already has its provenance/review.
for (const [target, data] of [[reviewsFile, reviews], [sourcesFile, sources], [manifestFile, manifest]]) {
  const temporary = target + '.i03.tmp';
  await fs.writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  await fs.rename(temporary, target);
}
await fs.writeFile(`${evidenceRoot}/arms-down-registration.json`, JSON.stringify({ registeredAt: reviewedAt,
  asset: entry, formalAssets: manifest.assets.length, originalFile, noticeFile, sourceUrl: source.sourceUrl,
  backupRoot, samplePassesAdded: 0, readingGazeStillRejected: true }, null, 2) + '\n');
console.log(JSON.stringify({ formalAssets: manifest.assets.length, addedPoseApprovals: 1, samplePasses: 0, sends: 0 }));
