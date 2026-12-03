import assert from 'node:assert/strict';
import { mediaIntent } from '../media-intent.mjs';
import { createSelfieHandler } from '../selfie.mjs';
import { createQzoneTick } from '../qzone.mjs';
import { generateQzoneDraft } from '../qzone-draft.mjs';
globalThis.fetch = () => { throw new Error('Live network forbidden in isolated tests'); };
for (const text of ['那你再发一下图吧哈哈', '发张你的照片', '发图片呀', '给我发一张照片', '来张图', '我想看看你', '再发一张']) {
  assert.equal(mediaIntent(text, { recentPhoto: true }).photo, true, text);
}
for (const text of ['别发图片', '不用拍照', '不要发空间', '你说说我午餐吃的什么', '这图不错', '图片是什么格式']) {
  const intent = mediaIntent(text);
  assert.equal(intent.photo || intent.qzone, false, text);
}
assert.equal(mediaIntent('发呀').photo, false);
assert.equal(mediaIntent('发呀', { recentPhoto: true }).photo, true);
for (const text of ['你发个QQ空间试试呢', '发一条说说', '给空间发张图', '更新一下空间']) {
  assert.equal(mediaIntent(text).qzone, true, text);
  assert.equal(mediaIntent(text).photo, false, text);
}

const users = { owner: '905475544', defaultRole: 'none', roles: { '3334959535': 'user' } };
const sent = [];
const handler = createSelfieHandler({
  loadUsers: () => users, listImages: () => ['E:/portrait/a.png', 'E:/portrait/b.png'],
  random: () => 0, readImage: () => Buffer.from('isolated image'), log: () => {},
  chooseImage: async (_request, files) => ({ file: files[0], description: '蓝发角色穿白衣微笑' }), recordDelivery: () => {}, understandingStatus: () => ({ understood: 2, total: 2 }),
  fetch: async (url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ retcode: 0, data: { message_id: 123 } }) }; },
});
async function call(url, target = handler) {
  let status, body;
  await target({ method: 'GET', url }, { writeHead: (s) => { status = s; }, end: (s) => { body = JSON.parse(s); } });
  return { status, body };
}
assert.equal((await call('/health')).body.portraitOnly, false);
assert.equal((await call('/preview?to=905475544')).body.willSend, false);
assert.equal((await call('/preview?to=3334959535')).body.recipient, '3334959535');
assert.equal((await call('/selfie?to=11111111')).status, 403);
assert.equal(sent.length, 0);
assert.equal((await call('/selfie?to=3334959535')).status, 200);
assert.equal(sent[0].user_id, 3334959535);
assert.equal(sent[0].message[0].type, 'image');
const unconfirmed = createSelfieHandler({ loadUsers: () => users, listImages: () => ['E:/a.png'], chooseImage: async () => ({ file: 'E:/a.png', description: '蓝发角色' }), recordDelivery: () => {}, readImage: () => Buffer.from('image'), log: () => {}, fetch: async () => ({ ok: true, json: async () => ({ retcode: 0 }) }) });
assert.equal((await call('/selfie?to=905475544', unconfirmed)).status, 502);
console.log('PASS: actual missed photo wording, negation, contextual follow-up, QZone distinction, safe preview, stranger refusal, friend recipient, missing image acknowledgement');

let inspected = false;
const publicReply = await generateQzoneDraft(async function* (request) {
  inspected = true;
  assert.ok(!JSON.stringify(request).includes('PRIVATE_FACT'));
  assert.equal(request.messages.length, 1);
  yield { type: 'text-delta', text: '<think>not public</think>{"reply":"白饭怎么就不能算正经爱好了","imageMode":"portrait"}' };
}, { provider: 'isolated' }, '小鲸鱼，爱吃白饭\n【关于鱼片】PRIVATE_FACT', {}, { themes: ['美食的小乐趣'] });
assert.ok(inspected);
assert.equal(publicReply, '白饭怎么就不能算正经爱好了');

const daytime = Date.parse('2026-10-27T10:00:00+08:00');
for (const mode of ['night', 'cap', 'probability', 'declined', 'success', 'failed', 'no-tid', 'overlap', 'beijing-rollover']) {
  const calls = [], saves = [], settled = [];
  const now = mode === 'night' ? Date.parse('2026-10-27T02:00:00+08:00') : daytime;
  const invitation = { id: 'isolated', createdAt: daytime - 3600_000, status: 'pending' };
  const tick = createQzoneTick({
    now: () => now, random: () => mode === 'probability' ? .99 : 0,
    readState: () => mode === 'cap' ? { lastPostDay: '2026-10-27', todayCount: 3 } : mode === 'beijing-rollover' ? { lastPostDay: '2026-10-26', todayCount: 3 } : {},
    saveState: (s) => saves.push(s), log: () => {},
    readRequest: () => mode === 'probability' ? null : invitation,
    settleRequest: (...args) => settled.push(args), pickImage: () => ({ file: 'isolated.png', description: '角色抱着饭碗' }), readImage: () => Buffer.from('isolated'),
    fetch: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      if (url.endsWith('/qzone-draft')) return { ok: true, json: async () => ({ ok: true, value: { reply: mode === 'declined' ? '[skip]' : '白饭怎么就不能算正经爱好了', imageMode: 'portrait' } }) };
      return { ok: true, json: async () => ({ retcode: mode === 'failed' ? 1200 : 0, data: mode === 'no-tid' ? {} : { tid: 'isolated-tid' } }) };
    },
  });
  if (mode === 'overlap') await Promise.all([tick(), tick()]); else await tick();
  const blocked = false;
  assert.equal(calls.length, blocked ? 0 : mode === 'declined' ? 1 : 2, mode);
  const success = ['success', 'overlap', 'beijing-rollover', 'night', 'cap', 'probability'].includes(mode);
  assert.equal(saves.length, success ? 1 : 0, mode);
  if (success) {
    assert.equal(saves[0].lastPostDay, '2026-10-27');
    assert.equal(saves[0].todayCount, mode === 'cap' ? 4 : 1);
    if (mode !== 'probability') assert.equal(settled[0][1], 'published');
    assert.ok(!JSON.stringify(calls).includes('PRIVATE_FACT'));
  }
  if (mode === 'declined') assert.equal(settled[0][1], 'declined');
  if (mode === 'failed' || mode === 'no-tid') assert.equal(settled[0][1], 'unconfirmed');
}
console.log('PASS: public draft excludes private memory; QZone has no hour/count/probability gates; model skip, acknowledgement, failure, concurrency and Beijing day change; zero live network/state writes');
