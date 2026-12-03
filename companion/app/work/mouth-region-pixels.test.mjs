import test from 'node:test';
import assert from 'node:assert/strict';
import { findOpenMouthRegion } from '../mouth-region-pixels.mjs';

const geometry = { width: 96, height: 96, channels: 3,
  faceRect: { left: 20, top: 15, width: 56, height: 64 }, cropRect: { left: 12, top: 5, width: 72, height: 86 } };
function fixture(components) {
  const data = Buffer.alloc(96 * 96 * 3, 220);
  for (const { left, top, width, height } of components) for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) {
    const i = (y * 96 + x) * 3; data[i] = 230; data[i + 1] = 110; data[i + 2] = 130;
  }
  return data;
}
test('open-mouth component is distinguished from a vertically shaped collar patch', () => {
  const mouth = { left: 43, top: 58, width: 15, height: 5 };
  const rect = findOpenMouthRegion(fixture([mouth, { left: 35, top: 67, width: 26, height: 11 }]), geometry);
  assert.ok(rect.left <= mouth.left && rect.top <= mouth.top);
  assert.ok(rect.left + rect.width >= mouth.left + mouth.width && rect.top + rect.height >= mouth.top + mouth.height);
  assert.ok(rect.top >= geometry.faceRect.top + geometry.faceRect.height * 0.45);
});
test('no red/pink mouth and multiple plausible mouths remain unresolved', () => {
  for (const components of [[], [{ left: 30, top: 50, width: 15, height: 5 }, { left: 50, top: 65, width: 15, height: 5 }]]) {
    assert.throws(() => findOpenMouthRegion(fixture(components), geometry), { code: 'mouth_region_uncertain' });
  }
});
test('red regions in the eyes and transparent pixels cannot become mouth candidates', () => {
  assert.throws(() => findOpenMouthRegion(fixture([{ left: 43, top: 25, width: 15, height: 5 }]), geometry), { code: 'mouth_region_uncertain' });
  const transparent = Buffer.alloc(96 * 96 * 4);
  for (let i = 0; i < transparent.length; i += 4) { transparent[i] = 230; transparent[i + 1] = 110; transparent[i + 2] = 130; }
  assert.throws(() => findOpenMouthRegion(transparent, { ...geometry, channels: 4 }), { code: 'mouth_region_uncertain' });
});
