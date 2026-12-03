import test from 'node:test';
import assert from 'node:assert/strict';
import { imageCoverageCases } from './image-coverage-cases.mjs';
import { isCharacterArt, selectCommunityReference, hasExplicitOutfitRequest } from '../character-art.mjs';

test('coverage style requests actually select each declared style instead of falling back silently', () => {
  const styles = Object.entries(imageCoverageCases).filter(([id]) => id.startsWith('style-'));
  assert.equal(styles.length, 7);
  for (const [id, item] of styles) {
    const plan = selectCommunityReference(item.request);
    assert.equal(plan.form, 'chibi', id);
    assert.equal(plan.style.id, id.slice('style-'.length), id);
    assert.deepEqual(plan.missingFacets, [], id);
    assert.ok(plan.variations.find(reference => reference.use === 'pose')?.asset.endsWith('HY-idle-frame0.png'), id);
  }
});

test('coverage routes match normal automatic routing, seeds are unique, and animal scope stays excluded', () => {
  const entries = Object.entries(imageCoverageCases);
  assert.equal(entries.length, 14);
  assert.equal(new Set(entries.map(([, item]) => item.seed)).size, entries.length);
  assert.ok(!Object.hasOwn(imageCoverageCases, 'noncharacter-animal'));
  for (const [id, item] of entries) {
    assert.equal(isCharacterArt(item.request), item.character, id);
    assert.ok(Number.isInteger(item.seed) && item.seed >= 0 && item.seed <= 2147483647, id);
  }
  assert.deepEqual(entries.filter(([, item]) => !item.character).map(([id]) => id).sort(), ['noncharacter-landscape', 'noncharacter-still-life']);
});

test('each clothing coverage request activates outfit replacement with a matching local reference', () => {
  const entries = Object.entries(imageCoverageCases).filter(([id]) => id.startsWith('outfit-'));
  assert.equal(entries.length, 5);
  for (const [id, item] of entries) {
    assert.equal(hasExplicitOutfitRequest(item.request), true, id);
    const plan = selectCommunityReference(item.request);
    assert.deepEqual(plan.missingFacets, [], id);
    assert.ok(plan.variations.find(reference => reference.use === 'pose')?.asset.endsWith('HY-idle-frame0.png'), id);
    assert.ok(plan.variations.some(reference => reference.use === 'outfit'), id);
  }
});
