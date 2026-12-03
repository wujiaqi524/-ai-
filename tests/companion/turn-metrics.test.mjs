import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { createTurnMetrics } from '../../companion/app/turn-metrics.mjs';
import { createTurnTiming, createTurnBudget } from '../../companion/app/turn-budget.mjs';
import { createChatScheduler } from '../../companion/app/chat-scheduler.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { deliverReplyBubbles } from '../../companion/app/reply-bubbles.mjs';

const row = (overrides = {}) => ({ turnId: randomUUID(), platform: 'qq', outcome: 'sent', modelOutcome: 'received',
  receivedAt: '2026-12-01T16:00:00Z', elapsedMs: 1500, collectionMs: 1000, queueMs: 0, processingMs: 450,
  stages: [{ stage: 'generation', durationMs: 450, outcome: 'ok' }],
  observations: [{ stage: 'delivery', durationMs: 50, outcome: 'ok' }], ...overrides });

test('merged inputs separate user speaking span from waiting after the last input', () => {
  let clock = 0;
  const metrics = createTurnMetrics({ now: () => clock });
  const make = () => createTurnTiming({ now: () => clock, record: metrics.record });
  const first = make(); clock = 15000;
  const second = make(); second.absorb(first);
  clock = 15900; second.collected();
  clock = 18500; second.modelResult('received'); second.finish({ platform: 'qq', outcome: 'sent' });
  const result = metrics.status().last;
  assert.equal(result.elapsedMs, 18500);
  assert.equal(result.inputSpanMs, 15000);
  assert.equal(result.collectionAfterLastInputMs, 900);
  assert.equal(result.responseAfterLastInputMs, 3500);
});

test('single input and out-of-order nested merges preserve the latest arrival', () => {
  let clock = 0;
  const make = () => createTurnTiming({ now: () => clock });
  const first = make(); clock = 1000; const middle = make();
  middle.absorb(first); clock = 2000; const last = make();
  middle.absorb(last); clock = 3000; middle.collected();
  assert.equal(middle.snapshot().inputSpanMs, 2000);
  assert.equal(middle.snapshot().collectionAfterLastInputMs, 1000);
  const single = make(); clock = 3900; single.collected();
  assert.equal(single.snapshot().inputSpanMs, 0);
  assert.equal(single.snapshot().responseAfterLastInputMs, 900);
});

test('model receipt and confirmed QQ delivery are independent evidence', () => {
  const m = createTurnMetrics();
  m.record(row({ outcome: 'unconfirmed', observations: [{ stage: 'delivery', durationMs: 15000, outcome: 'unconfirmed' }] }));
  let r = m.status();
  assert.equal(r.modelResponseObserved, true); assert.equal(r.qqDeliveryObserved, false); assert.equal(r.realReplyObserved, false);
  assert.equal(r.text.samples, 0); assert.equal(r.lastFailure.failureStage, 'delivery');
  m.record(row()); r = m.status();
  assert.equal(r.qqDeliveryObserved, true); assert.equal(r.realReplyObserved, true); assert.equal(r.text.samples, 1);
  assert.equal(r.text.sufficientSamples, false);
});
test('bounded observations cannot retain messages, identities, raw errors or foreign stage data', () => {
  const m = createTurnMetrics({ capacity: 2 });
  const input = row({ content: 'PRIVATE_CONTENT', userId: 'PRIVATE_USER', error: 'PRIVATE_ERROR',
    stages: [{ stage: 'PRIVATE_STAGE', durationMs: 1, outcome: 'ok' }] });
  m.record(input); m.record(row()); m.record(row());
  const result = JSON.stringify(m.status());
  for (const value of ['PRIVATE_CONTENT', 'PRIVATE_USER', 'PRIVATE_ERROR', 'PRIVATE_STAGE']) assert(!result.includes(value));
  assert.equal(m.status().samples, 2);
});
test('duplicate finalization is ignored and percentile baselines exclude fallback, unknown sends and cancelled turns', () => {
  const m = createTurnMetrics(), input = row();
  assert.equal(m.record(input), true); assert.equal(m.record(input), false);
  for (const elapsedMs of [2000, 3000, 4000]) m.record(row({ elapsedMs }));
  m.record(row({ outcome: 'superseded', elapsedMs: 1 }));
  m.record(row({ outcome: 'sent', modelOutcome: 'timeout', elapsedMs: 2 }));
  const r = m.status();
  assert.equal(r.text.samples, 4); assert.equal(r.text.medianMs, 2500); assert.equal(r.text.p95Ms, 4000);
  assert.equal(r.lastFailure.failureStage, 'generation');
});
test('voice synthesis failure followed by text fallback remains visible and does not enter successful voice latency', () => {
  const m = createTurnMetrics(); m.record(row({ observations: [
    { stage: 'voice', durationMs: 1000, outcome: 'failed' }, { stage: 'delivery', durationMs: 40, outcome: 'ok' }] }));
  const r = m.status();
  assert.equal(r.lastFailure.failureStage, 'voice'); assert.equal(r.qqDeliveryObserved, true);
  assert.equal(r.voice.samples, 0);
});
test('merged collection timing measures from the earliest input and telemetry failure cannot break completion', () => {
  let clock = 1800000000000;
  const options = { now: () => clock, budget: createTurnBudget({ now: () => clock }), record: () => { throw Error('metrics failed'); } };
  const first = createTurnTiming(options); clock += 1000;
  const second = createTurnTiming(options); second.absorb(first); clock += 500; second.collected();
  assert.equal(second.snapshot().collectionMs, 1500);
  assert.doesNotThrow(() => second.finish({ platform: 'qq', outcome: 'sent' }));
});

for (const state of ['sent', 'unconfirmed', 'failed']) test(`actual QQ handler records ${state} from the actual bubble receipt path`, async () => {
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const begin = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', begin);
  const m = createTurnMetrics(), scheduler = createChatScheduler();
  const context = vm.createContext({
    createTurnTiming: () => createTurnTiming({ record: m.record }), chatAgents: [{ id: 'fixture' }],
    chatBusy: new Set(), chatScheduler: scheduler, qqTurns: createQqTurns(), setTimeout: fn => fn(),
    Math, Promise, console: { log() {} }, firstReplyPause: () => 0, qqReplyBubbles: s => [s], naturalizeQqPunctuation: s => s,
    deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, pause: async () => {} }),
    runChatTurn: async (...args) => { args[10].modelResult('received'); return { reply: 'fixture', stickers: [] }; },
    send: async () => state === 'sent' ? { ok: true, state, messageId: 123 } : { ok: false, state },
  });
  vm.runInContext(source.slice(begin, end) + '\nplatformReplyTurn("qq", "fixture", "test", "fixture", send, null);', context);
  await scheduler.idle();
  assert.equal(m.status().last.outcome, state);
  assert.equal(m.status().modelResponseObserved, true);
  assert.equal(m.status().qqDeliveryObserved, state === 'sent');
});
