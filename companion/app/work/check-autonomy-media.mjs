import assert from 'node:assert/strict';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { parseOnebotEvent } from '../../dsh-home/profiles/web/node_modules/dsh-self/lib/qq.js';
import { describeQqImages, qqImages } from '../qq-vision.mjs';
import { createTurnCollector, continuationDelay } from '../turn-taking.mjs';
import { createProactiveTick } from '../proactive.mjs';
import { qqReplyBubbles } from '../reply-bubbles.mjs';
import { mediaIntent } from '../media-intent.mjs';
globalThis.fetch = () => { throw Error('Live network forbidden'); };
assert.equal(continuationDelay('因为'), 6000);
assert.equal(continuationDelay('我分几条发'), 12000);
assert.equal(continuationDelay('你喜欢什么？'), 0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const outputs = [];
let resolveFirst, assessed = 0;
const collect = createTurnCollector({ quietMs: 5, maxMs: 30, assess: () => ++assessed === 1 ? new Promise(r => { resolveFirst = r; }) : 0 });
collect('owner', '其实我有件事', s => outputs.push(s));
await sleep(10); collect('owner', '接着第二条', s => outputs.push(s));
resolveFirst(0); await sleep(20);
assert.deepEqual(outputs, ['其实我有件事\n接着第二条']);
collect('friend', '另一个人的话', s => outputs.push(s)); await sleep(20);
assert.equal(outputs[1], '另一个人的话');
const multi = '甲'.repeat(30) + '\n' + '乙'.repeat(30);
assert.equal(qqReplyBubbles(multi).length, 2);
assert.equal(qqReplyBubbles('一句短话').length, 1);
assert.equal(mediaIntent('画一只小猫').generate, true);
assert.equal(mediaIntent('不要生成图片').photo, false);
const image = await sharp({ create: { width: 40, height: 40, channels: 3, background: 'blue' } }).png().toBuffer();
const segments = [{ type: 'image', data: { file: 'base64://' + image.toString('base64') } }];
const event = parseOnebotEvent({ post_type: 'message', message_type: 'private', user_id: 12345, self_id: 54321, message_id: 7, message: segments });
assert.equal(event.text, ''); assert.equal(event.images.length, 1);
assert.equal(qqImages('[CQ:image,file=a,url=https://x.qpic.cn/a]').length, 1);
let modelCalls = 0;
const description = await describeQqImages(event.images, {}, '', { model: async messages => {
  modelCalls++; assert.ok(messages[0].content[1].image_url.url.startsWith('data:image/jpeg;base64,')); return '蓝色方块';
} });
assert.ok(description.includes('蓝色方块')); assert.equal(modelCalls, 1);
assert.ok((await describeQqImages([{ url: 'http://127.0.0.1/secret' }], {}, '')).includes('未能读取'));
for (const mode of ['send', 'skip', 'new-inbound', 'unconfirmed']) {
  let sends = 0, saved, records = 0, historyReads = 0;
  const tick = createProactiveTick({ now: () => Date.parse('2026-10-27T02:00:00+08:00'), log() {},
    readState: () => ({ day: '2026-10-27', sentToday: 99, lastSentAt: Date.now(), recent: [] }), saveState: s => { saved = s; },
    fetch: async (url, options) => {
      if (url.endsWith('/chat-history')) { historyReads++; return { ok: true, json: async () => ({ ok: true, value: { messages: [{ role: 'user', ts: mode === 'new-inbound' ? historyReads : 1 }] } }) }; }
      if (url.endsWith('/companion-draft')) return { ok: true, json: async () => ({ ok: true, value: { reply: mode === 'skip' ? '[skip]' : '突然想跟你说句话' } }) };
      if (url.endsWith('/companion-record')) { records++; return { ok: true, json: async () => ({ ok: true, value: {} }) }; }
      assert.ok(url.endsWith('/send_private_msg')); sends++;
      assert.equal(JSON.parse(options.body).user_id, 905475544);
      return { ok: true, json: async () => ({ retcode: 0, data: mode === 'unconfirmed' ? {} : { message_id: 1 } }) };
    },
  });
  await Promise.all([tick(), tick()]);
  assert.equal(sends, ['send', 'unconfirmed'].includes(mode) ? 1 : 0);
  assert.equal(records, mode === 'send' ? 1 : 0);
  assert.equal(saved?.sentToday, mode === 'send' ? 100 : undefined);
}
console.log('PASS: continuation race/isolation; short/long bubbles; image-only/CQ parsing; bounded visual input; no SSRF; autonomous send at night/99-count/no-idle/unreplied, model skip, busy lock, new-inbound and confirmation; zero live network/history writes');
