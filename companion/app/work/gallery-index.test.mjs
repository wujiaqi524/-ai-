import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { scanGallery, selectGallerySamples, describeGalleryBatch, runGalleryPilot, publishGalleryDescriptions, resolveGalleryDescriptions, applyGalleryReview } from '../gallery-index.mjs';
import { requestModel } from '../model-request.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const fields = { expression: ['开心'], actions: ['挥手'], scene: ['白色背景'], clothing: [], chatUses: ['打招呼'], uncertainties: [] };
const mock = async (messages, { onUsage }) => {
  const count = messages[0].content.filter(item => item.type === 'image_url').length;
  onUsage?.({ model: 'fixture', usage: { prompt_tokens: 100 * count, completion_tokens: 20 * count, total_tokens: 120 * count } });
  return JSON.stringify({ items: Array.from({ length: count }, (_, index) => ({ id: 'p' + index, description: '角色挥手', ...fields })) });
};

test('scan validates nested files, detects duplicates, and leaves originals intact', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-scan-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'category'));
  const bytes = await sharp({ create: { width: 30, height: 30, channels: 3, background: 'blue' } }).png().toBuffer();
  const padded = Buffer.concat([bytes, Buffer.alloc(9000)]);
  fs.writeFileSync(path.join(root, 'category', 'one.png'), padded);
  fs.writeFileSync(path.join(root, 'two.png'), padded);
  fs.writeFileSync(path.join(root, 'broken.jpg'), Buffer.alloc(9001));
  fs.writeFileSync(path.join(root, 'animated.gif'), 'fixture');
  const inventory = await scanGallery(root);
  assert.equal(inventory.counts.ready, 1); assert.equal(inventory.counts.duplicate, 1);
  assert.equal(inventory.counts.unreadable, 1); assert.equal(inventory.counts.unsupported, 1);
  assert.deepEqual(fs.readFileSync(path.join(root, 'two.png')), padded);
});

test('sample selection is deterministic, distinct and covers all available categories', () => {
  const records = Array.from({ length: 8 }, (_, category) => Array.from({ length: category === 7 ? 1 : 5 }, (_, index) =>
    ({ file: `${category}/${index}`, relativePath: `${category}/${index}`, category, status: 'ready' }))).flat();
  const samples = selectGallerySamples(records);
  assert.equal(samples.length, 20); assert.equal(new Set(samples.map(record => record.file)).size, 20);
  assert.equal(new Set(samples.map(record => record.category)).size, 8);
  assert.deepEqual(selectGallerySamples(records), samples);
});

test('pilot persists measured usage, updates the existing chooser catalog, and resumes without model calls', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-pilot-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const assets = path.join(root, 'assets'); fs.mkdirSync(assets);
  const bytes = await sharp({ create: { width: 30, height: 30, channels: 3, background: 'blue' } }).png().toBuffer();
  fs.writeFileSync(path.join(assets, 'one.png'), Buffer.concat([bytes, Buffer.alloc(9000)]));
  const options = { root: assets, output: path.join(root, 'output'), catalogFile: path.join(root, 'catalog.json'), model: mock, log() {} };
  const first = await runGalleryPilot(options);
  assert.equal(first.summary.completed, 1); assert.equal(first.summary.promptTokens, 100);
  assert.equal(fs.existsSync(options.catalogFile), false, 'unreviewed output is staged');
  publishGalleryDescriptions(Object.values(first.results), options.catalogFile);
  const catalog = JSON.parse(fs.readFileSync(options.catalogFile));
  assert.equal(Object.values(catalog)[0].description, '角色挥手');
  assert.deepEqual(Object.values(catalog)[0].chatUses, ['打招呼']);
  const resumed = await runGalleryPilot({ ...options, model: () => { throw Error('Model must not run twice'); } });
  assert.equal(resumed.summary.completed, 1); assert.equal(resumed.summary.apiCalls, 1);
  fs.appendFileSync(path.join(assets, 'one.png'), Buffer.from([1]));
  const changed = await runGalleryPilot(options);
  assert.equal(changed.summary.apiCalls, 2, 'only the changed image is recognized again');
  assert.equal(changed.summary.completed, 1);
  await assert.rejects(describeGalleryBatch([{ file: path.join(assets, 'one.png') }], { model: async () => '{"items":[]}' }), /Incomplete/);
});

