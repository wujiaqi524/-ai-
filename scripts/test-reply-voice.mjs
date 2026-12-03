import { createTurnTiming } from '../companion/app/turn-budget.mjs';
import { createChatScheduler } from '../companion/app/chat-scheduler.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { deliverManualVoiceReply, explicitlyRequestsVoice, sendPrivateVoice, readVoiceChatSettings, voiceCapabilityContext, VOICE_EXPRESSION_POLICY } from '../companion/app/reply-voice.mjs';
import { resolvePrincipal, permits } from '../companion/app/access-policy.mjs';
import { createQqTurns } from '../companion/app/qq-turns.mjs';
import { deliverReplyBubbles } from '../companion/app/reply-bubbles.mjs';
import { matchesReviewedVoice } from '../companion/app/voice-profile.mjs';
import { voiceModeDirective } from '../companion/app/voice-reply-mode.mjs';

const settings = { enabled: true, delivery: 'chat', maxChars: 120, timeoutMs: 1000 };
const identity = { id: 'fixture', sha256: 'reviewed fixture' };
const profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: identity,
  reviews: { speech: { status: 'approved' }, singing: { status: 'pending' } } };
const record = { audio: 'fixture.wav', jobId: 'test-job', savedVoice: identity };
const encoded = { silk: Buffer.from('\x02#!SILK_V3test'), file: 'fixture.silk', durationMs: 4080 };
function options(overrides = {}) {
  return { userText: '用语音回复我', replyText: '嗯，我在呢。', histKey: 'qq:12345', getSettings: () => settings, getProfile: () => profile,
    verifySpeech: async () => ({ state: 'matched' }),
    synthesize: async () => record, encode: async () => encoded,
    sendVoice: async () => ({ ok: true, messageId: 123 }), ...overrides };
}

test('rich expression guidance applies to an explicit reviewed private voice request only', () => {
  const voice = voiceCapabilityContext('qq:12345', '发条语音', { profile, settings, engineReady: true, identityVerified: true });
  assert.ok(voice.includes(VOICE_EXPRESSION_POLICY));
  assert.match(voice, /唱歌仍需单独/);
  for (const [key, text, config] of [['qq:12345', '今天怎么样', settings], ['qq:group:1:2', '发条语音', settings],
    ['qq:12345', '发条语音', { ...settings, enabled: false }]]) {
    assert.ok(!voiceCapabilityContext(key, text, { profile, settings: config }).includes(VOICE_EXPRESSION_POLICY));
  }
});

test('only explicit new requests trigger voice; negatives, quotes and technical questions do not', () => {
  for (const text of ['发条语音', '发个语音吧', '用语音跟我说句话', '语音回复我', '想听你的声音', '别用文字，用语音回复我']) {
    assert.equal(explicitlyRequestsVoice(text), true, text);
  }
  for (const text of ['你好', '不要发语音', '不用语音回复', '不想听你的声音', '怎么发语音', '语音功能怎么设置', '你之前发过语音吗', '他说“发条语音”', '发语音\n不用了', '发语音，还是文字吧']) {
    assert.equal(explicitlyRequestsVoice(text), false, text);
  }
  assert.equal(typeof readVoiceChatSettings().enabled, 'boolean');
});

