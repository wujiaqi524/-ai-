import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { selectCommunityReference, hasExplicitOutfitRequest, requiresArmsDownPose } from '../character-art.mjs';

test('school clothing never matches unrelated long dresses through generic usage tags', () => {
  for (const request of ['Q版鲸鱼娘穿校服', 'Q版鲸鱼娘穿学生制服', 'Q版鲸鱼娘穿水手服']) {
    const plan = selectCommunityReference(request);
    assert.ok(plan.missingFacets.includes('outfit'));
    assert.equal(plan.variations.some(v => v.use === 'outfit'), false);
  }
});

test('sakura outfits cannot be satisfied by generic clothing references', () => {
  const plan = selectCommunityReference('Q版鲸鱼娘穿樱花主题服饰');
  assert.ok(plan.missingFacets.includes('outfit'));
});

test('specific available outfits retain their own material selection', () => {
  for (const [request, tag] of [['Q版鲸鱼娘穿汉服', '汉服'], ['Q版鲸鱼娘穿职业装', '职业套装'], ['Q版鲸鱼娘穿运动服', '运动服'], ['Q版鲸鱼娘穿蕾丝裙', '蕾丝裙']]) {
    const plan = selectCommunityReference(request);
    assert.equal(plan.missingFacets.includes('outfit'), false);
    assert.ok(plan.variations.some(v => v.use === 'outfit' && v.tags.includes(tag)));
  }
});

test('sports skirt requests cannot select the reviewed shorts reference', () => {
  for (const request of ['Q版鲸鱼娘穿运动裙', '运动服：运动背心与运动裙，不穿短裤', 'Q版鲸鱼娘穿网球裙', 'sportswear with a sports skirt', 'an athletic skirt, no shorts']) {
    const plan = selectCommunityReference(request);
    assert.ok(plan.missingFacets.includes('outfit'), request);
    assert.equal(plan.variations.some(v => v.use === 'outfit'), false, request);
  }
});

test('generic sportswear and explicit sports shorts retain a reviewed matching outfit', () => {
  for (const request of ['Q版鲸鱼娘穿运动服', 'Q版鲸鱼娘穿运动短裤', 'sports shorts', 'athletic shorts']) {
    const plan = selectCommunityReference(request);
    assert.equal(plan.missingFacets.includes('outfit'), false, request);
    const outfit = plan.variations.find(v => v.use === 'outfit');
    assert.equal(outfit?.garmentReview?.kind, 'shorts', request);
    assert.ok(outfit.tags.includes('运动短裤'));
    assert.ok(hasExplicitOutfitRequest(request), request);
  }
});

test('negative garment requirements exclude shorts without demanding a forbidden skirt', () => {
  for (const request of ['运动服，不穿短裤', '运动服，不要运动短裤', 'sportswear without shorts']) {
    const plan = selectCommunityReference(request);
    assert.ok(plan.missingFacets.includes('outfit'), request);
    assert.equal(plan.variations.some(v => v.use === 'outfit'), false, request);
  }
  for (const request of ['运动服，不要运动裙', 'sportswear, no sports skirt']) {
    const plan = selectCommunityReference(request);
    assert.equal(plan.missingFacets.includes('outfit'), false, request);
    assert.equal(plan.variations.find(v => v.use === 'outfit')?.garmentReview?.kind, 'shorts');
  }
});

