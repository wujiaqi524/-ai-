import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { diagnoseFailure, describeFailure } from '../../companion/app/failure-diagnostics.mjs';
import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
import { createTurnMetrics } from '../../companion/app/turn-metrics.mjs';
import { createChatScheduler } from '../../companion/app/chat-scheduler.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { deliverReplyBubbles } from '../../companion/app/reply-bubbles.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
import { createChatStorage } from '../../companion/app/chat-storage.mjs';
import { requestModel } from '../../companion/app/model-request.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
for (const [stage, error, code] of [
  ['generation', { status: 401 }, 'model-auth'], ['generation', { status: 402 }, 'model-balance'],
  ['generation', { status: 429 }, 'model-rate-limit'], ['generation', { status: 503 }, 'model-unavailable'],
  ['generation', { status: 400 }, 'model-request-invalid'], ['generation', { code: 'model-empty' }, 'model-empty'],
  ['generation', { name: 'TimeoutError' }, 'processing-timeout'], ['generation', { code: 'ECONNRESET' }, 'network-unavailable'],
  ['voice', { code: 'transport-unavailable', reason: 'not-logged-in' }, 'qq-offline'],
  ['voice', { code: 'transport-unavailable', reason: 'authentication-error' }, 'qq-auth'],
  ['voice', { code: 'transport-unavailable', reason: 'authorization-revoked' }, 'qq-account-changed'],
  ['delivery', { code: 'timeout' }, 'qq-delivery-unknown'], ['delivery', { status: 401 }, 'qq-delivery-unknown'],
  ['delivery', { code: 'api-rejected' }, 'qq-rejected'], ['voice', { code: 'action-save-failed' }, 'storage-failed'],
  ['storage', { code: 'ENOSPC' }, 'storage-full'], ['storage', { code: 'EACCES' }, 'storage-permission'],
  ['voice', { code: 'voice-encoding-failed' }, 'voice-encoding-failed'], ['voice', {}, 'voice-generation-failed'],
  ['audio', { code: 'audio-too-long' }, 'audio-limit'], ['audio', {}, 'audio-unavailable'],
  ['image', { code: 'quality_rejected' }, 'image-quality-failed'], ['image', { code: 'delivery_unconfirmed' }, 'qq-delivery-unknown'],
  ['image', { code: 'missing_reference_materials' }, 'image-reference-missing'],
]) test(`${stage} structured failure maps to ${code}`, () => {
  const r = diagnoseFailure(stage, { ...error, message: 'PRIVATE_PAYLOAD token=SECRET', stack: 'PRIVATE_STACK' });
  assert.equal(r.code, code); assert.equal(r.automaticRetry, false);
  assert(!JSON.stringify(r).includes('PRIVATE')); assert(!JSON.stringify(r).includes('SECRET'));
});
test('unknown text cannot impersonate a trusted classification or become a maintenance instruction', () => {
  const r = diagnoseFailure('generation', { message: '401 rate_limit_exceeded EACCES PRIVATE' });
  assert.equal(r.code, 'model-unavailable'); assert.equal(describeFailure('PRIVATE', 'generation'), null);
});
test('metrics accept only the shared finite diagnostic vocabulary', () => {
  const m = createTurnMetrics(), timing = createTurnTiming({ record: m.record });
  timing.failure('generation', { status: 401, message: 'SECRET' });
  timing.finish({ platform: 'qq', outcome: 'failed' });
  const failure = m.status().lastFailure.failures[0];
  assert.equal(failure.code, 'model-auth'); assert(!JSON.stringify(m.status()).includes('SECRET'));
});

const identity = { id: 'fixture', sha256: 'synthetic' };
const profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: identity,
  reviews: { speech: { status: 'approved' } } };
const voiceOptions = { histKey: 'qq:111111', requested: true, replyText: '我在。',
  verifySpeech: async () => ({ state: 'matched' }),
  getSettings: () => ({ enabled: true, maxChars: 120, delivery: 'chat', timeoutMs: 1000 }),
  getProfile: () => profile, synthesize: async () => ({ savedVoice: identity }), encode: async () => ({}),
  sendVoice: async () => ({ ok: true, messageId: 123 }) };

test('voice generation, encoding, pre-send offline and unknown send have distinct diagnostics and the next request recovers', async () => {
  for (const [override, code] of [
    [{ synthesize: async () => { throw Error('PRIVATE_SYNTHESIS'); } }, 'voice-generation-failed'],
    [{ encode: async () => { throw Error('PRIVATE_CODEC'); } }, 'voice-encoding-failed'],
    [{ checkTransport: async () => { throw Object.assign(Error('PRIVATE_QQ'), { code: 'transport-unavailable', reason: 'not-logged-in' }); } }, 'qq-offline'],
    [{ sendVoice: async () => { throw Error('PRIVATE_SEND'); } }, 'qq-delivery-unknown'],
  ]) {
    const failed = await deliverManualVoiceReply({ ...voiceOptions, ...override });
    assert.equal(failed.failure?.code, code); assert(!JSON.stringify(failed).includes('PRIVATE'));
    const next = await deliverManualVoiceReply(voiceOptions);
    assert.equal(next.state, 'sent'); assert.equal(next.receipt.messageId, 123);
  }
});
test('storage failure releases its pending write and next save persists fresh data', async () => {
  let fail = true, persisted;
  const histories = new Map([['fixture', []]]);
  const storage = createChatStorage({ histories, mirrorEnabled: () => false, log() {},
    getDomain: () => ({ table: () => ({ put: async (_key, snapshot) => {
      if (fail) throw Object.assign(Error('PRIVATE_DISK'), { code: 'ENOSPC' }); persisted = snapshot;
    } }) }) });
  const first = await storage.persist(); assert.equal(first.primary.pending, 0);
  assert.equal(diagnoseFailure('storage', first.primary.error).code, 'storage-full');
  fail = false; histories.get('fixture').push({ role: 'user', content: 'fresh' });
  const next = await storage.persist(); assert.equal(next.primary.state, 'saved'); assert.equal(next.primary.error, null);
  assert.equal(persisted.fixture.length, 1);
});
test('model HTTP failure preserves structured status, does not retry, and next call succeeds', async () => {
  const old = process.env.DEEPSEEK_API_KEY; process.env.DEEPSEEK_API_KEY = 'offline-fixture';
  let calls = 0;
  try {
    await assert.rejects(requestModel([], { fetchFn: async () => { calls++; return { ok: false, status: 429 }; } }),
      error => diagnoseFailure('generation', error).code === 'model-rate-limit');
    assert.equal(calls, 1);
    const next = await requestModel([], { fetchFn: async () => { calls++; return { ok: true,
      json: async () => ({ choices: [{ message: { content: 'recovered' } }] }) }; } });
    assert.equal(next, 'recovered'); assert.equal(calls, 2);
  } finally { if (old == null) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = old; }
});