test('actual platform consumes the saved voice plan and never duplicates an already claimed voice as text', async () => {
  const source = fs.readFileSync(new URL('../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    function ', start + 10);
  for (const [requested, accepted] of [[true, true], [false, true], [true, false]]) {
    let voices = 0, texts = 0, claims = 0;
    const turns = createQqTurns(); turns.receive('qq:12345');
    const plannedTurn = { plan: { voice: requested }, claim: async () => { claims++; return accepted; }, finish() {} };
    const context = vm.createContext({ createTurnTiming, explicitlyRequestsVoice, plannedTurn, chatAgents: [{ id: 'fixture' }], chatBusy: new Set(),
      chatScheduler: createChatScheduler(), qqTurns: turns, console: { log() {} }, Promise, Date, Math, setTimeout: fn => { fn(); return 0; },
      firstReplyPause: () => 0, qqReplyBubbles: value => [value], naturalizeQqPunctuation: value => value, deliverReplyBubbles,
      readVoiceChatSettings: () => settings, deliverManualVoiceReply: async args => {
        assert.equal(args.requested, true); voices++; return { state: 'sent', receipt: { type: 'voice', messageId: 222 } };
      }, runChatTurn: async () => ({ reply: '我在呢', stickers: [], commitReply() {} }),
      send: async () => { texts++; return { ok: true, messageId: 111 }; }, sendVoice() {},
    });
    vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq","fixture","发条语音","qq:12345",send,null,"","12345",null,1,[],sendVoice,null,null,plannedTurn);', context);
    await context.chatScheduler.idle();
    assert.equal(voices, requested && accepted ? 1 : 0);
    assert.equal(texts, requested ? 0 : 1);
    assert.equal(claims, requested ? 1 : 0);
  }
});

test('the actual platform keeps original reply content while saving the normalized spoken receipt', async () => {
  const source = fs.readFileSync(new URL('../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    function ', start + 10);
  const turns = createQqTurns(); turns.receive('qq:12345');
  const commits = []; let spoken;
  const original = '**明天**15:05见。';
  const context = vm.createContext({ createTurnTiming, chatAgents: [{ id: 'fixture' }], chatBusy: new Set(),
    chatScheduler: createChatScheduler(), qqTurns: turns, console: { log() {} }, Promise, Date, Math,
    setTimeout: fn => { fn(); return 0; }, firstReplyPause: () => 0,
    plannedTurn: { plan: { voice: true }, claim: async () => true, finish() {} },
    deliverManualVoiceReply: args => deliverManualVoiceReply({ ...args, getSettings: () => settings, getProfile: () => profile,
      verifySpeech: async () => ({ state: 'matched' }),
      synthesize: async text => { spoken = text; return record; }, encode: async () => encoded }),
    runChatTurn: async (...args) => { assert.equal(args[11], true); return { reply: original, stickers: [], commitReply: (...args) => commits.push(args) }; },
    send: () => { throw Error('Confirmed voice must not send duplicate text'); }, sendVoice: async () => ({ ok: true, messageId: 222 }),
  });
  vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq","fixture","发条语音","qq:12345",send,null,"","12345",null,1,[],sendVoice,null,null,plannedTurn);', context);
  await context.chatScheduler.idle();
  assert.equal(commits.length, 1); assert.equal(commits[0][0], original);
  assert.equal(spoken, '明天十五点零五分见。'); assert.equal(commits[0][1][0].spokenText, spoken);
  assert.match(commits[0][1][0].turnId, /^[a-f0-9-]{36}$/u);
});

test('disabled, group, ordinary and oversized replies do not start the model', async () => {
  for (const override of [{ getSettings: () => ({ ...settings, enabled: false }) }, { histKey: 'qq:group:account:123' },
    { userText: '你好' }, { replyText: '长'.repeat(121) }, { replyText: 'https://example.com' }]) {
    let starts = 0;
    const result = await deliverManualVoiceReply(options({ ...override, synthesize: async () => { starts++; return record; } }));
    assert.equal(result.state, 'text');
    assert.equal(starts, 0);
  }
});

test('confirmed voice has one receipt and a single send attempt', async () => {
  let sends = 0, sending = false;
  const result = await deliverManualVoiceReply(options({ onSending: () => { sending = true; },
    sendVoice: async value => { assert.ok(sending); assert.equal(value, encoded); sends++; return { ok: true, messageId: 321 }; } }));
  assert.equal(sends, 1);
  assert.equal(result.state, 'sent');
  assert.equal(result.receipt.type, 'voice');
  assert.equal(result.receipt.messageId, 321);
});

test('one reviewed identity is required and speech approval does not approve singing', async () => {
  assert.equal(matchesReviewedVoice(identity, 'speech', profile), true);
  assert.equal(matchesReviewedVoice(identity, 'singing', profile), false);
  assert.equal(matchesReviewedVoice({ ...identity, sha256: 'changed' }, 'speech', profile), false);
  let starts = 0, sends = 0;
  const pending = { ...profile, reviews: { speech: { status: 'pending' } } };
  const stopped = await deliverManualVoiceReply(options({ getProfile: () => pending,
    synthesize: async () => { starts++; return record; } }));
  assert.equal(stopped.reason, 'voice-awaiting-review');
  assert.equal(starts, 0);
  const changed = await deliverManualVoiceReply(options({ synthesize: async () => ({ ...record, savedVoice: { ...identity, id: 'other' } }),
    sendVoice: async () => { sends++; } }));
  assert.equal(changed.state, 'text');
  assert.equal(sends, 0);
});

test('new input cancels generation; a late result cannot send', async () => {
  const turns = createQqTurns();
  turns.receive('qq:12345');
  const guard = turns.start('qq:12345');
  let finish, started, sends = 0;
  const ready = new Promise(resolve => { started = resolve; });
  const result = deliverManualVoiceReply(options({ turnGuard: guard,
    synthesize: () => { started(); return new Promise(resolve => { finish = resolve; }); },
    sendVoice: async () => { sends++; return { ok: true, messageId: 1 }; } }));
  await ready;
  turns.receive('qq:12345');
  assert.equal((await result).state, 'superseded');
  finish(record);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sends, 0);
});

test('delivery reports generation/rejection failures without inventing a receipt; uncertain delivery stops', async () => {
  assert.equal((await deliverManualVoiceReply(options({ synthesize: async () => { throw Error('failed'); } }))).state, 'text');
  assert.equal((await deliverManualVoiceReply(options({ encode: async () => { throw Error('encoding failed'); } }))).state, 'text');
  assert.equal((await deliverManualVoiceReply(options({ sendVoice: async () => ({ ok: false, state: 'failed' }) }))).state, 'text');
  for (const response of [{ ok: false, state: 'unconfirmed' }, { ok: true }]) {
    let sends = 0;
    const result = await deliverManualVoiceReply(options({ sendVoice: async () => { sends++; return response; } }));
    assert.equal(result.state, 'unconfirmed');
    assert.equal(sends, 1);
  }
});

test('timeout bounds an uncooperative model; disabling during encoding prevents send', async () => {
  let sends = 0;
  const timeout = await deliverManualVoiceReply(options({ getSettings: () => ({ ...settings, timeoutMs: 20 }),
    synthesize: () => new Promise(() => {}), sendVoice: async () => { sends++; } }));
  assert.equal(timeout.state, 'text');
  assert.equal(timeout.reason, 'generation-failed');
  let enabled = true;
  const disabled = await deliverManualVoiceReply(options({ getSettings: () => ({ ...settings, enabled }),
    encode: async () => { enabled = false; return encoded; }, sendVoice: async () => { sends++; } }));
  assert.equal(disabled.state, 'text');
  assert.equal(sends, 0);
});

test('private voice payload uses SILK and existing confirmed send handling, with fake transport only', async () => {
  let sends = 0;
  const result = await sendPrivateVoice(async (url, init) => {
    sends++;
    assert.equal(url, 'http://test.invalid/send_private_msg');
    const payload = JSON.parse(init.body);
    assert.equal(payload.user_id, 12345);
    assert.equal(payload.message[0].type, 'record');
    assert.equal(payload.message[0].data.file, 'base64://' + encoded.silk.toString('base64'));
    return { ok: true, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 987 } }) };
  }, { apiBase: 'http://test.invalid' }, 12345, encoded);
  assert.equal(result.messageId, 987);
  assert.equal(sends, 1);
});