test('the model helper reports API usage without changing its text return contract', async () => {
  const previous = process.env.DEEPSEEK_API_KEY; process.env.DEEPSEEK_API_KEY = 'fixture';
  const events = [];
  try {
    const result = await requestModel([{ role: 'user', content: 'fixture' }], { onUsage: info => events.push(info),
      fetchFn: async () => ({ ok: true, json: async () => ({ model: 'fixture', usage: { prompt_tokens: 23, completion_tokens: 4, total_tokens: 27 }, choices: [{ message: { content: ' result ' } }] }) }) });
    assert.equal(result, 'result'); assert.equal(events[0].usage.total_tokens, 27);
  } finally { if (previous === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous; }
});

test('full indexing reuses reviewed hashes, discovers new images, and publishes duplicate paths without extra recognition', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-full-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const assets = path.join(root, 'assets'); fs.mkdirSync(assets);
  const bytes = await sharp({ create: { width: 30, height: 30, channels: 3, background: 'blue' } }).png().toBuffer();
  for (let i = 0; i < 22; i++) fs.writeFileSync(path.join(assets, `${i}.png`), Buffer.concat([bytes, Buffer.alloc(9000), Buffer.from([i])]));
  fs.copyFileSync(path.join(assets, '0.png'), path.join(assets, 'duplicate.png'));
  const options = { root: assets, output: path.join(root, 'out'), model: mock, log() {}, all: true };
  const inventory = await scanGallery(assets);
  const seedRecord = (await describeGalleryBatch([inventory.records.find(record => record.status === 'ready')], { model: mock }))[0];
  seedRecord.description = '人工修正的描述'; seedRecord.reviewedAt = 'fixture';
  const result = await runGalleryPilot({ ...options, seed: { [seedRecord.sha256]: seedRecord } });
  assert.equal(result.summary.completed, 22); assert.equal(result.summary.measuredImages, 21);
  assert.equal(result.results[seedRecord.sha256].description, '人工修正的描述');
  const publishable = resolveGalleryDescriptions(inventory, result.results);
  assert.equal(publishable.length, 23);
  assert.equal(publishable.find(record => record.status === 'duplicate').description, '人工修正的描述');
  assert.throws(() => resolveGalleryDescriptions(inventory, {}), /incomplete/);
  fs.writeFileSync(path.join(assets, 'new.png'), Buffer.concat([bytes, Buffer.alloc(9000), Buffer.from([99])]));
  const next = await runGalleryPilot(options);
  assert.equal(next.summary.completed, 23); assert.equal(next.summary.measuredImages, 22);
});

test('reviews remain attached to image bytes after reorder or removal and reject numbered overrides', () => {
  const first = { sha256: 'a', description: 'original a', schemaVersion: 'gallery-description-v1' };
  const second = { sha256: 'b', description: 'original b', schemaVersion: 'gallery-description-v1' };
  const review = { reviewedAt: 'fixture', overridesByHash: { a: { description: 'reviewed a', chatUses: ['晚安'] } } };
  const reviewed = applyGalleryReview({ b: second, a: first }, review);
  assert.equal(reviewed.a.description, 'reviewed a'); assert.equal(reviewed.b.description, 'original b');
  assert.equal(first.description, 'original a', 'raw output preserved');
  const inventory = { records: [{ sha256: 'b', status: 'ready' }] };
  assert.equal(resolveGalleryDescriptions(inventory, reviewed)[0].description, 'original b');
  assert.throws(() => applyGalleryReview({ a: first }, { overrides: { 1: { description: 'wrong image' } } }), /hashes/);
  assert.throws(() => applyGalleryReview({ a: first }, { overridesByHash: { missing: {} } }), /Unknown/);
  assert.throws(() => applyGalleryReview({ a: first }, { overridesByHash: { a: { file: 'wrong-path' } } }), /Invalid/);
});
