import assert from 'node:assert/strict';
import { mediaIntent } from '../media-intent.mjs';
import { createQzoneTick } from '../qzone.mjs';
globalThis.fetch = () => { throw Error('No real QQ or QZone requests'); };
for (const text of ['你发个动态', '发条动态吧', '给我发个动态', '你可以发动态吗', '写一条动态', '更新一下QQ空间', '发个说说', '空间动态发一条', '你发的动态我看了，再发条动态吧']) {
  assert.equal(mediaIntent(text).qzone, true, text);
  assert.equal(mediaIntent(text).photo, false, text);
}
for (const text of ['不要发动态', '别再发空间', '不用更新动态', '你发的动态是什么', '你发了动态吗', '我刚发了动态', '你之前发布的说说', '游戏的动态效果好看', '动态图片是什么', '发个动态图', '给我发个动态图片', '给我发个图片']) {
  assert.equal(mediaIntent(text).qzone, false, text);
}
let published = false, settled;
await createQzoneTick({
  readState: () => ({}), saveState() {}, log() {},
  readRequest: () => ({ id: 'fixture', status: 'pending', createdAt: Date.now() }),
  settleRequest: (_request, status) => { settled = status; },
  fetch: async url => {
    assert.ok(url.endsWith('/qzone-draft'));
    published = url.includes('/send_qzone_msg');
    return { ok: true, json: async () => ({ ok: true, value: { reply: '[skip]' } }) };
  },
})();
assert.equal(settled, 'declined');
assert.equal(published, false);
console.log('PASS: dynamic/space/sayings invitations, refusal and past-post questions excluded, image requests unaffected, model skip preserved. Mocked local transports only; no invitation replay or real posts.');