test('installed chat branch sends no text fallback and bypasses outgoing ASR', async () => {
  const source = fs.readFileSync(new URL('../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', start);
  for (const outcome of ['sent', 'generation-failed', 'content-unconfirmed', 'rejected', 'unconfirmed', 'superseded', 'offline', 'revoked']) {
    const turns = createQqTurns();
    turns.receive('qq:12345');
    let texts = 0, voices = 0;
    const commits = [];
    const context = vm.createContext({ createTurnTiming, explicitlyRequestsVoice,
      chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), chatScheduler: createChatScheduler(), qqTurns: turns,
      console: { log() {} }, Promise, Date, Math, setTimeout: fn => { fn(); return 0; },
      firstReplyPause: () => 0, qqReplyBubbles: value => [value], naturalizeQqPunctuation: value => value,
      deliverReplyBubbles,
      readVoiceChatSettings: () => settings, qqAccounts: [], resolvePrincipal, permits,
      createMediaTransportGate: () => ({ assertReady: async () => ({ id: 'fixture-bot' }) }),
      userRegistry: { readForAccess: () => ({ owner: '99999', roles: { '12345': outcome === 'revoked' ? 'blocked' : 'user' } }) },
      deliverManualVoiceReply: args => deliverManualVoiceReply({ ...args, getSettings: () => settings, getProfile: () => profile,
        verifySpeech: async () => ({ state: outcome === 'content-unconfirmed' ? 'unconfirmed' : 'matched' }),
        ...(outcome === 'offline' ? { checkTransport: async () => { throw Object.assign(Error('offline'), { code: 'transport-unavailable' }); } } : {}),
        synthesize: async () => {
          if (outcome === 'generation-failed') throw Error('fixture failure');
          if (outcome === 'superseded') turns.receive('qq:12345');
          return record;
        }, encode: async () => encoded }),
      runChatTurn: async () => ({ reply: '嗯，我在呢。', stickers: [], commitReply: (...args) => commits.push(args) }),
      send: async () => { texts++; return { ok: true, messageId: 111 }; },
      sendVoice: async () => {
        voices++;
        if (outcome === 'rejected') return { ok: false, state: 'failed' };
        if (outcome === 'unconfirmed') return { ok: false, state: 'unconfirmed' };
        return { ok: true, messageId: 222 };
      },
    });
    vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq","fixture","发条语音","qq:12345",send,null,"","12345",null,1,[],sendVoice,{id:"fixture-bot"});', context);
    await context.chatScheduler.idle();
    assert.equal(context.chatBusy.size, 0, outcome);
    assert.equal(texts, 0, outcome);
    assert.equal(voices, ['sent', 'content-unconfirmed', 'rejected', 'unconfirmed'].includes(outcome) ? 1 : 0, outcome);
    assert.equal(commits.length, ['sent', 'content-unconfirmed'].includes(outcome) ? 1 : 0, outcome);
    if (outcome === 'content-unconfirmed') {
      assert.equal(commits[0][0], '嗯，我在呢。');
      assert.equal(voices, 1, 'outgoing speech must not depend on ASR');
      assert.equal(commits[0][1][0].contentCheck.state, 'not-run');
    }
    if (outcome === 'sent') assert.equal(commits[0][1][0].type, 'voice');
  }
});

