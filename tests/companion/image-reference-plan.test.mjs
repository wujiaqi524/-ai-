import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from '../../companion/dsh-app/node_modules/sharp/dist/index.mjs';
import { createReferenceInputPlan, prepareReferenceInputs, assertReferenceInputsCurrent } from '../../companion/app/image-reference-plan.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reference-role-test-'));
  t.after(() => { assert.ok(root.startsWith(os.tmpdir())); fs.rmSync(root, { recursive: true, force: true }); });
  const files = {};
  for (const [index, name] of ['identity', 'colors', 'swatches', 'pose', 'expression', 'scene', 'outfit', 'accessory', 'style'].entries()) {
    files[name] = path.join(root, name + '.png');
    await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 20 + index * 20, g: 90, b: 160, alpha: 1 } } }).png().toFile(files[name]);
  }
  const cropFile = path.join(root, 'crops.json');
  const registry = { schemaVersion: 1, crops: ['identity', 'expression'].map(use => ({ source: use + '.png', use,
    sha256: hash(fs.readFileSync(files[use])), crop: { left: 0, top: 0, width: 8, height: 4 }, reviewedAt: '2026-11-30', evidence: 'Synthetic crop mechanics only' })) };
  registry.crops.push(...['identity', 'expression', 'pose'].map(facet => ({ source: facet + '.png', use: facet + '-outfit',
    sha256: hash(fs.readFileSync(files[facet])), crop: { left: 0, top: 0, width: 8, height: 4 }, reviewedAt: '2026-11-30', evidence: 'Synthetic outfit isolation mechanics only' })));
  const save = () => fs.writeFileSync(cropFile, JSON.stringify(registry)); save();
  const profile = { form: 'chibi', identityAnchors: [files.identity, files.colors, files.swatches],
    variations: ['scene', 'pose', 'expression'].map(use => ({ use, file: files[use], tags: [] })), style: { id: 'classic-canon' } };
  return { root, files, registry, save, profile, options: { root, cropFile }, directory: path.join(root, 'prepared') };
}
test('the four inputs preserve requested facets and put pose before expression without palette sheets', async t => {
  const f = await fixture(t), plan = createReferenceInputPlan(f.profile, f.options);
  assert.deepEqual(plan.entries.map(item => item.facet), ['identity', 'pose', 'expression', 'scene']);
  assert.equal(plan.maximum, 5); assert.equal(plan.omitted[1].file, f.files.swatches);
  assert.ok(!plan.entries.some(item => item.sourceFile === f.files.swatches));
  assert.equal(plan.entries[0].isolation, 'reviewed-face-region');
  assert.equal(plan.entries.find(item => item.facet === 'pose').crop, null);
});
test('prepared face images equal the original pixels in the reviewed region; the full pose is retained', async t => {
  const f = await fixture(t), plan = createReferenceInputPlan(f.profile, f.options);
  const prepared = await prepareReferenceInputs(plan, { directory: f.directory });
  for (const item of prepared.filter(item => item.crop)) {
    assert.ok((await sharp(item.file).raw().toBuffer()).equals(await sharp(item.sourceFile).extract(item.crop).raw().toBuffer()));
    assert.equal((await sharp(item.file).metadata()).height, 4);
    assert.equal(item.sha256, hash(fs.readFileSync(item.file)));
  }
  assert.equal(prepared.find(item => item.facet === 'pose').file, f.files.pose);
  assertReferenceInputsCurrent(plan, prepared);
});
test('excess requested facets stop before cache creation instead of dropping a pose, outfit or accessory', async t => {
  const f = await fixture(t);
  f.profile.variations.push({ use: 'outfit', file: f.files.outfit, tags: ['汉服'] });
  f.profile.variations.push({ use: 'accessory', file: f.files.accessory, tags: ['蝴蝶结'] });
  assert.throws(() => createReferenceInputPlan(f.profile, { ...f.options, outfitRequested: true }), { code: 'reference_limit_exceeded' });
  assert.equal(fs.existsSync(f.directory), false);
  assert.throws(() => createReferenceInputPlan(f.profile, { ...f.options, maximum: 99 }), RangeError);
});
test('outfit references require an outfit request; a nondefault style consumes its own slot', async t => {
  const f = await fixture(t);
  f.profile.variations.push({ use: 'outfit', file: f.files.outfit, tags: [] });
  assert.equal(createReferenceInputPlan(f.profile, f.options).entries.length, 4);
  f.profile.style = { id: 'ink-sketch' }; f.profile.styleReference = f.files.style;
  assert.equal(createReferenceInputPlan(f.profile, f.options).entries.length, 5);
  assert.throws(() => createReferenceInputPlan(f.profile, { ...f.options, outfitRequested: true }), { code: 'reference_limit_exceeded' });
});
test('a pose cannot be paired with an unreviewed facial crop or a stale crop source', async t => {
  const f = await fixture(t);
  f.registry.crops = f.registry.crops.filter(item => item.use !== 'expression'); f.save();
  assert.throws(() => createReferenceInputPlan(f.profile, f.options), { code: 'reference_role_conflict' });
  f.registry.crops[0].sha256 = '0'.repeat(64); f.save();
  assert.throws(() => createReferenceInputPlan(f.profile, f.options), { code: 'reference_review_invalid' });
});
test('source changes after planning invalidate even a previously unreviewed scene', async t => {
  const f = await fixture(t), plan = createReferenceInputPlan(f.profile, f.options);
  fs.appendFileSync(f.files.scene, 'changed');
  assert.throws(() => assertReferenceInputsCurrent(plan), { code: 'reference_review_invalid' });
  await assert.rejects(prepareReferenceInputs(plan, { directory: f.directory }), { code: 'reference_review_invalid' });
  assert.equal(fs.existsSync(f.directory), false);
});
test('a changed prepared crop is not accepted from cache or sent to the renderer', async t => {
  const f = await fixture(t), plan = createReferenceInputPlan(f.profile, f.options);
  const prepared = await prepareReferenceInputs(plan, { directory: f.directory });
  fs.appendFileSync(prepared[0].file, 'changed');
  assert.throws(() => assertReferenceInputsCurrent(plan, prepared), { code: 'reference_review_invalid' });
  await assert.rejects(prepareReferenceInputs(plan, { directory: f.directory }), { code: 'reference_review_invalid' });
});

test('outfit changes use reviewed headwear-free face and pose regions, and prioritize the garment', async t => {
  const f = await fixture(t);
  f.profile.variations.push({ use: 'outfit', file: f.files.outfit, tags: ['汉服'] });
  const plan = createReferenceInputPlan(f.profile, { ...f.options, outfitRequested: true });
  assert.deepEqual(plan.entries.map(item => item.facet), ['identity', 'outfit', 'pose', 'expression', 'scene']);
  for (const facet of ['identity', 'pose', 'expression']) assert.equal(plan.entries.find(item => item.facet === facet).cropUse, facet + '-outfit');
  f.registry.crops = f.registry.crops.filter(item => item.use !== 'identity-outfit'); f.save();
  assert.throws(() => createReferenceInputPlan(f.profile, { ...f.options, outfitRequested: true }), { code: 'reference_role_conflict' });
});

test('an explicit closed-mouth request keeps its requested expression reference', async t => {
  const f = await fixture(t);
  f.profile.materialRequestText = 'Q版鲸鱼娘闭嘴微笑';
  const plan = createReferenceInputPlan(f.profile, f.options);
  assert.ok(plan.entries.some(item => item.facet === 'expression'));
  assert.ok(!plan.omitted.some(item => item.file === f.files.expression));
});
