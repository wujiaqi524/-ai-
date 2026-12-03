import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shortlistPortraits, portraitChoice, galleryQuery } from '../gallery-search.mjs';
import { choosePortrait, NoSuitableImageError } from '../image-catalog.mjs';
globalThis.fetch = () => { throw Error('Live network forbidden'); };

test('synonyms find scene matches and current request outweighs old conversation', () => {
  const catalog = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`${i}`, {
    description: i === 79 ? '少女躺在被窝里闭眼趴睡' : i === 78 ? '少女抱着游戏手柄' : '少女微笑站立',
    chatUses: i === 79 ? ['晚安'] : i === 78 ? ['打游戏'] : ['问候'], scene: ['房间'],
  }]));
  const files = Object.keys(catalog);
  assert.equal(shortlistPortraits('我困了，来张图', files, catalog)[0], '79');
  assert.equal(shortlistPortraits('开黑吗', files, catalog)[0], '78');
  const contextual = JSON.stringify({ request: '我要睡了发张晚安图', recentConversation: [{ text: '游戏手柄游戏联机' }], lastSentImage: '游戏' });
  assert.equal(shortlistPortraits(contextual, files, catalog)[0], '79');
  assert.equal(galleryQuery(contextual).primary, '我要睡了发张晚安图');
});

test('generic and unknown requests keep bounded diverse alternatives and deduplicate hashes', () => {
  const catalog = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${i}`, { description: '角色图片', scene: ['场景' + i % 6], sha256: 'hash' + i }]));
  catalog.duplicate = { ...catalog[0] };
  const selected = shortlistPortraits('来张图', Object.keys(catalog), catalog);
  assert.equal(selected.length, 24);
  assert.equal(new Set(selected.slice(0, 6).map(file => catalog[file].scene[0])).size, 6);
  assert.equal(new Set(selected.map(file => catalog[file].sha256)).size, 24);
  assert.equal(shortlistPortraits('完全没有的东西', Object.keys(catalog), catalog).length, 24);
  assert.deepEqual(shortlistPortraits('晚安', [], {}), []);
  assert.deepEqual(shortlistPortraits('晚安', ['broken'], { broken: {} }), []);
});

test('negated themes cannot crowd out the requested image, including in fallback candidates', () => {
  const catalog = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [String(i), {
    description: i < 30 ? '少女抱着游戏手柄正在联机打游戏' : i === 49 ? '少女躺在被窝里闭眼趴睡' : '少女微笑站立',
    chatUses: i < 30 ? ['游戏', '手柄', '联机', '打游戏'] : i === 49 ? ['晚安'] : ['问候'], scene: ['房间'],
  }]));
  const files = Object.keys(catalog);
  for (const request of ['不要游戏手柄联机开黑，给我晚安图', '不要游戏图要晚安图', '别发游戏图，来张晚安图', '不想看游戏，给我晚安',
    JSON.stringify({ request: '不要游戏，给我晚安图', recentConversation: ['游戏手柄联机开黑'] })]) {
    const selected = shortlistPortraits(request, files, catalog);
    assert.equal(selected[0], '49', String(request));
    assert.ok(selected.every(id => Number(id) >= 30), String(request));
  }
  assert.deepEqual(shortlistPortraits('不要游戏图', files.slice(0, 30), catalog), []);
  assert.equal(shortlistPortraits('给我游戏图', files, catalog).length, 24);
});

test('theme exclusions keep related but distinct subjects and positive clauses', () => {
  const catalog = {
    beach: { description: '少女站在沙滩上', scene: ['海边'] },
    travel: { description: '少女背着背包旅行', scene: ['山间旅行'] },
    night: { description: '少女躺在被窝里', chatUses: ['晚安'] },
  };
  assert.deepEqual(shortlistPortraits('不要海边，换成旅行图', ['beach', 'travel'], catalog), ['travel']);
  assert.deepEqual(shortlistPortraits('不要游戏、晚安图', ['night'], catalog), []);
  assert.equal(shortlistPortraits('我要晚安图，不要游戏', Object.keys(catalog), catalog)[0], 'night');
});

test('chooser preserves exclusion, receipts contract, null rejection and cancellation signal with bounded input', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portrait-search-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const catalogFile = path.join(root, 'catalog.json'), catalog = {}, files = [];
  for (let i = 0; i < 50; i++) {
    const file = path.join(root, `${i}.png`); fs.writeFileSync(file, 'fixture'); files.push(file);
    const stat = fs.statSync(file);
    catalog[file] = { stamp: `${stat.size}:${stat.mtimeMs}`, description: `角色${i}闭眼躺在被窝里`, chatUses: ['晚安'], uncertainties: ['衣服看不清'] };
  }
  fs.writeFileSync(catalogFile, JSON.stringify(catalog));
  const controller = new AbortController(); let calls = 0;
  const result = await choosePortrait('不要游戏图，要晚安图', files, { previous: [files[0]], allowReuse: false, catalogFile, signal: controller.signal,
    model: async (messages, options) => {
      calls++; assert.equal(options.signal, controller.signal);
      const payload = JSON.parse(messages[1].content);
      assert.ok(payload.choices.length <= 24); assert.ok(!payload.choices.some(choice => choice.description === catalog[files[0]].description));
      assert.equal(payload.request, '不要游戏图，要晚安图');
      assert.deepEqual(payload.choices[0].uncertainties, ['衣服看不清']);
      return JSON.stringify({ id: payload.choices[0].id });
    } });
  assert.equal(calls, 1); assert.ok(files.includes(result.file)); assert.equal(result.description, catalog[result.file].description);
  await assert.rejects(choosePortrait('不存在的图', files, { catalogFile, model: async () => '{"id":null}' }), NoSuitableImageError);
  await assert.rejects(choosePortrait('晚安', files, { catalogFile, model: async () => '{"id":"p999"}' }), /No suitable/);
  await assert.rejects(choosePortrait('晚安', files, { previous: files, allowReuse: false, model: () => { throw Error('must not call'); } }), /unused/);
});

test('candidate serialization bounds legacy descriptions, tags and uncertainties', () => {
  const choice = portraitChoice({ description: '图'.repeat(800), chatUses: Array(20).fill('晚安'), uncertainties: ['未知'.repeat(100)] }, 'p0');
  assert.equal(choice.description.length, 240); assert.deepEqual(choice.tags, ['晚安']); assert.equal(choice.uncertainties[0].length, 80);
});
