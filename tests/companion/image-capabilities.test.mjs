import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildImageCapabilities, inspectImageCapability, checkReferenceApprovals, createImageCapabilitiesReader,
  imageCapabilitiesContext, imageCapabilityReply, imageCapabilityCases } from '../../companion/app/image-capabilities.mjs';
import { selectCommunityReference } from '../../companion/app/character-art.mjs';
import { createTurnPlan } from '../../companion/app/turn-plan.mjs';
import { finalizeReply } from '../../companion/app/reply-review.mjs';
import { createSelfieHandler } from '../../companion/app/selfie.mjs';

globalThis.fetch = () => { throw Error('Network forbidden'); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const engine = { referenceGenerationAvailable: true, landscapeGenerationAvailable: true };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA1sAAAAASUVORK5CYII=', 'base64');
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'image-capability-'));
  t.after(() => {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const references = path.join(directory, 'engine/references');
  const indexPath = path.join(references, 'management/community/catalog.json');
  const reviewsFile = path.join(directory, 'engine/reviews.json');
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  const assets = [
    ['front', 'forms/chibi', ['Q版', '站姿']], ['colors', 'identity', ['配色']], ['palette', 'identity', ['色卡']],
    ['smile', 'expressions', ['微笑', '温柔']], ['wave', 'poses', ['挥手']], ['reading', 'poses', ['看书', '读书姿势']],
    ['umbrella', 'poses', ['撑伞']], ['hanfu', 'outfits/hanfu', ['汉服', '古风']],
    ['beach', 'scenes/beach', ['晴天海滩', '海滩']], ['shorts', 'outfits/sport', ['运动服', '网球']],
  ].map(([name, category, tags]) => {
    fs.writeFileSync(path.join(references, name + '.png'), png);
    return { file: '../../' + name + '.png', title: name, category, tags, form: 'chibi', source: 'synthetic-test' };
  });
  assets.at(-1).garmentReview = { kind: 'shorts', sha256: hash(png), reviewedAt: '2026-11-30', evidence: 'Synthetic shorts review' };
  const manifest = { identityAnchors: { chibi: assets.slice(0, 3).map(item => item.file) }, assets, disabledForms: ['girl'],
    renderStyles: { default: 'classic-canon', options: [{ id: 'classic-canon', label: 'Classic', guidance: '2D' }] } };
  const reviews = { schemaVersion: 1, assets: [], samples: [] };
  const save = () => { fs.writeFileSync(indexPath, JSON.stringify(manifest)); fs.writeFileSync(reviewsFile, JSON.stringify(reviews)); };
  save();
  const options = { indexPath, reviewsFile, engine };
  return { directory, references, manifest, reviews, save, options, build: () => buildImageCapabilities(options) };
}
function approveWave(f) {
  const before = f.build(), wave = before.cases.find(item => item.id === 'wave');
  for (const reference of wave.references) f.reviews.assets.push({ assetId: reference.assetId, dimension: reference.dimension,
    sha256: reference.sha256, form: 'chibi', status: 'approved', reviewedAt: '2026-11-30', evidence: 'Synthetic explicit facet review' });
  const anchor = wave.references[0];
  f.reviews.assets.push({ assetId: anchor.assetId, dimension: 'form', sha256: anchor.sha256, status: 'approved', reviewedAt: '2026-11-30', evidence: 'Synthetic form review' });
  f.save(); return f.build().cases.find(item => item.id === 'wave');
}

test('eight presets distinguish running engines, candidate references, reviewed materials and samples', t => {
  const f = fixture(t), data = f.build();
  assert.equal(data.cases.length, 8); assert.equal(imageCapabilityCases.length, 8);
  assert.equal(data.inventory.length, 10); assert.ok(data.inventory.every(item => item.sha256 && item.assetId && !path.isAbsolute(item.file)));
  const wave = data.cases.find(item => item.id === 'wave');
  assert.equal(wave.engineReady, true); assert.equal(wave.referencesPresent, true);
  assert.equal(wave.materialsReviewed, false); assert.equal(wave.sampleVerified, false); assert.equal(wave.state, 'needs-review');
  assert.equal(data.cases.find(item => item.id === 'arms-down').dimensions.pose.state, 'missing');
  assert.equal(data.cases.find(item => item.id === 'sports-skirt').referencesPresent, false);
  assert.equal(data.cases.find(item => item.id === 'reading-gaze').dimensions.gaze.state, 'pending');
  assert.equal(data.inventory.find(item => item.title === 'shorts').reviews.outfit, 'pending');
  assert.equal(data.inventory.find(item => item.title === 'shorts').legacyGarmentReview.state, 'matched-kind-only');
});

test('explicit facet reviews enable reviewed materials but never infer a sample pass', t => {
  const f = fixture(t), wave = approveWave(f);
  assert.equal(wave.materialsReviewed, true); assert.equal(wave.sampleVerified, false); assert.equal(wave.state, 'unverified');
  const umbrella = f.build().cases.find(item => item.id === 'umbrella');
  assert.equal(umbrella.materialsReviewed, false, 'review of one pose cannot approve another pose');
});

test('review scope and page-directed gaze cannot be inferred from another pose or a generic visual approval', t => {
  const f = fixture(t), reading = f.build().cases.find(item => item.id === 'reading-gaze');
  const pose = reading.references.find(item => item.dimension === 'pose');
  f.reviews.assets.push({ assetId: pose.assetId, dimension: 'pose', sha256: pose.sha256, status: 'approved',
    caseIds: ['wave'], reviewedAt: '2026-11-30', evidence: 'Synthetic scope' });
  f.reviews.assets.push({ assetId: pose.assetId, dimension: 'gaze', sha256: pose.sha256, status: 'approved',
    reviewedAt: '2026-11-30', evidence: 'Generic gaze is insufficient' });
  f.save();
  let result = f.build().cases.find(item => item.id === 'reading-gaze');
  assert.equal(result.references.find(item => item.dimension === 'pose').review, 'pending');
  assert.equal(result.dimensions.gaze.state, 'pending');
  f.reviews.assets.at(-1).kind = 'reading-pages'; f.save();
  result = f.build().cases.find(item => item.id === 'reading-gaze');
  assert.equal(result.dimensions.gaze.state, 'reviewed');
});

test('changed and missing files invalidate old reviews and prevent formal reference reuse', t => {
  const f = fixture(t); approveWave(f);
  const selected = selectCommunityReference('Q版鲸鱼娘挥手微笑', { indexPath: f.options.indexPath });
  assert.deepEqual(checkReferenceApprovals(selected, f.options).invalid, []);
  fs.appendFileSync(path.join(f.references, 'wave.png'), 'changed');
  const wave = f.build().cases.find(item => item.id === 'wave');
  assert.equal(wave.referencesPresent, false); assert.ok(wave.missing.includes('动作'));
  assert.ok(checkReferenceApprovals(selected, f.options).invalid.includes('动作'));
  fs.unlinkSync(path.join(f.references, 'wave.png'));
  assert.equal(f.build().cases.find(item => item.id === 'wave').state, 'missing-references');
});

test('a rejected reading gaze blocks capability and execution, without disabling closed-eye reading or waves', t => {
  const f = fixture(t), before = f.build().cases.find(item => item.id === 'reading-gaze');
  const pose = before.references.find(item => item.dimension === 'pose');
  f.reviews.assets.push({ assetId: pose.assetId, dimension: 'gaze', kind: 'reading-pages', caseIds: ['reading-gaze'],
    sha256: pose.sha256, form: 'chibi', status: 'rejected', reviewedAt: '2026-11-30', evidence: 'Synthetic closed eyes' });
  f.save();
  const after = f.build(), reading = after.cases.find(item => item.id === 'reading-gaze');
  assert.equal(reading.canAttempt, false);
  assert.equal(reading.dimensions.gaze.state, 'rejected');
  assert.ok(reading.missing.includes('视线'));
  assert.ok(!reading.pendingReview.includes('视线'));
  assert.match(imageCapabilityReply(after, '你会画看书吗'), /缺合格的视线参考/);
  const plan = request => selectCommunityReference(request, { indexPath: f.options.indexPath });
  assert.deepEqual(checkReferenceApprovals(plan(before.request), f.options).invalid, ['视线']);
  for (const request of ['Q版鲸鱼娘闭眼捧书', 'Q版鲸鱼娘读书，看镜头', 'Q版鲸鱼娘挥手微笑']) {
    assert.deepEqual(checkReferenceApprovals(plan(request), f.options).invalid, []);
  }
});

test('an approved anchor cannot hide a rejected or changed gaze reference in the same bundle', t => {
  const f = fixture(t), reading = f.build().cases.find(item => item.id === 'reading-gaze');
  const pose = reading.references.find(item => item.dimension === 'pose');
  const anchor = reading.references.find(item => item.dimension === 'identity');
  for (const [reference, status] of [[anchor, 'approved'], [pose, 'rejected']]) {
    f.reviews.assets.push({ assetId: reference.assetId, dimension: 'gaze', kind: 'reading-pages',
      sha256: reference.sha256, status, reviewedAt: '2026-11-30', evidence: 'Synthetic scoped review' });
  }
  f.save();
  assert.equal(f.build().cases.find(item => item.id === 'reading-gaze').dimensions.gaze.state, 'rejected');
  fs.appendFileSync(path.join(f.references, 'reading.png'), 'changed');
  const result = f.build().cases.find(item => item.id === 'reading-gaze');
  assert.equal(result.dimensions.gaze.state, 'changed');
  assert.equal(result.canAttempt, false);
});

test('an arms-down rejection of an identity anchor is limited to its reviewed pose use', t => {
  const f = fixture(t), front = f.build().inventory.find(item => item.title === 'front');
  f.reviews.assets.push({ assetId: front.assetId, dimension: 'pose', kind: 'arms-down', caseIds: ['arms-down'],
    sha256: front.sha256, form: 'chibi', status: 'rejected', reviewedAt: '2026-11-30', evidence: 'Synthetic outward arms' });
  f.save();
  const plan = selectCommunityReference('Q版鲸鱼娘挥手微笑', { indexPath: f.options.indexPath });
  assert.deepEqual(checkReferenceApprovals(plan, f.options).invalid, []);
  assert.equal(f.build().cases.find(item => item.id === 'wave').canAttempt, true);
  assert.equal(f.build().cases.find(item => item.id === 'arms-down').canAttempt, false);
});

test('sample proof binds the exact request, current reference bundle and sample bytes', t => {
  const f = fixture(t), wave = approveWave(f);
  fs.writeFileSync(path.join(f.directory, 'sample.png'), png);
  const sample = { caseId: 'wave', requestSha256: hash(wave.request), referencesSha256: wave.referenceDigest,
    file: path.relative(path.resolve(f.references, '../../..'), path.join(f.directory, 'sample.png')).replaceAll('\\', '/'),
    sha256: hash(png), passed: true, reviewedAt: '2026-11-30', evidence: 'Synthetic sample approval' };
  f.reviews.samples.push(sample); f.save();
  assert.equal(f.build().cases.find(item => item.id === 'wave').state, 'verified-preset');
  sample.requestSha256 = '0'.repeat(64); f.save();
  assert.equal(f.build().cases.find(item => item.id === 'wave').sampleVerified, false);
  sample.requestSha256 = hash(wave.request); f.save(); fs.appendFileSync(path.join(f.directory, 'sample.png'), 'changed');
  assert.equal(f.build().cases.find(item => item.id === 'wave').sampleVerified, false);
});

test('disabled forms never borrow chibi anchors and scenery uses its own engine', t => {
  const f = fixture(t);
  assert.equal(inspectImageCapability('少女版小鲸鱼', f.options).state, 'disabled-form');
  f.manifest.disabledForms = []; f.save();
  assert.equal(inspectImageCapability('少女版小鲸鱼', f.options).canAttempt, false);
  const landscape = inspectImageCapability('海边风景', { ...f.options, engine: { referenceGenerationAvailable: false, landscapeGenerationAvailable: true } });
  assert.equal(landscape.route, 'landscape'); assert.equal(landscape.canAttempt, true); assert.equal(landscape.sampleVerified, false);
  assert.equal(inspectImageCapability('写实真人照片', f.options).state, 'unsupported-style');
});

test('unreadable review data is unavailable, while candidate tags never become approvals', t => {
  const f = fixture(t);
  f.manifest.assets[4].approved = true; f.save();
  assert.equal(f.build().cases.find(item => item.id === 'wave').materialsReviewed, false);
  fs.writeFileSync(f.options.reviewsFile, 'broken json');
  assert.equal(f.build().state, 'unavailable');
  assert.equal(checkReferenceApprovals({ identityAnchors: [], variations: [] }, f.options).state, 'unavailable');
});

test('capability readers cache briefly, keep callers isolated and refresh route changes', () => {
  let now = 100, calls = 0;
  const read = createImageCapabilitiesReader({ now: () => now, ttlMs: 5, build: ({ engine, now }) => ({ checkedAt: now, state: 'available', engine, calls: ++calls }) });
  const first = read({ engine }); first.engine.referenceGenerationAvailable = false;
  assert.equal(read({ engine }).engine.referenceGenerationAvailable, true); assert.equal(calls, 1);
  now += 6; read({ engine }); assert.equal(calls, 2);
  read({ engine: { ...engine, landscapeGenerationAvailable: false } }); assert.equal(calls, 3);
});

test('pure capability inspection does not write manifests or create render/job output', t => {
  const f = fixture(t), before = fs.readFileSync(f.options.indexPath);
  const files = fs.readdirSync(f.directory, { recursive: true }).sort();
  f.build(); inspectImageCapability('Q版小鲸鱼双臂自然垂下', f.options);
  assert.deepEqual(fs.readFileSync(f.options.indexPath), before);
  assert.deepEqual(fs.readdirSync(f.directory, { recursive: true }).sort(), files);
});

test('capability-only turns keep active work and cannot become image actions, including quoted questions', async () => {
  const identity = { accountId: 'fixture', userId: '111111', conversationKey: 'qq:111111', messageId: 1 };
  for (const text of ['你支持哪些动作', '你会画看书吗', '双臂垂下能画吗']) {
    const plan = await createTurnPlan({ text, identity, revision: 1, activeImage: true, resolve: () => { throw Error('No semantic model needed'); } });
    assert.equal(plan.imageCapabilityQuery, true, text); assert.equal(plan.image, 'none'); assert.equal(plan.activeImage, 'keep');
  }
  const quoted = await createTurnPlan({ text: '他说“你会画看书吗”是什么意思', identity, revision: 1, resolve: () => ({}) });
  assert.equal(quoted.imageCapabilityQuery, false);
  const combined = await createTurnPlan({ text: '你支持哪些动作，顺便给我画一张挥手图', identity, revision: 1 });
  assert.equal(combined.image, 'generate-image');
});

test('capability answers reject blanket promises and do not leak local file or hash details', async t => {
  const f = fixture(t), facts = f.build();
  const result = await finalizeReply('所有动作都能画，马上给你画', { user: '你会画双臂垂下吗', imageCapabilities: facts }, () => { throw Error('No rewrite needed'); });
  assert.match(result.text, /缺合格的动作参考/); assert.doesNotMatch(result.text, /[A-Z]:|\.png|sha256|[a-f0-9]{24}/u);
  assert.match(imageCapabilityReply(facts, '你会画看书吗'), /还没完成审阅/);
  assert.match(imageCapabilityReply({ state: 'unavailable' }), /暂时查不到/);
  assert.doesNotMatch(imageCapabilitiesContext(facts), /\.png|assetId|sha256/u);
});

test('actual service capabilities and health routes do not generate, select or deliver images', async t => {
  const f = fixture(t); let effects = 0;
  const handler = createSelfieHandler({ engineStatus: () => engine, capabilities: () => f.build(),
    listImages: () => [], understandingStatus: () => ({ total: 0, understood: 0 }),
    generateImage: () => { effects++; }, chooseImage: () => { effects++; }, fetch: () => { effects++; } });
  for (const url of ['/capabilities', '/health']) {
    let code, body;
    await handler({ url, method: 'GET' }, { writeHead(status) { code = status; }, end(text) { body = JSON.parse(text); } });
    assert.equal(code, 200); assert.equal(body.ok, true);
    if (url === '/health') assert.equal(body.imageCapabilities.reviewed, 0);
    else assert.equal(body.capabilities.cases.length, 8);
  }
  assert.equal(effects, 0);
});
