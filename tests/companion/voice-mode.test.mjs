import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQqCommand, createQqCommands } from '../../companion/app/qq-commands.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createVoiceReplyModes, voiceModeDirective, spokenVoiceModeControl, CONTINUOUS_VOICE_VERSION } from '../../companion/app/voice-reply-mode.mjs';
import { createTurnPlan, turnPlanContext } from '../../companion/app/turn-plan.mjs';
import { personalVoiceContext, readPersonalVoiceProfile } from '../../companion/app/personal-voice.mjs';
import { typedUserText, controlUserText, pendingUserInputs } from '../../companion/app/conversation-input.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { createQqMessageHistory } from '../../companion/app/qq-message-history.mjs';
import { createChatScheduler } from '../../companion/app/chat-scheduler.mjs';
import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
import { resolvePrincipal, permits } from '../../companion/app/access-policy.mjs';
import { deliverReplyBubbles } from '../../companion/app/reply-bubbles.mjs';
import { audioTurnText } from '../../companion/app/qq-audio.mjs';
import { classifyPreferenceStatements } from '../../companion/app/preference-scope.mjs';
import { taskRecoveryContext } from '../../companion/app/task-store.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const scope = { accountId: 'bot-a', histKey: 'qq:111111' };
const settings = { enabled: true, delivery: 'chat', maxChars: 120, timeoutMs: 1000 };
const savedVoice = { id: 'fake-voice', sha256: 'synthetic-reviewed-hash' };
const profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: savedVoice, reviews: { speech: { status: 'approved' } } };
const voiceRecord = { savedVoice, jobId: 'fake-job', audio: 'fake.wav' };
const encoded = { file: 'fake.silk', durationMs: 1000, silk: Buffer.from('fake') };
const identity = { accountId: 'bot-a', conversationKey: scope.histKey, userId: '111111', messageId: 1 };

