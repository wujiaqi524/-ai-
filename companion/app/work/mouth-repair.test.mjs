import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { locateMouthRegion, repairMouth } from '../mouth-repair.mjs';

globalThis.fetch = () => { throw Error('No network in mouth repair tests'); };
const proposed = { singleCharacter: true, mouthVisible: true, confidence: 0.96,
  face: { left: 0.25, top: 0.2, width: 0.5, height: 0.4 }, mouth: { left: 0.42, top: 0.46, width: 0.12, height: 0.05 } };
async function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mouth-repair-test-'));
  t.after(() => {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const source = path.join(directory, 'source.png');
  await sharp({ create: { width: 512, height: 512, channels: 4, background: '#304060' } }).png().toFile(source);
  const sourceHash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
  const region = { sourceHash, width: 512, height: 512, rect: { left: 216, top: 220, width: 48, height: 36 }, method: 'explicit-reviewed-region' };
  return { source, expressionReference: source, region, workRoot: path.join(directory, 'nested/repairs'),
    verificationOptions: { scene: 'Whale girl waving beside a stream, closed-mouth smile.', referencePlan: { variations: [{ use: 'expression', file: source }] } } };
}
const fakeRender = async ({ file }) => sharp({ create: { width: 512, height: 512, channels: 4, background: '#506080' } }).png().toFile(file);
const passed = { passed: true, localEditMatch: true, localEditBoundaryOk: true };

test('mouth localization binds normalized coordinates to the exact image bytes', async t => {
  const options = await fixture(t), controller = new AbortController();
  const region = await locateMouthRegion(options.source, { signal: controller.signal, model: async (messages, args) => {
    assert.equal(args.signal, controller.signal);
    assert.equal(messages[0].content[1].type, 'image_url');
    return JSON.stringify(proposed);
  } });
  assert.equal(region.sourceHash, options.region.sourceHash);
  assert.deepEqual(region.rect, { left: 215, top: 235, width: 62, height: 27 });
  assert.equal(region.method, 'model-localization');
  assert.equal(region.reviewed, false);
});

test('uncertain, multiple-character, eye-overlapping and oversized locations are rejected', async t => {
  const { source } = await fixture(t);
  for (const result of [null, { ...proposed, confidence: 0.89 }, { ...proposed, confidence: '0.99' },
    { ...proposed, singleCharacter: false }, { ...proposed, mouthVisible: false },
    { ...proposed, mouth: { ...proposed.mouth, top: 0.25 } },
    { ...proposed, mouth: { left: 0.25, top: 0.4, width: 0.5, height: 0.2 } }]) {
    await assert.rejects(locateMouthRegion(source, { model: async () => JSON.stringify(result) }), error => /^mouth_region_/u.test(error.code));
  }
});

test('face-crop localization maps crop-relative mouth coordinates back to original pixels', async t => {
  const { source } = await fixture(t);
  const first = { singleCharacter: true, faceVisible: true, confidence: 0.97, face: proposed.face };
  let calls = 0, firstImage;
  const region = await locateMouthRegion(source, { strategy: 'face-crop', model: async messages => {
    const input = messages[0].content[1].image_url.url;
    if (++calls === 1) { firstImage = input; return JSON.stringify(first); }
    assert.notEqual(input, firstImage, 'the second model call must see the enlarged crop');
    assert.ok(messages[0].content[0].text.includes('绝不是原图坐标'));
    return JSON.stringify({ mouthVisible: true, confidence: 0.95, mouth: { left: 0.43, top: 0.62, width: 0.1, height: 0.06 } });
  } });
  assert.equal(calls, 2);
  assert.deepEqual(region.faceRect, { left: 128, top: 102, width: 256, height: 206 });
  assert.deepEqual(region.cropRect, { left: 89, top: 71, width: 334, height: 268 });
  assert.deepEqual(region.rect, { left: 225, top: 230, width: 49, height: 31 });
  assert.equal(region.strategy, 'face-crop');
  assert.equal(region.reviewed, false, 'zooming does not replace visual review');
});

test('cancellation after face localization prevents the second model request', async t => {
  const { source } = await fixture(t), controller = new AbortController();
  let calls = 0;
  await assert.rejects(locateMouthRegion(source, { strategy: 'face-crop', signal: controller.signal, model: async () => {
    calls++; controller.abort();
    return JSON.stringify({ singleCharacter: true, faceVisible: true, confidence: 0.97, face: proposed.face });
  } }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('face-color returns an unreviewed candidate from pixels using one face model call', async t => {
  const options = await fixture(t);
  const mark = await sharp({ create: { width: 24, height: 8, channels: 4, background: '#e66e82' } }).png().toBuffer();
  const input = fs.readFileSync(options.source);
  fs.writeFileSync(options.source, await sharp(input).composite([{ input: mark, left: 225, top: 231 }]).png().toBuffer());
  let calls = 0;
  const region = await locateMouthRegion(options.source, { strategy: 'face-color', model: async () => {
    calls++;
    return JSON.stringify({ singleCharacter: true, faceVisible: true, confidence: 0.98,
      face: { left: 0.32, top: 0.25, width: 0.3, height: 0.3 } });
  } });
  assert.equal(calls, 1);
  assert.equal(region.strategy, 'face-color');
  assert.equal(region.reviewed, false);
  assert.ok(region.rect.left <= 225 && region.rect.top <= 231);
  assert.ok(region.rect.left + region.rect.width >= 249 && region.rect.top + region.rect.height >= 239);
});

test('face-crop rejects uncertain faces and crop proposals which cover the eyes', async t => {
  const { source } = await fixture(t);
  await assert.rejects(locateMouthRegion(source, { strategy: 'face-crop', model: async () => JSON.stringify({
    singleCharacter: true, faceVisible: true, confidence: 0.7, face: proposed.face,
  }) }), { code: 'mouth_region_uncertain' });
  let calls = 0;
  await assert.rejects(locateMouthRegion(source, { strategy: 'face-crop', model: async () => JSON.stringify(++calls === 1
    ? { singleCharacter: true, faceVisible: true, confidence: 0.97, face: proposed.face }
    : { mouthVisible: true, confidence: 0.98, mouth: { left: 0.43, top: 0.1, width: 0.1, height: 0.1 } }) }), { code: 'mouth_region_invalid' });
});

test('repair uses a snapshot, preserves outside pixels, and requires full final verification', async t => {
  const options = await fixture(t);
  let verified = false;
  const result = await repairMouth(options, { render: async args => {
    assert.ok(args.args.includes('--mask'));
    const snapshot = args.args[args.args.indexOf('-i') + 1];
    assert.notEqual(snapshot, options.source);
    assert.deepEqual(fs.readFileSync(snapshot), fs.readFileSync(options.source));
    await fakeRender(args);
  }, verify: async (file, args) => {
    assert.equal(args.character, true);
    assert.equal(args.scene, options.verificationOptions.scene);
    assert.deepEqual(args.localEdit.rect, options.region.rect);
    assert.notEqual(file, options.source);
    verified = true;
    return passed;
  } });
  assert.equal(verified, true);
  assert.equal(result.state, 'ready');
  assert.equal(result.difference.outsideChangedPixels, 0);
  assert.ok(result.difference.insideChangedPixels > 0);
  assert.ok(path.resolve(result.file).startsWith(path.resolve(options.workRoot) + path.sep));
});

test('a region for different image bytes never starts a render', async t => {
  const options = await fixture(t);
  options.region.sourceHash = '0'.repeat(64);
  await assert.rejects(repairMouth(options, { render: () => { throw Error('must not render'); } }), { code: 'mouth_source_changed' });
});

test('high model confidence is not a substitute for reviewing the proposed region', async t => {
  const options = await fixture(t);
  for (const method of ['model-localization', undefined, 'unknown']) {
    options.region = { ...options.region, method, confidence: 0.99, reviewed: false };
    await assert.rejects(repairMouth(options, { render: () => { throw Error('must not render unreviewed coordinates'); } }), { code: 'mouth_region_review_required' });
  }
});

test('mouth repair cannot skip full artwork review or local boundary checks', async t => {
  const options = await fixture(t);
  for (const verdict of [{ ...passed, passed: false, failedChecks: ['handsOk'] }, { passed: true }, { ...passed, localEditBoundaryOk: false }]) {
    await assert.rejects(repairMouth(options, { render: fakeRender, verify: async () => verdict }), { code: 'artwork_validation_failed' });
  }
});

test('cancellation after rendering prevents verification and success', async t => {
  const options = await fixture(t), controller = new AbortController();
  await assert.rejects(repairMouth({ ...options, signal: controller.signal }, { render: async args => {
    await fakeRender(args); controller.abort();
  }, verify: () => { throw Error('cancelled repair must not reach verifier'); } }), { name: 'AbortError' });
});

test('changed source during rendering and missing verification context cannot be accepted', async t => {
  const options = await fixture(t);
  await assert.rejects(repairMouth({ ...options, verificationOptions: {} }), { code: 'mouth_verification_context_required' });
  await assert.rejects(repairMouth(options, { render: async args => {
    await fakeRender(args); fs.appendFileSync(options.source, 'source changed');
  }, verify: async () => passed }), { code: 'mouth_source_changed' });
});
