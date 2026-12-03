import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createImageFeedback } from '../../companion/app/image-feedback.mjs';
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const messages = [], records = []; let timer, permitted = true;
  const feedback = createImageFeedback({ send: async text => { messages.push(text); return { ok: true, messageId: messages.length }; },
    allowed: () => permitted, record: text => records.push(text),
    schedule: fn => { timer = fn; return 1; }, unschedule: () => { timer = null; } });
  return { feedback, messages, records, slow: () => timer?.(), revoke: () => { permitted = false; } };
}
test('acknowledges once, gives one slow notice, and reports failure without claiming generation', async () => {
  const f = fixture(); f.feedback.start(); f.feedback.start(); await tick();
  assert.equal(f.messages.length, 1); assert.match(f.messages[0], /检查能不能生成/u);
  f.slow(); await tick(); assert.equal(f.messages.length, 2);
  await f.feedback.finish({ state: 'failed' }); f.slow();
  assert.equal(f.messages.length, 3); assert.equal(f.records.length, 3);
  await f.feedback.finish({ state: 'failed' }); assert.equal(f.messages.length, 3);
});
test('finished, cancelled or revoked tasks do not emit queued stale notices', async () => {
  const fast = fixture(); fast.feedback.start(); await fast.feedback.finish({ state: 'sent' });
  assert.equal(fast.messages.length, 0);
  const denied = fixture(); denied.feedback.start(); denied.revoke(); await denied.feedback.finish({ state: 'cancelled' });
  assert.equal(denied.messages.length, 0);
  const unstarted = fixture(); await unstarted.feedback.finish({ state: 'unconfirmed' });
  assert.equal(unstarted.messages.length, 0);
});
test('failed notice delivery is not retried and is never stored as confirmed', async () => {
  let calls = 0, records = 0;
  const f = createImageFeedback({ send: async () => { calls++; throw Error(); }, record: () => { records++; }, schedule: () => 1, unschedule() {} });
  f.start(); await tick(); await f.finish({ state: 'sent' });
  assert.equal(calls, 1); assert.equal(records, 0);
});
test('actual QQ image request emits acknowledgement while the worker is still pending', async () => {
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    const requestQqImage = async');
  const expression = source.slice(start, source.indexOf('\n    };', start) + 7);
  let release; const messages = [];
  const message = { role: 'user', content: 'draw a landscape' }, history = [message];
  const request = vm.runInNewContext(expression + '\nrequestQqImage', {
    crypto: { randomUUID }, AbortController, AbortSignal, createImageFeedback, Date, console,
    qqImageJobs: new Map(), qqImageLastJobs: new Map(),
    qqAccounts: [{ id: 'fixture', enabled: true }], sendQqPrivate: async (_f, _a, _u, text) => { messages.push(text); return { ok: true, messageId: 1 }; },
    requestImage: () => new Promise(resolve => { release = resolve; }),
    getImageJobStatus: async () => null, globalThis: { fetch() { throw Error('No network'); } },
    qqMessageHistory: { updateImage() {} }, persistChatHist() {},
  });
  const pending = request({ recipient: '123456', accountId: 'fixture', prompt: 'fictional landscape', inputRecord: { key: 'fixture', message } });
  await tick(); assert.equal(messages.length, 1); assert.match(messages[0], /检查/u);
  release({ state: 'failed' }); await pending; await tick();
  assert.equal(messages.length, 2); assert.match(messages[1], /没能生成/u);
  assert.equal(message.imageFeedback.length, 2); assert.equal(history.length, 1);
});