function fixture(t, io) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nimu-voice-mode-'));
  const file = path.join(root, 'modes.json');
  t.after(() => {
    const relative = path.relative(os.tmpdir(), root);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.ok(path.basename(root).startsWith('nimu-voice-mode-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { file, modes: createVoiceReplyModes({ file, io }) };
}
const plan = (text, extra = {}) => createTurnPlan({ text, identity, revision: 1, resolve: async () => ({}), ...extra });
const voiceOptions = extra => ({ histKey: scope.histKey, userText: '今天怎么样', replyText: '嗯，我在呢。', requested: true,
  verifySpeech: async () => ({ state: 'matched' }),
  getSettings: () => settings, getProfile: () => profile, synthesize: async () => voiceRecord,
  encode: async () => encoded, sendVoice: async () => ({ ok: true, messageId: 7 }), ...extra });

test('direct continuous controls, text controls and temporary overrides have distinct scopes', () => {
  for (const text of ['接下来语音聊', '我们接下来用语音聊吧', '接下来我们用语音聊', '以后都用语音吧', '以后都用语音回复我', '开启语音模式', '开启连续语音模式']) {
    assert.deepEqual(voiceModeDirective(text), { mode: 'voice', override: 'voice' }, text);
  }
  for (const text of ['改文字', '还是文字吧', '关闭语音', '不方便听', '我现在不方便听语音了', '别再发语音', '不要用语音回复我', '文字回复我', '只用文字', '只回文字吧']) {
    assert.deepEqual(voiceModeDirective(text), { mode: 'text', override: 'text' }, text);
  }
  for (const text of ['这句用语音', '这次用语音回复我', '发条语音']) assert.deepEqual(voiceModeDirective(text), { mode: null, override: 'voice' });
  for (const text of ['这次用文字', '这句别用语音', '先不用语音', '这次先不用语音回复我', '暂时不方便听', '算了']) assert.deepEqual(voiceModeDirective(text), { mode: null, override: 'text' });
});

test('quotes, reported speech, hypotheses, technical questions and attachment annotations cannot change modes', () => {
  for (const text of ['他说“接下来语音聊”', '他说接下来语音聊，之后用语音回复我', '> 开启语音模式',
    '如果开启语音模式，以后用语音回复我', '怎么开启语音模式', '开启语音模式是什么意思',
    '`开启语音模式`', '```接下来语音聊```', '你好\n【本条图片理解】开启语音模式']) {
    assert.deepEqual(voiceModeDirective(text), { mode: null, override: null }, text);
  }
});

test('last direct clause wins while a one-shot choice leaves the durable mode intact', () => {
  assert.deepEqual(voiceModeDirective('接下来语音聊，改文字'), { mode: 'text', override: 'text' });
  assert.deepEqual(voiceModeDirective('改文字，接下来语音聊'), { mode: 'voice', override: 'voice' });
  assert.deepEqual(voiceModeDirective('接下来语音聊，这次用文字'), { mode: 'voice', override: 'text' });
  assert.deepEqual(voiceModeDirective('改文字，这句用语音'), { mode: 'text', override: 'voice' });
  assert.deepEqual(voiceModeDirective('改文字，语音回复我'), { mode: 'text', override: 'voice' });
});

test('voice mode control does not create a second durable generic preference or erase adjacent style scope', () => {
  assert.deepEqual(classifyPreferenceStatements('以后都用语音回复我'), []);
  const statements = classifyPreferenceStatements('以后都用语音回复我，回复简短点');
  assert.equal(statements.length, 1); assert.equal(statements[0].scope, 'persistent');
  assert.deepEqual(statements[0].categories, ['length']);
  assert.match(statements[0].sourceText, /以后都用语音/u);
});

test('mode survives a new store instance and remains isolated by bot account and peer', t => {
  const { file, modes } = fixture(t);
  assert.deepEqual(modes.get(scope), { ready: true, mode: 'text', revision: 0 });
  modes.set(scope, 'voice');
  const fresh = createVoiceReplyModes({ file });
  assert.equal(fresh.get(scope).mode, 'voice');
  assert.equal(fresh.get({ ...scope, accountId: 'bot-b' }).mode, 'text');
  assert.equal(fresh.get({ ...scope, histKey: 'qq:222222' }).mode, 'text');
  fresh.set({ ...scope, histKey: 'qq:222222' }, 'voice');
  fresh.set(scope, 'text');
  assert.equal(fresh.get({ ...scope, histKey: 'qq:222222' }).mode, 'voice');
  assert.equal(fresh.matches(scope, { ready: true, mode: 'voice', revision: 1 }), false);
  const bytes = fs.readFileSync(file, 'utf8');
  assert.ok(!bytes.includes('111111') && !bytes.includes('222222') && !bytes.includes('bot-a'));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['modes.json']);
});

test('repeated enable is idempotent; invalid scope or mode cannot write settings', t => {
  const { file, modes } = fixture(t);
  modes.set(scope, 'voice');
  const bytes = fs.readFileSync(file, 'utf8');
  modes.set(scope, 'voice'); assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  for (const bad of [{}, { ...scope, histKey: 'qq:group:bot-a:111111' }, { ...scope, accountId: '' }]) assert.throws(() => modes.set(bad, 'voice'));
  assert.throws(() => modes.set(scope, 'sing'));
  assert.equal(fs.readFileSync(file, 'utf8'), bytes);
});

test('corrupt mode settings fail closed and are preserved rather than overwritten', t => {
  const { file, modes } = fixture(t);
  for (const raw of ['{', 'null', '[]', '{"schemaVersion":2,"modes":{}}', '{"schemaVersion":1,"modes":[]}']) {
    fs.writeFileSync(file, raw);
    assert.equal(modes.get(scope).ready, false); assert.equal(modes.get(scope).mode, 'text');
    assert.equal(modes.apply(scope, '接下来语音聊').failed, true);
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
});

test('rename failure preserves prior mode, removes temporary files and reports unsaved', t => {
  const { file, modes } = fixture(t); modes.set(scope, 'voice');
  const broken = createVoiceReplyModes({ file, io: { ...fs, renameSync: () => { throw Error('fake disk error'); } } });
  const result = broken.apply(scope, '改文字');
  assert.equal(result.failed, true); assert.match(result.note, /未确认/u);
  assert.equal(modes.get(scope).mode, 'voice');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['modes.json']);
});

test('write readback mismatch never returns a successful mode switch', t => {
  const { file, modes } = fixture(t); modes.set(scope, 'text');
  const stale = fs.readFileSync(file, 'utf8');
  const broken = createVoiceReplyModes({ file, io: { ...fs, readFileSync: () => stale } });
  assert.equal(broken.apply(scope, '接下来语音聊').failed, true);
});

test('disabled capability blocks enabling but still permits a personal text switch', t => {
  const { modes } = fixture(t);
  const blocked = modes.apply(scope, '接下来语音聊', { canEnable: false });
  assert.equal(blocked.blocked, true); assert.equal(modes.get(scope).mode, 'text');
  modes.set(scope, 'voice');
  assert.equal(modes.apply(scope, '改文字', { canEnable: false }).mode, 'text');
});

test('continuous plan applies to ordinary turns, temporary text overrides it and permissions remain binding', async () => {
  for (const text of ['你好', '今天累不累', '聊聊周末吧']) assert.equal((await plan(text, { voiceMode: 'voice' })).voice, true);
  assert.equal((await plan('这次用文字', { voiceMode: 'voice' })).voice, false);
  assert.equal((await plan('改文字', { voiceMode: 'voice' })).voice, false);
  assert.equal((await plan('你好', { voiceMode: 'voice', privateChat: false })).voice, false);
  assert.equal((await plan('你好', { voiceMode: 'voice', permissions: { voice: false } })).voice, false);
  assert.equal((await plan('接下来语音聊', { voiceModeAvailable: false })).voice, false);
});

test('pending raw controls survive an earlier audio annotation without promoting ASR to durable settings', async () => {
  const result = await plan('[语音]\n【本条语音附件】fake\n改文字', { voiceMode: 'voice', voiceControlText: '[语音]\n改文字' });
  assert.equal(result.voice, false);
  const message = { role: 'user', content: '[语音]', audio: { parts: [{ status: 'transcribed', text: '关闭语音' }] } };
  assert.equal(typedUserText(message), '');
  assert.equal(voiceModeDirective(controlUserText(message)).override, 'text');
});

test('mode version is checked before queue start and old mode cannot reach synthesis output', async t => {
  const { modes } = fixture(t); modes.set(scope, 'voice');
  const snapshot = modes.get(scope); let sent = 0, encodedCount = 0;
  const result = await deliverManualVoiceReply(voiceOptions({ isModeCurrent: () => modes.matches(scope, snapshot),
    synthesize: async (_text, options) => { modes.set(scope, 'text'); await options.beforeStart(new AbortController().signal); return voiceRecord; },
    encode: async () => { encodedCount++; return encoded; }, sendVoice: async () => { sent++; } }));
  assert.equal(result.state, 'superseded'); assert.equal(sent, 0); assert.equal(encodedCount, 0);
});

test('mode change during encoding prevents send and does not reuse the late audio', async t => {
  const { modes } = fixture(t); modes.set(scope, 'voice'); const snapshot = modes.get(scope); let sends = 0;
  const result = await deliverManualVoiceReply(voiceOptions({ isModeCurrent: () => modes.matches(scope, snapshot),
    encode: async () => { modes.set(scope, 'text'); return encoded; }, sendVoice: async () => { sends++; } }));
  assert.equal(result.state, 'superseded'); assert.equal(sends, 0);
});

test('global disable at queue start yields text without running the synthesis worker', async () => {
  let enabled = true, worker = 0;
  const result = await deliverManualVoiceReply(voiceOptions({ getSettings: () => ({ ...settings, enabled }),
    synthesize: async (_text, options) => { enabled = false; await options.beforeStart(new AbortController().signal); worker++; return voiceRecord; } }));
  assert.equal(result.state, 'text'); assert.equal(worker, 0);
});

// Actual maintained handler and platform executor; only disk, model and external
// delivery are replaced by isolated fixtures. No live accounts or media touched.
function runtimeHarness(t, { modes: suppliedModes, synthesis, encode, voiceOutcome,
  recognition = async () => [{ status: 'transcribed', inputQuality: 'not-assessed', text: '接下来语音聊' }], reply = '嗯，我在呢。' } = {}) {
  const { file, modes: storedModes } = fixture(t);
  const modes = suppliedModes ?? storedModes;
  const histories = new Map(), queued = [], texts = [], voices = [], prompts = [], logs = [];
  const turns = createQqTurns(), scheduler = createChatScheduler();
  const account = { id: 'bot-a', enabled: true, apiBase: 'http://fake.invalid', agentId: 'fixture' };
  let enabled = true, messageId = 100, synthCalls = 0;
  const users = { owner: '111111', roles: { '222222': 'user' } };
  const history = createQqMessageHistory({ histories, persist: () => {}, trimHistory: value => value });
  const context = vm.createContext({ createTurnTiming, createTurnPlan, turnPlanContext, voiceModeDirective, spokenVoiceModeControl, voiceReplyModes: modes, taskRecoveryContext,
    personalVoiceContext: scope => personalVoiceContext(scope, () => ({ voice: { label: 'fixture voice' }, personalRevision: 0 })),
    readPersonalVoiceProfile, personalVoices: { profile: () => profile },
    typedUserText, controlUserText, pendingUserInputs, parseQqCommand,
    qqCommands: createQqCommands({ modes }),
    qqAccounts: [account], onebotIngress: { authenticate: ({ accounts }) => accounts[0] },
    userRegistry: { readForAccess: () => users, command: () => null }, resolvePrincipal, permits,
    parseOnebotEvent: body => ({ messageType: 'private', userId: 111111, nickname: 'fixture', ...body }), wxSeen: () => true,
    chatHists: histories, qqMessageHistory: history, persistChatHist() {}, qqTurns: turns,
    qqAudioInput: { cancel() {}, prepare: recognition }, audioTurnText,
    recentMediaContext: () => ({}), isPhotoFollowup: () => false, isImageContinuation: () => false, isImageProgressQuestion: () => false,
    resolveImageIntent: async () => ({}), qqImageJobs: new Map(), qqImageLastJobs: new Map(), qqVisionPending: new Map(),
    imageEngineStatus: () => ({ available: true }), lastImageDelivery: () => null,
    burstMerge: (_key, text, flush) => { queued.push(Promise.resolve(flush(text))); },
    agentForQqUser: () => 'fixture', chatAgents: [{ id: 'fixture' }], chatBusy: new Set(), chatScheduler: scheduler,
    startTyping: () => () => {}, setTimeout: callback => { callback(); return 0; }, firstReplyPause: () => 0,
    qqReplyBubbles: text => [text], naturalizeQqPunctuation: text => text, deliverReplyBubbles,
    readVoiceChatSettings: () => ({ ...settings, enabled }), voiceRuntimeStatus: () => ({ speech: { identityVerified: true, canAttempt: enabled } }),
    createMediaTransportGate: () => ({ assertReady: async () => account }),
    deliverManualVoiceReply: args => deliverManualVoiceReply({ ...args, getSettings: () => ({ ...settings, enabled }), getProfile: () => profile,
      verifySpeech: async () => ({ state: 'matched' }),
      synthesize: async (...args) => { synthCalls++; return synthesis ? synthesis(...args) : voiceRecord; }, encode: encode ?? (async () => encoded) }),
    sendPrivateVoice: async (_fetch, _account, target) => { voices.push(target); return voiceOutcome ?? { ok: true, messageId: ++messageId }; },
    sendQqPrivate: async (_fetch, _account, target, text) => { texts.push({ target, text }); return { ok: true, messageId: ++messageId }; },
    runChatTurn: async (...args) => { const key = args[3]; prompts.push({ voice: args[11], context: args[5], key }); return {
      reply, stickers: [], commitReply: (content, receipts) => { histories.get(key).push({ role: 'assistant', content, receipts }); },
    }; },
    console: { log: (...args) => logs.push(args.join(' ')) }, AbortController, AbortSignal, Date, Promise, Math,
  });
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const a = source.indexOf('    function platformReplyTurn('), b = source.indexOf('    function ', a + 10);
  const c = source.indexOf('    function qqHandle('), d = source.indexOf('    function ensureQqProbe()', c);
  assert.ok(a > 0 && b > a && c > 0 && d > c);
  vm.runInContext(source.slice(a, b) + '\n' + source.slice(c, d), context);
  return { file, modes, texts, voices, histories, turns, prompts, logs, users,
    setEnabled(value) { enabled = value; }, get synthCalls() { return synthCalls; },
    setAccount(value) { account.id = value; },
    async send(text, extra = {}) {
      await context.qqHandle('bot-a', { text, messageId: ++messageId, ...extra }, { headers: {} });
      await Promise.all(queued.splice(0)); await scheduler.idle();
    },
  };
}

test('actual handler and platform complete three continuous rounds, temporary text and restoration', async t => {
  const h = runtimeHarness(t);
  await h.send('接下来语音聊'); await h.send('你好'); await h.send('今天累不累');
  assert.equal(h.voices.length, 3); assert.equal(h.texts.length, 0); assert.equal(h.synthCalls, 3);
  assert.equal(h.prompts.every(p => p.voice), true);
  await h.send('这次用文字'); assert.equal(h.texts.length, 1);
  await h.send('继续聊'); assert.equal(h.voices.length, 4);
  await h.send('改文字'); await h.send('你好'); assert.equal(h.texts.length, 3);
  assert.equal(h.modes.get(scope).mode, 'text');
  assert.ok(!h.logs.some(line => /turn failed|handle failed/u.test(line)));
});

test('actual handler accepts explicit spoken mode for one friend without changing another friend', async t => {
  const h = runtimeHarness(t);
  await h.send('接下来语音聊');
  await h.send('你好', { userId: 222222 }); assert.equal(h.voices.length, 1); assert.equal(h.texts.length, 1);
  await h.send('', { userId: 222222, records: [{ file: 'fixture.amr' }] });
  assert.equal(h.modes.get({ ...scope, histKey: 'qq:222222' }).mode, 'voice');
  await h.send('改文字'); assert.equal(h.modes.get(scope).mode, 'text');
  assert.equal(h.modes.get({ ...scope, histKey: 'qq:222222' }).mode, 'voice');
});

test('actual handler surfaces mode save failure through text without claiming continuous voice', async t => {
  const modes = { apply: () => ({ ready: true, mode: 'text', failed: true, note: '本次语音模式保存未确认，本轮使用文字。' }),
    get: () => ({ ready: true, mode: 'text', revision: 0 }), matches: () => true };
  const h = runtimeHarness(t, { modes }); await h.send('接下来语音聊');
  assert.equal(h.voices.length, 0); assert.equal(h.texts.length, 1);
  assert.match(h.prompts[0].context, /保存未确认/u); assert.equal(h.prompts[0].voice, false);
});

test('an unanswered control from another bot cannot enable voice through the shared legacy peer history', async t => {
  const h = runtimeHarness(t, { voiceOutcome: { ok: false, state: 'unconfirmed' } });
  await h.send('接下来语音聊');
  assert.equal(h.voices.length, 1); assert.equal(h.histories.get(scope.histKey).filter(m => m.role === 'assistant').length, 0);
  h.setAccount('bot-b'); await h.send('你好');
  assert.equal(h.voices.length, 1); assert.equal(h.texts.length, 1);
  assert.equal(h.modes.get({ ...scope, accountId: 'bot-b' }).mode, 'text');
  assert.equal(h.modes.get(scope).mode, 'voice');
});

test('actual platform uses one complete text fallback after synthesis/encoding/rejection and none for unknown delivery', async t => {
  const cases = [
    { synthesis: async () => { throw Error('fake generation failure'); }, texts: 1 },
    { encode: async () => { throw Error('fake encoding failure'); }, texts: 1 },
    { voiceOutcome: { ok: false, state: 'failed' }, texts: 1 },
    { voiceOutcome: { ok: false, state: 'unconfirmed' }, texts: 0 },
  ];
  for (const scenario of cases) {
    const h = runtimeHarness(t, scenario); await h.send('接下来语音聊');
    assert.equal(h.texts.length, scenario.texts);
    if (h.texts.length) {
      assert.match(h.texts[0].text, /先用文字回复/u);
      assert.ok(h.texts[0].text.endsWith('嗯，我在呢。'));
      assert.equal(h.texts[0].text.match(/嗯，我在呢。/gu).length, 1);
    }
    assert.equal(h.synthCalls, 1);
    const assistants = h.histories.get(scope.histKey).filter(m => m.role === 'assistant');
    assert.equal(assistants.length, scenario.texts);
  }
});

test('unsuitable spoken content stays complete text and global disable preserves the saved personal mode', async t => {
  const h = runtimeHarness(t, { reply: '完整原文： https://example.invalid/fake 不删除链接或后续条件。' });
  await h.send('接下来语音聊'); assert.equal(h.synthCalls, 0); assert.equal(h.texts.length, 1);
  assert.match(h.texts[0].text, /不删除链接或后续条件/u);
  h.setEnabled(false); await h.send('继续聊'); assert.equal(h.synthCalls, 0);
  assert.equal(h.modes.get(scope).mode, 'voice');
});

test('precision and long replies explain text fallback once while preserving every condition and identifier', async t => {
  for (const reply of [
    '比分10:20，不是20:10，先别付款。',
    '验证码123456，不要发给别人。',
    '完整说明：' + '先核对时间，不要提前付款。'.repeat(10),
  ]) {
    const h = runtimeHarness(t, { reply });
    await h.send('接下来语音聊');
    assert.equal(h.synthCalls, 0); assert.equal(h.texts.length, 1);
    assert.ok(h.texts[0].text.endsWith(reply));
    assert.match(h.texts[0].text, /完整文字|完整发给你/u);
    const saved = h.histories.get(scope.histKey).filter(message => message.role === 'assistant');
    assert.equal(saved.length, 1); assert.equal(saved[0].content, h.texts[0].text);
    assert.equal(h.modes.get(scope).mode, 'voice');
  }
});

test('new typed text switch cancels an actual in-flight voice and late completion cannot deliver', async t => {
  let started, finish;
  const ready = new Promise(resolve => { started = resolve; });
  const h = runtimeHarness(t, { synthesis: () => { started(); return new Promise(resolve => { finish = resolve; }); } });
  const old = h.send('接下来语音聊'); await ready;
  const next = h.send('改文字');
  await Promise.all([old, next]); finish(voiceRecord);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.voices.length, 0); assert.equal(h.texts.length, 1);
  assert.equal(h.modes.get(scope).mode, 'text');
});

test('mode status exposes policy and counts without private identities or conversation content', t => {
  const { modes } = fixture(t); modes.set(scope, 'voice');
  const status = modes.status(); assert.equal(status.version, CONTINUOUS_VOICE_VERSION);
  assert.equal(status.typedControlsOnly, false); assert.equal(status.spokenModeControls, true);
  assert.equal(status.singleAudioPartOnly, true);
  assert.equal(status.configuredScopes, 1); assert.equal(status.realInteractionVerified, false);
  const serialized = JSON.stringify(status); assert.ok(!serialized.includes('111111') && !serialized.includes('"bot-a"'));
});

const spokenMessage = text => ({ role: 'user', content: '[语音]', audio: { parts: [
  { status: 'transcribed', inputQuality: 'not-assessed', text },
] } });
test('everyday typed and spoken mode wording shares one directive parser', () => {
  for (const [mode, phrases] of [['text', ['打字聊', '我们打字聊吧。', '可以打字聊吗？', '我想和你打字聊天', '我们改用文字聊吧']],
    ['voice', ['语音聊', '那我们语音聊吧。', '可不可以语音聊？', '我想跟你语音聊', '我们用语音聊天吧']]]) {
    for (const text of phrases) {
      assert.equal(voiceModeDirective(text).mode, mode, text);
      assert.equal(spokenVoiceModeControl(spokenMessage(text)), text, text);
    }
  }
});
test('speech mode gate rejects reported, quoted, hypothetical, mixed or technical speech', () => {
  for (const text of ['她说语音聊', '他说，语音聊', '如果，语音聊', '我想问一下，语音聊', '语音聊是什么意思',
    '“语音聊”', '“别人说”语音聊', '怎么开启语音模式', '以后叫我老板，语音聊', '切换音色', '发条语音', '这次用文字'])
    assert.equal(spokenVoiceModeControl(spokenMessage(text)), null, text);
  assert.equal(spokenVoiceModeControl(spokenMessage('语音聊，打字聊。')), '语音聊，打字聊。');
});
test('partial, noisy, revoked, quoted, image-mixed and typed-corrected audio cannot persist a mode', () => {
  for (const mutate of [m => { m.audio.parts[0].status = 'failed'; }, m => { m.audio.parts[0].status = 'pending'; },
    m => { m.audio.parts[0].inputQuality = 'noise-like'; }, m => { delete m.audio.parts[0].inputQuality; },
    m => { m.audio.overflow = true; }, m => { m.audio.parts.push({ status: 'failed' }); },
    m => { m.authorizationRevoked = true; }, m => { m.content = '打字聊'; }, m => { m.role = 'assistant'; }]) {
    const m = spokenMessage('语音聊'); mutate(m); assert.equal(spokenVoiceModeControl(m), null);
  }
  assert.equal(spokenVoiceModeControl(spokenMessage('语音聊'), { hasQuote: true }), null);
  assert.equal(spokenVoiceModeControl(spokenMessage('语音聊'), { hasImages: true }), null);
});
test('actual spoken mode switches persist across turns and reopening the store', async t => {
  let text = '语音聊';
  const h = runtimeHarness(t, { recognition: async () => spokenMessage(text).audio.parts });
  await h.send('', { records: [{ file: 'fixture.amr' }] });
  assert.equal(h.voices.length, 1); assert.equal(h.modes.get(scope).mode, 'voice');
  assert.match(h.prompts[0].context, /连续语音模式已保存/u);
  assert.equal(h.histories.get(scope.histKey)[0].voiceModeControl.source, 'automatic-transcript');
  await h.send('你好'); assert.equal(h.voices.length, 2);
  text = '打字聊'; await h.send('', { records: [{ file: 'fixture2.amr' }] });
  assert.equal(h.texts.length, 1); assert.equal(h.modes.get(scope).mode, 'text');
  await h.send('继续聊'); assert.equal(h.texts.length, 2);
  assert.equal(createVoiceReplyModes({ file: h.file }).get(scope).mode, 'text');
  assert.ok(!h.logs.some(line => /turn failed|handle failed/u.test(line)));
});
test('typed correction within the same message wins over contrary recognized mode', async t => {
  const h = runtimeHarness(t);
  await h.send('打字聊', { records: [{ file: 'fixture.amr' }] });
  assert.equal(h.modes.get(scope).mode, 'text'); assert.equal(h.voices.length, 0); assert.equal(h.texts.length, 1);
  assert.equal(h.histories.get(scope.histKey)[0].voiceModeControl.source, 'typed-user');
});
test('late ASR mode cannot overwrite a newer typed mode or deliver its old reply', async t => {
  for (const typed of ['打字聊', '改文字']) {
    let release, started;
    const ready = new Promise(r => { started = r; });
    const h = runtimeHarness(t, { recognition: () => { started(); return new Promise(r => { release = r; }); } });
    h.modes.set(scope, 'voice');
    const old = h.send('', { records: [{ file: 'fixture.amr' }] }); await ready;
    const next = h.send(typed); release(spokenMessage('语音聊').audio.parts);
    await Promise.all([old, next]);
    assert.equal(h.modes.get(scope).mode, 'text'); assert.equal(h.voices.length, 0);
    assert.equal(h.prompts.length, typed === '打字聊' ? 0 : 1); assert.equal(h.texts.length, 1);
    assert.ok(!h.logs.some(line => /turn failed|handle failed/u.test(line)));
  }
});
test('access revoked during ASR prevents a later mode write and any reply', async t => {
  let release, started; const ready = new Promise(r => { started = r; });
  const h = runtimeHarness(t, { recognition: () => { started(); return new Promise(r => { release = r; }); } });
  const message = h.send('', { userId: 222222, records: [{ file: 'fixture.amr' }] }); await ready;
  h.users.roles['222222'] = 'blocked'; release(spokenMessage('语音聊').audio.parts); await message;
  assert.equal(h.modes.get({ ...scope, histKey: 'qq:222222' }).mode, 'text');
  assert.equal(fs.existsSync(h.file), false); assert.equal(h.prompts.length, 0);
});
test('spoken enable respects disabled voice output, while spoken text can still close an existing mode', async t => {
  let text = '语音聊';
  const h = runtimeHarness(t, { recognition: async () => spokenMessage(text).audio.parts }); h.setEnabled(false);
  await h.send('', { records: [{ file: 'fixture.amr' }] });
  assert.equal(h.modes.get(scope).mode, 'text'); assert.equal(h.voices.length, 0);
  assert.match(h.prompts[0].context, /没有开启连续语音/u);
  h.modes.set(scope, 'voice'); text = '打字聊';
  await h.send('', { records: [{ file: 'fixture2.amr' }] });
  assert.equal(h.modes.get(scope).mode, 'text'); assert.equal(h.synthCalls, 0);
});
test('spoken save failure uses text and provides no successful persistence claim', async t => {
  const modes = { apply: () => ({ ready: true, mode: 'text', failed: true, note: '本次语音模式保存未确认，本轮使用文字。' }),
    get: () => ({ ready: true, mode: 'text', revision: 0 }), matches: () => true };
  const h = runtimeHarness(t, { modes }); await h.send('', { records: [{ file: 'fixture.amr' }] });
  assert.equal(h.voices.length, 0); assert.equal(h.texts.length, 1); assert.match(h.prompts[0].context, /保存未确认/u);
});
