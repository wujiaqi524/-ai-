import { createTurnTiming } from '../turn-budget.mjs';
import { createChatScheduler } from '../chat-scheduler.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { boundedStream, startTyping } from '../reply-lifecycle.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { deliverReplyBubbles } from '../reply-bubbles.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
globalThis.fetch = () => { throw Error('No network allowed'); };
let aborted = false;
const stalled = boundedStream(signal => {
  signal.addEventListener('abort', () => { aborted = true; });
  return { [Symbol.asyncIterator]() { return this; }, next: () => new Promise(() => {}), return: () => new Promise(() => {}) };
}, 20);
await assert.rejects(stalled.next(), /timed out/);
assert.equal(aborted, true);
const values = [];
for await (const c of boundedStream(async function* () { yield 'ok'; }, 50)) values.push(c);
assert.deepEqual(values, ['ok']);
const pings = [];
const stop = startTyping(async t => { await sleep(2); pings.push(t); }, { every: 5, maxMs: 100 });
await sleep(13); stop(); stop(); await sleep(20);
assert.equal(pings[0], 1); assert.equal(pings.at(-1), 2);
assert.equal(pings.filter(t => t === 2).length, 1);
const count = pings.length; await sleep(15); assert.equal(pings.length, count);
const source = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const start = source.indexOf('    function platformReplyTurn(');
const end = source.indexOf('    async function feishuHandle', start);
for (const fail of [false, true]) {
  let release, started = 0, stopped = 0, sent = 0;
  const gate = new Promise(r => { release = r; });
  const context = vm.createContext({ createTurnTiming,
    chatAgents: [{ id: 'mock' }], chatBusy: new Set(), chatScheduler: createChatScheduler({ concurrency: 1 }),
    qqTurns: createQqTurns(),
    setTimeout: fn => fn(), Math, Promise, console: { log() {} },
    canSpeak: () => false, qqReplyBubbles: s => [s], firstReplyPause: () => 0,
    naturalizeQqPunctuation: s => s,
    deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, pause: async () => {} }),
    runChatTurn: async () => { if (fail) throw Error('mock failure'); return { reply: 'ok', stickers: [] }; },
    begin: () => { started++; let done = false; return () => { if (!done) stopped++; done = true; }; },
    send: async () => { assert.equal(stopped, 1); sent++; return { ok: true, state: 'sent', messageId: sent }; },
  });
  context.chatScheduler.enqueue('gate', () => gate);
  vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq", "mock", "hi", "mock", send, null, "", null, begin);', context);
  assert.equal(started, 0); release(); await context.chatScheduler.idle();
  assert.equal(started, 1); assert.equal(stopped, 1);
  assert.equal(sent, fail ? 0 : 1); assert.equal(context.chatBusy.size, 0);
}
console.log('PASS: hung provider releases deadline; abort issued; typing ends once with no renewal; queued task stays quiet; success/error release busy; no network/history writes');
