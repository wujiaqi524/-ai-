import test from 'node:test';
import assert from 'node:assert/strict';
import { localEditMask, blendLocalEdit, localEditDifference } from './local-edit-pixels.mjs';

const geometry = { width: 8, height: 8, channels: 4, rect: { left: 2, top: 2, width: 4, height: 4 } };
test('mask marks precisely the selected rectangle', () => {
  const mask = localEditMask(8, 8, geometry.rect);
  assert.equal(mask.filter(value => value === 255).length, 16);
  assert.equal(mask[2 * 8 + 2], 255);
  assert.equal(mask[2 * 8 + 1], 0);
  assert.equal(mask[6 * 8 + 2], 0);
});
test('local composition preserves every pixel outside the rectangle even if the renderer changes the whole image', () => {
  const original = Buffer.alloc(8 * 8 * 4, 10), edited = Buffer.alloc(original.length, 200);
  const result = blendLocalEdit(original, edited, { ...geometry, feather: 1 });
  assert.deepEqual(localEditDifference(original, edited, geometry), { insideChangedPixels: 16, outsideChangedPixels: 48, maxOutsideChannelDelta: 190 });
  assert.deepEqual(localEditDifference(original, result, geometry), { insideChangedPixels: 4, outsideChangedPixels: 0, maxOutsideChannelDelta: 0 });
  assert.equal(result[(3 * 8 + 3) * 4], 200);
  assert.equal(result[(2 * 8 + 2) * 4], 10);
  assert.equal(original[(3 * 8 + 3) * 4], 10, 'original must remain untouched');
});
test('invalid dimensions, pixels and rectangle are rejected instead of editing the wrong region', () => {
  assert.throws(() => localEditMask(8, 8, { left: 7, top: 0, width: 2, height: 2 }), /outside image/u);
  assert.throws(() => localEditMask(-1, 8, geometry.rect), /dimensions/u);
  assert.throws(() => blendLocalEdit(Buffer.alloc(2), Buffer.alloc(2), geometry), /pixel sizes/u);
  assert.throws(() => blendLocalEdit(Buffer.alloc(256), Buffer.alloc(256), { ...geometry, feather: 2 }), /feather/u);
});