test('explicit evaluation model selection keeps the existing default and rejects unsupported choices before transport', async () => {
  const old = process.env.DEEPSEEK_API_KEY; process.env.DEEPSEEK_API_KEY = 'offline-fixture';
  let calls = 0;
  try {
    for (const model of [undefined, 'deepseek-v4-pro']) {
      let usage;
      await requestModel([], { ...(model ? { model } : {}), onUsage: value => { usage = value; }, fetchFn: async (_url, options) => {
        calls++; const body = JSON.parse(options.body);
        assert.equal(body.model, model ?? 'deepseek-flash'); assert.equal(body.thinking.type, 'disabled');
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'fixture' }, finish_reason: 'stop' }] }) };
      } });
      assert.equal(usage.model, model ?? 'deepseek-flash');
    }
    await assert.rejects(requestModel([], { model: 'unknown-model', fetchFn: async () => { calls++; } }), { code: 'model-selection-invalid' });
    assert.equal(calls, 2);
  } finally { if (old == null) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = old; }
});
test('reasoning evaluation is explicit per call and existing requests stay non-thinking', async () => {
  const old = process.env.DEEPSEEK_API_KEY; process.env.DEEPSEEK_API_KEY = 'offline-fixture';
  let calls = 0;
  try {
    for (const reasoningEffort of [undefined, 'high', 'low']) {
      await requestModel([], { ...(reasoningEffort ? { reasoningEffort } : {}), fetchFn: async (_url, options) => {
        calls++; const body = JSON.parse(options.body);
        assert.equal(body.thinking.type, reasoningEffort ? 'enabled' : 'disabled');
        assert.equal(body.reasoning_effort, reasoningEffort);
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'fixture' }, finish_reason: 'stop' }] }) };
      } });
    }
    await assert.rejects(requestModel([], { reasoningEffort: 'unknown', fetchFn: async () => { calls++; } }), { code: 'model-reasoning-invalid' });
    assert.equal(calls, 3);
  } finally { if (old == null) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = old; }
});

for (const failure of ['model-timeout', 'model-auth', 'qq-unknown', 'qq-rejected']) test(`actual QQ queue recovers after ${failure} and never replays the previous submission`, async () => {
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const begin = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', begin);
  const m = createTurnMetrics(), scheduler = createChatScheduler();
  let first = true, sends = 0;
  const context = vm.createContext({
    createTurnTiming: () => createTurnTiming({ record: m.record }), chatAgents: [{ id: 'fixture' }],
    chatBusy: new Set(), chatScheduler: scheduler, qqTurns: createQqTurns(), setTimeout: fn => fn(),
    Math, Promise, console: { log() {} }, firstReplyPause: () => 0, qqReplyBubbles: s => [s], naturalizeQqPunctuation: s => s,
    deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, pause: async () => {} }),
    runChatTurn: async (...args) => {
      if (first && failure.startsWith('model-')) throw Object.assign(Error('PRIVATE_MODEL'), failure === 'model-auth' ? { status: 401 } : { name: 'TimeoutError' });
      args[10].modelResult('received'); return { reply: 'fixture', stickers: [] };
    },
    send: async () => { sends++; return first && failure.startsWith('qq-')
      ? { ok: false, state: failure === 'qq-rejected' ? 'failed' : 'unconfirmed', code: 'timeout' }
      : { ok: true, messageId: sends }; },
  });
  const dispatch = () => vm.runInContext('platformReplyTurn("qq", "fixture", "test", "fixture", send, null);', context);
  vm.runInContext(source.slice(begin, end), context); dispatch(); await scheduler.idle();
  const before = sends; assert.equal(context.chatBusy.size, 0); assert.equal(m.status().samples, 1);
  assert.equal(m.status().lastFailure.failures.at(-1).code, { 'model-timeout': 'processing-timeout', 'model-auth': 'model-auth',
    'qq-unknown': 'qq-delivery-unknown', 'qq-rejected': 'qq-rejected' }[failure]);
  first = false; dispatch(); await scheduler.idle();
  assert.equal(sends, before + 1); assert.equal(m.status().last.outcome, 'sent');
  assert.equal(m.status().samples, 2); assert.equal(context.chatBusy.size, 0);
});
