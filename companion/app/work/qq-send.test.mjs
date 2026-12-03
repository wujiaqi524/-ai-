import { createTurnTiming } from '../turn-budget.mjs';
import { createChatScheduler } from '../chat-scheduler.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { sendOnebotMessage } from '../qq-send.mjs';
import { deliverReplyBubbles } from '../reply-bubbles.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { sendQqPrivate, sendQqGroup, sendQqPrivateImage, sendQqGroupImage } from '../../dsh-home/profiles/web/node_modules/dsh-self/lib/qq.js';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const cfg = { apiBase: 'http://fixture', accessToken: 'mock-token' };
const response = (data, ok = true) => ({ ok, json: async () => data });
const send = (fetch, options) => sendOnebotMessage(fetch, cfg, '/send_private_msg', { user_id: 111111, message: 'fixture' }, options);

test('all QQ send wrappers require and preserve a valid message ID; requests have a deadline signal', async () => {
  for (const wrapper of [sendQqPrivate, sendQqGroup, sendQqPrivateImage, sendQqGroupImage]) {
    let calls = 0;
    const result = await wrapper(async (_url, options) => {
      calls++; assert.ok(options.signal instanceof AbortSignal);
      assert.equal(options.headers.authorization, 'Bearer mock-token');
      return response({ status: 'ok', retcode: 0, data: { message_id: -123 } });
    }, cfg, 111111, 'fixture');
    assert.deepEqual(result, { ok: true, state: 'sent', messageId: -123 });
    assert.equal(calls, 1);
  }
});

test('missing or malformed receipts and contradictory responses stay unconfirmed', async () => {
  for (const id of [undefined, null, '', 0, '0', '000', {}, true, NaN, 1.5, 'not-an-id']) {
    const result = await send(async () => response({ retcode: 0, data: { message_id: id } }));
    assert.equal(result.ok, false); assert.equal(result.state, 'unconfirmed');
  }
  for (const data of [null, [], {}, { retcode: '0', data: { message_id: 123 } },
    { retcode: 0, status: 'failed', data: { message_id: 123 } },
    { retcode: 1, status: 'async', data: { message_id: 123 } }]) {
    assert.equal((await send(async () => response(data))).state, 'unconfirmed');
  }
  assert.equal((await send(async () => response({ retcode: 0, data: { message_id: '123' } }))).messageId, '123');
});

test('an explicit API rejection is failed; HTTP, network and parsing errors are unconfirmed; none retries', async () => {
  const cases = [
    [async () => response({ retcode: 1400, msg: 'rejected' }), 'failed'],
    [async () => response({ retcode: 0, data: { message_id: 123 } }, false), 'unconfirmed'],
    [async () => { throw Error('fixture connection reset'); }, 'unconfirmed'],
    [async () => ({ ok: true, json: async () => { throw SyntaxError('fixture malformed JSON'); } }), 'unconfirmed'],
  ];
  for (const [fetch, expected] of cases) {
    let calls = 0;
    const result = await send((...args) => { calls++; return fetch(...args); });
    assert.equal(result.state, expected); assert.equal(calls, 1);
  }
});

test('a hung transport that ignores AbortSignal releases the caller and aborts without retry', async () => {
  let signal, calls = 0;
  const result = await send(async (_url, options) => {
    calls++; signal = options.signal; return new Promise(() => {});
  }, { timeoutMs: 15 });
  assert.equal(result.state, 'unconfirmed'); assert.equal(result.code, 'timeout');
  assert.equal(signal.aborted, true); assert.equal(calls, 1);
});

test('the deadline also covers a hung response body; late success cannot change the returned result', async () => {
  let release;
  const result = await send(async () => ({ ok: true, json: () => new Promise(resolve => { release = resolve; }) }), { timeoutMs: 15 });
  assert.equal(result.state, 'unconfirmed'); assert.equal(result.code, 'timeout');
  release({ retcode: 0, data: { message_id: 555 } });
  await Promise.resolve(); assert.equal(result.state, 'unconfirmed');
});

test('partial delivery records confirmed text and IDs, then stops at unknown or rejected results', async () => {
  for (const state of ['failed', 'unconfirmed']) {
    let calls = 0;
    const result = await deliverReplyBubbles(['first', 'second', 'third'], {
      delay: () => 0,
      send: async () => ++calls === 1 ? { ok: true, state: 'sent', messageId: 123 } : { ok: false, state, code: 'fixture' },
    });
    assert.equal(calls, 2); assert.deepEqual(result.delivered, ['first']);
    assert.equal(result.state, state); assert.equal(result.receipts.length, 1);
    assert.equal(result.receipts[0].messageId, 123);
  }
  const missing = await deliverReplyBubbles(['fixture'], { send: async () => ({ ok: true }) });
  assert.deepEqual(missing.delivered, []); assert.equal(missing.state, 'unconfirmed');
});

test('a new input during delivery preserves the first confirmed receipt and stops later bubbles', async () => {
  let current = true, calls = 0;
  const result = await deliverReplyBubbles(['first', 'second'], { delay: () => 0,
    isCurrent: () => current, send: async () => { calls++; current = false; return { ok: true, messageId: 123 }; } });
  assert.equal(calls, 1); assert.equal(result.superseded, true);
  assert.deepEqual(result.delivered, ['first']); assert.equal(result.receipts[0].messageId, 123);
});

test('the installed reply task commits only confirmed text and receipts, releases busy, and never retries', async () => {
  const source = fs.readFileSync(new URL('../../dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', start);
  for (const outcome of ['success', 'partial', 'unknown', 'rejected']) {
    let calls = 0; const commits = [];
    const turns = createQqTurns(); turns.receive('qq:fixture');
    const context = vm.createContext({ createTurnTiming,
      chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), chatScheduler: createChatScheduler(), qqTurns: turns,
      console: { log() {} }, Promise, Date, Math, setTimeout: fn => { fn(); return 0; },
      firstReplyPause: () => 0, qqReplyBubbles: () => ['first', 'second'], naturalizeQqPunctuation: value => value,
      deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, delay: () => 0 }),
      runChatTurn: async () => ({ reply: 'first\nsecond', stickers: [], commitReply: (...args) => commits.push(args) }),
      send: async () => {
        calls++;
        if (outcome === 'unknown') return { ok: false, state: 'unconfirmed' };
        if (outcome === 'rejected') return { ok: false, state: 'failed' };
        if (outcome === 'partial' && calls === 2) return { ok: false, state: 'unconfirmed' };
        return { ok: true, state: 'sent', messageId: calls };
      },
    });
    vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq","fixture","input","qq:fixture",send,null,"",null,null,1);', context);
    await context.chatScheduler.idle();
    assert.equal(context.chatBusy.size, 0, outcome);
    assert.equal(calls, ['unknown', 'rejected'].includes(outcome) ? 1 : 2, outcome);
    assert.equal(commits.length, ['unknown', 'rejected'].includes(outcome) ? 0 : 1, outcome);
    if (commits.length) {
      assert.equal(commits[0][0], outcome === 'partial' ? 'first' : 'first\nsecond');
      assert.equal(commits[0][1].length, outcome === 'partial' ? 1 : 2);
      assert.equal(commits[0][1][0].messageId, 1);
    }
  }
});
