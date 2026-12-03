import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { createGalleryFactsReader, galleryFactsContext, galleryCountReply, isGalleryInventoryQuery, reviewGalleryReply } from '../gallery-context.mjs';
import { resolveImageIntent } from '../image-intent.mjs';
import { finalizeReply } from '../reply-review.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const facts = { state: 'available', total: 355, understood: 355, checkedAt: 1000 };
const health = total => ({ ok: true, portraits: total, imageUnderstanding: { understood: total, total }, secret: 'DO_NOT_COPY' });

test('live health totals are sanitized, shared between concurrent callers and refreshed after expiry', async () => {
  let now = 1000, total = 355, calls = 0;
  const read = createGalleryFactsReader({ now: () => now, fetchFn: async url => {
    assert.equal(new URL(url).pathname, '/health'); calls++;
    return { ok: true, json: async () => health(total) };
  } });
  const results = await Promise.all([read(), read()]);
  assert.equal(calls, 1); assert.deepEqual(results[0], facts);
  results[0].total = 0; assert.equal((await read()).total, 355);
  total = 356; now += 5001;
  assert.equal((await read()).total, 356); assert.equal(calls, 2);
  assert.doesNotMatch(JSON.stringify(await read()), /DO_NOT_COPY/);
});

test('health failure and inconsistent counts remain unknown rather than becoming an empty gallery', async () => {
  for (const body of [{ ok: false }, { ...health(355), imageUnderstanding: { total: 355, understood: 400 } }, { ...health(355), imageUnderstanding: { total: 3, understood: 3 } }]) {
    const read = createGalleryFactsReader({ fetchFn: async () => ({ ok: true, json: async () => body }) });
    const result = await read();
    assert.equal(result.state, 'unavailable'); assert.equal(result.total, null);
    assert.doesNotMatch(galleryCountReply(result), /0张/);
  }
});

test('a hung response body has a deadline and cannot block ordinary chat', { timeout: 1500 }, async () => {
  let signal;
  const read = createGalleryFactsReader({ timeout: 20, fetchFn: async (_, options) => {
    signal = options.signal; return { ok: true, json: () => new Promise(() => {}) };
  } });
  assert.equal((await read()).state, 'unavailable'); assert.equal(signal.aborted, true);
});

test('count questions and corrections never dispatch images or invoke the intent model', async () => {
  for (const text of ['图库有多少照片', '你有几张图片', '图库有很多啊', '图库不止这几张', '图库总共多少张']) {
    assert.equal(isGalleryInventoryQuery(text), true, text);
    const result = await resolveImageIntent(text, [], { model: () => { throw Error('Inventory must not call semantic dispatch'); } });
    assert.equal(result.photo, false); assert.equal(result.generate, false);
  }
  assert.equal(isGalleryInventoryQuery('你猜我有多少照片'), false);
  assert.equal(isGalleryInventoryQuery('图库有多少张？给我发一张'), false);
  assert.equal((await resolveImageIntent('发图库里面的')).photo, true);
});

test('inventory replies use actual counts, and a real empty gallery stays distinguishable', async () => {
  const result = await finalizeReply('我不太清楚有几张', { user: '图库多少张', galleryFacts: facts }, () => { throw Error('No rewrite required'); });
  assert.equal(result.text, '图库目前有355张可用图片。');
  assert.equal(galleryCountReply({ ...facts, total: 0, understood: 0 }), '图库目前有0张可用图片。');
  assert.match(galleryFactsContext(facts), /最近几次发图记录不是整个图库/);
  assert.match(galleryFactsContext(facts), /不证明某个场景一定存在/);
});

test('made-up small totals and the actual shortage excuse are corrected without inventing a task', async () => {
  for (const text of ['图库只有3张图片', '翻了下图库，最近能发的好像就这几张', '图库一共有20张照片']) {
    assert.ok(reviewGalleryReply(text, facts).length, text);
    const result = await finalizeReply(text, { user: '这个发过了', galleryFacts: facts }, () => { throw Error('No model'); });
    assert.equal(result.text, '图库目前有355张可用图片。');
  }
  assert.deepEqual(reviewGalleryReply('图库一共有355张图片', facts), []);
  assert.ok(reviewGalleryReply('图库有355张图片', { state: 'unavailable' }).length);
});

test('the installed review passes measured gallery facts into the actual answer', async () => {
  const source = fs.readFileSync(new URL('../../dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('            const reviewed = await finalizeReply(preview, {');
  const end = source.indexOf('            if (reviewed.revised)', start);
  assert.ok(start > 0 && end > start);
  let observed;
  const context = {
    endReview: () => {}, finalizeReply, preview: '图库只有几张', text: '图库有多少张', responseInput: '图库有多少张', hist: [], galleryFacts: facts,
    imageState: null, getImageState: () => null, qzoneFacts: {}, replyContext: '', imageCapabilities: null, repair: () => { throw Error('No model'); },
    timing: { reviewResult: value => { observed = value; } },
  };
  const block = '(async () => {' + source.slice(start, end) + 'return reviewed;})()';
  const result = await vm.runInNewContext(block, context);
  assert.equal(result.text, '图库目前有355张可用图片。');
  assert.equal(observed.finalChars, [...result.text].length);
  assert.ok(observed.reasons.includes('gallery-inventory-answer'));
  const failedObservation = await vm.runInNewContext(block, { ...context, timing: { reviewResult() { throw Error('PRIVATE_METRIC_ERROR'); } } });
  assert.equal(failedObservation.text, result.text);
});