test('continuous voice suppresses text on unavailable voice, unsuitable content and model failure; explicit text override works', async () => {
  const source = fs.readFileSync(new URL('../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', start);
  for (const outcome of ['unavailable', 'unsuitable', 'model-failed', 'missing-sender', 'text-override']) {
    const turns = createQqTurns(); turns.receive('qq:12345');
    let texts = 0, voices = 0;
    const failed = outcome === 'model-failed', override = outcome === 'text-override';
    const plannedTurn = { plan: { voice: !override && outcome !== 'unavailable' }, voiceSnapshot: { mode: 'voice' },
      claim: async () => true, finish() {} };
    const context = vm.createContext({ createTurnTiming, explicitlyRequestsVoice, voiceModeDirective,
      chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), chatScheduler: createChatScheduler(), qqTurns: turns,
      console: { log() {} }, Promise, Date, Math, setTimeout: fn => { fn(); return 0; },
      firstReplyPause: () => 0, qqReplyBubbles: value => [value], naturalizeQqPunctuation: value => value, deliverReplyBubbles,
      readVoiceChatSettings: () => settings,
      deliverManualVoiceReply: args => deliverManualVoiceReply(options({ ...args,
        synthesize: async () => { voices++; return record; } })),
      runChatTurn: async (...args) => {
        if (failed) args[10].failure('generation', { code: 'model-unavailable' });
        return { reply: outcome === 'unsuitable' ? '```js\nconst a = 1;\n```' : '嗯，我在呢。', stickers: [], commitReply() {} };
      }, send: async () => { texts++; return { ok: true, messageId: 111 }; },
      sendVoice: outcome === 'missing-sender' ? null : async () => ({ ok: true, messageId: 222 }), plannedTurn,
      text: override ? '这条用文字' : '今天怎么样',
    });
    vm.runInContext(source.slice(start, end) + '\nplatformReplyTurn("qq","fixture",text,"qq:12345",send,null,"","12345",null,1,[],sendVoice,null,null,plannedTurn);', context);
    await context.chatScheduler.idle();
    assert.equal(texts, override ? 1 : 0, outcome); assert.equal(voices, 0, outcome);
    assert.equal(context.chatBusy.size, 0, outcome);
  }
});