async function isolatedReferences(t, editManifest) {
  const app = path.resolve(import.meta.dirname, '..');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'outfit-review-test-'));
  t.after(() => {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const originalIndex = path.join(app, 'image-engine/references/90_管理/community/community-assets.json');
  const index = path.join(directory, 'references/90_管理/community/community-assets.json');
  const manifest = JSON.parse(fs.readFileSync(originalIndex));
  // Negative fixtures must remain negative as the production library gains qualified poses.
  manifest.assets = manifest.assets.filter(asset => asset.poseReview?.kind !== 'arms-down');
  for (const asset of manifest.assets) asset.file = path.resolve(path.dirname(originalIndex), asset.file);
  for (const form of Object.keys(manifest.identityAnchors)) manifest.identityAnchors[form] = manifest.identityAnchors[form].map(file => path.resolve(path.dirname(originalIndex), file));
  for (const style of manifest.renderStyles.options) {
    if (style.file) style.file = path.resolve(path.dirname(originalIndex), style.file);
    if (style.files) for (const form of Object.keys(style.files)) if (style.files[form]) style.files[form] = path.resolve(path.dirname(originalIndex), style.files[form]);
  }
  editManifest(manifest, directory);
  fs.mkdirSync(path.dirname(index), { recursive: true });
  fs.writeFileSync(index, JSON.stringify(manifest));
  let source = fs.readFileSync(path.join(app, 'character-art.mjs'), 'utf8');
  source = source.replace("const ROOT = 'E:/NimuQDock-dsh/companion/app/image-engine';", `const ROOT = ${JSON.stringify(directory)};`);
  for (const [specifier, file] of [['../dsh-app/node_modules/sharp/dist/index.mjs', '../dsh-app/node_modules/sharp/dist/index.mjs'], ['./model-request.mjs', 'model-request.mjs'], ['./image-timeouts.mjs', 'image-timeouts.mjs']]) {
    source = source.replaceAll(`'${specifier}'`, JSON.stringify(pathToFileURL(path.resolve(app, file)).href));
  }
  const moduleFile = path.join(directory, 'character-art.mjs');
  fs.writeFileSync(moduleFile, source);
  return import(pathToFileURL(moduleFile).href);
}

test('a stale garment review cannot authorize explicit sports shorts', async t => {
  const isolated = await isolatedReferences(t, manifest => {
    manifest.assets.find(asset => asset.garmentReview).garmentReview.sha256 = '0'.repeat(64);
  });
  const plan = isolated.selectCommunityReference('Q版鲸鱼娘穿运动短裤');
  assert.ok(plan.missingFacets.includes('outfit'));
  assert.equal(plan.variations.some(item => item.use === 'outfit'), false);
});

test('explicit arms-down poses cannot borrow a generic standing or expression reference', async t => {
  const isolated = await isolatedReferences(t, () => {});
  for (const request of ['Q版鲸鱼娘全身站姿，双臂自然垂下，微笑', 'Q版自然站姿', '双手自然放在身体两侧',
    'both arms hang relaxed at her sides', 'arms at sides', 'relaxed standing',
    '不要挥手而是双臂自然垂下', 'no waving but arms at sides']) {
    assert.equal(requiresArmsDownPose(request), true, request);
    const plan = isolated.selectCommunityReference(request);
    assert.ok(plan.missingFacets.includes('pose'), request);
    assert.equal(plan.variations.some(item => item.use === 'pose'), false, request);
  }
});

test('the qualified complete idle frame supplies the production arms-down pose without a wave', () => {
  const plan = selectCommunityReference('Q版鲸鱼娘全身站姿，双臂自然垂下，微笑');
  assert.deepEqual(plan.missingFacets, []);
  const poses = plan.variations.filter(item => item.use === 'pose');
  assert.equal(poses.length, 1);
  assert.ok(poses[0].asset.endsWith('HY-idle-frame0.png'));
  assert.ok(poses[0].tags.includes('双臂自然垂下'));
  assert.ok(!poses[0].tags.includes('挥手'));
});

test('negated neutral poses, single resting hands and unrelated history do not activate arms-down matching', () => {
  for (const request of ['不要自然站姿，挥手', '不要双臂自然垂下，双手叉腰', 'avoid relaxed standing, wave',
    '挥手，另一只手自然垂下', 'one hand waves, the other arm rests down', 'Q版全身站姿',
    JSON.stringify({ request: 'Q版挥手', recentConversation: '双臂自然垂下' })]) {
    assert.equal(requiresArmsDownPose(request), false, request);
    assert.equal(selectCommunityReference(request).missingFacets.includes('pose'), false, request);
  }
});

test('a reviewed arms-down asset can satisfy the pose and its changed bytes invalidate the review', async t => {
  let reviewedFile;
  const isolated = await isolatedReferences(t, (manifest, directory) => {
    reviewedFile = path.join(directory, 'reviewed-pose.png');
    fs.writeFileSync(reviewedFile, 'offline fixture; selection only, never rendered');
    manifest.assets.push({ file: reviewedFile, category: 'poses/chibi', form: 'chibi',
      tags: ['Q版', '站姿', '双臂自然垂下'],
      poseReview: { kind: 'arms-down', sha256: crypto.createHash('sha256').update(fs.readFileSync(reviewedFile)).digest('hex') } });
  });
  const request = 'Q版全身站姿，双臂自然垂下';
  const plan = isolated.selectCommunityReference(request);
  assert.deepEqual(plan.missingFacets, []);
  assert.equal(plan.variations.find(item => item.use === 'pose')?.file, reviewedFile);
  fs.appendFileSync(reviewedFile, 'changed');
  const changed = isolated.selectCommunityReference(request);
  assert.ok(changed.missingFacets.includes('pose'));
  assert.equal(changed.variations.some(item => item.use === 'pose'), false);
});

test('a neutral tag without a valid review cannot authorize an arms-down reference', async t => {
  for (const poseReview of [undefined, { kind: 'arms-down', sha256: 'invalid' }, { kind: 'wave', sha256: '0'.repeat(64) }]) {
    const isolated = await isolatedReferences(t, manifest => {
      const asset = manifest.assets.find(item => item.tags.includes('站姿'));
      asset.tags.push('双臂自然垂下');
      asset.poseReview = poseReview;
    });
    assert.ok(isolated.selectCommunityReference('双臂自然垂下').missingFacets.includes('pose'));
  }
});
