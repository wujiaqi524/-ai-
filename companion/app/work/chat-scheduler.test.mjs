import { createTurnTiming } from '../turn-budget.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { createChatScheduler } from '../chat-scheduler.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { deliverReplyBubbles } from '../reply-bubbles.mjs';
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('a stalled conversation leaves another free, while its own turns stay ordered', async () => {
  const scheduler = createChatScheduler({ concurrency: 2 }), gate = deferred(), events = [];
  const first = scheduler.enqueue('a', async () => { events.push('a1'); await gate.promise; events.push('a1-end'); });
  const second = scheduler.enqueue('a', () => events.push('a2'));
  await scheduler.enqueue('b', () => events.push('b'));
  assert.deepEqual(events, ['a1', 'b']);
  gate.resolve(); await Promise.all([first, second]); await scheduler.idle();
  assert.deepEqual(events, ['a1', 'b', 'a1-end', 'a2']);
  assert.deepEqual(scheduler.status(), { active: 0, pending: 0, concurrency: 2 });
});

test('shared agent and personal UI resources serialize without blocking unrelated work', async () => {
  for (const resource of ['agent:shared', 'wechat-personal-ui']) {
    const scheduler = createChatScheduler(), gate = deferred(), events = [];
    const first = scheduler.enqueue('a', () => gate.promise, { resources: [resource] });
    const second = scheduler.enqueue('b', () => events.push('b'), { resources: [resource] });
    await scheduler.enqueue('c', () => events.push('c'), { resources: ['agent:other'] });
    assert.deepEqual(events, ['c']);
    gate.resolve(); await Promise.all([first, second]); await scheduler.idle();
    assert.deepEqual(events, ['c', 'b']);
  }
});

test('global concurrency is bounded and rejected jobs release resources', async () => {
  const scheduler = createChatScheduler({ concurrency: 2 }), gate = deferred();
  let active = 0, peak = 0;
  const jobs = Array.from({ length: 8 }, (_, i) => scheduler.enqueue(String(i), async () => {
    active++; peak = Math.max(peak, active); await gate.promise; active--;
  }));
  await Promise.resolve(); assert.equal(peak, 2); assert.equal(scheduler.status().pending, 6);
  gate.resolve(); await Promise.all(jobs); await scheduler.idle(); assert.equal(peak, 2);
  await assert.rejects(scheduler.enqueue('failure', () => { throw Error('fixture'); }, { resources: ['agent:a'] }), /fixture/);
  let ran = false;
  await scheduler.enqueue('failure', () => { ran = true; }, { resources: ['agent:a'] });
  await scheduler.idle(); assert.equal(ran, true);
  assert.throws(() => createChatScheduler({ concurrency: 0 }), RangeError);
});

test('actual QQ dispatcher replies to B before stalled A and keeps each history isolated', async () => {
  const source = fs.readFileSync(new URL('../../patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn(');
  const end = source.indexOf('    async function feishuHandle', start);
  const scheduler = createChatScheduler(), gate = deferred(), entered = deferred(), deliveries = [], commits = [];
  const context = vm.createContext({ createTurnTiming,
    chatAgents: [{ id: 'a' }, { id: 'b' }], chatBusy: new Set(), chatScheduler: scheduler, qqTurns: createQqTurns(),
    setTimeout: fn => fn(), Math, Promise, console: { log() {} },
    qqReplyBubbles: text => [text], firstReplyPause: () => 0, naturalizeQqPunctuation: text => text,
    deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, pause: async () => {} }),
    runChatTurn: async (id, text, emit, key) => {
      if (id === 'a') { entered.resolve(); await gate.promise; }
      return { reply: text, stickers: [], commitReply: reply => commits.push([key, reply]) };
    },
    sendA: async text => { deliveries.push(['a', text]); return { ok: true, messageId: 1 }; },
    sendB: async text => { deliveries.push(['b', text]); return { ok: true, messageId: 2 }; },
  });
  vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq", "a", "hello-a", "qq:a", sendA);', context);
  await entered.promise;
  vm.runInContext('platformReplyTurn("qq", "b", "hello-b", "qq:b", sendB);', context);
  // A is still blocked; this barrier runs after B in its conversation queue.
  await scheduler.enqueue('qq:b', () => {});
  assert.deepEqual(deliveries, [['b', 'hello-b']]);
  gate.resolve(); await scheduler.idle();
  assert.deepEqual(deliveries, [['b', 'hello-b'], ['a', 'hello-a']]);
  assert.deepEqual(commits, [['qq:b', 'hello-b'], ['qq:a', 'hello-a']]);
  assert.equal(context.chatBusy.size, 0);
});
