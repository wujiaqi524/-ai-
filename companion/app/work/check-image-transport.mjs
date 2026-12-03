import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { describeQqImages, normalizeForVision } from '../qq-vision.mjs';
import { bubblePause, qqReplyBubbles } from '../reply-bubbles.mjs';
globalThis.fetch = () => { throw Error('No live network'); };
const bytes = await sharp({ create: { width: 40, height: 40, channels: 3, background: 'blue' } }).png().toBuffer();
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const twoFrames = Buffer.concat([gif.subarray(0, 19), gif.subarray(19, -1), gif.subarray(19, -1), Buffer.from([0x3b])]);
assert.equal((await sharp(twoFrames).metadata()).pages, 2);
const sampled = await normalizeForVision(twoFrames);
assert.equal((await sharp(sampled).metadata()).width, 840);
let fetched = 0, recognized = 0;
const result = await describeQqImages([{ url: 'https://multimedia.nt.qq.com.cn/test' }], {}, '', {
  fetchFn: async url => {
    assert.equal(url.hostname, 'multimedia.nt.qq.com.cn'); fetched++;
    return { ok: true, headers: new Headers(), body: (async function* () { yield bytes; })() };
  },
  model: async () => { recognized++; return '蓝色图片'; },
});
assert.ok(result.includes('蓝色图片'));
assert.equal(fetched, 1); assert.equal(recognized, 1);
const cached = 'E:/NimuQDock-dsh/companion/app/work/image-cache-fixture.png';
await fs.writeFile(cached, bytes);
try {
  let resolutions = 0;
  const cacheResult = await describeQqImages([{ file: 'qq-hash.jpg', url: 'https://multimedia.nt.qq.com.cn/unreachable' }], { apiBase: 'http://mock-napcat' }, '', {
    fetchFn: async url => { assert.equal(url, 'http://mock-napcat/get_image'); resolutions++; return { ok: true, json: async () => ({ retcode: 0, data: { file: cached } }) }; },
    model: async () => '从本地缓存识别成功',
  });
  assert.ok(cacheResult.includes('从本地缓存识别成功')); assert.equal(resolutions, 1);
} finally { await fs.unlink(cached); }
const errors = [];
assert.ok((await describeQqImages([{ url: 'https://qq.com.cn.attacker.invalid/a' }], {}, '', { onError: (...args) => errors.push(args) })).includes('未能读取'));
assert.equal(errors[0][0], 'image-read');
const parts = qqReplyBubbles('可以啊，本来就能分段\n像这样一句一行\n不过也没必要硬拆，一段话说不完才分');
assert.equal(parts.length, 2);
assert.ok(parts.every(s => [...s].length >= 8));
assert.ok(bubblePause('短句', () => 0) < bubblePause('这是下一条稍微长一点的消息', () => 0));
assert.notEqual(bubblePause('相同内容', () => 0), bubblePause('相同内容', () => 1));
console.log('PASS: actual QQ CDN host accepted, spoofed suffix refused, failures observable, tiny paragraphs merged, pauses vary with length and rhythm; no QQ sends');
