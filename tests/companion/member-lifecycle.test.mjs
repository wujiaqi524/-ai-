import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { setTimeout as sleep } from 'node:timers/promises';
import { createUserRegistry } from '../../companion/app/user-registry.mjs';
import { createAccessLease } from '../../companion/app/access-policy.mjs';
import { createVoiceReplyModes } from '../../companion/app/voice-reply-mode.mjs';
import { createPersonalVoices } from '../../companion/app/personal-voice.mjs';
import { conversationGuidance } from '../../companion/app/conversation-guidance.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
import { createChatScheduler } from '../../companion/app/chat-scheduler.mjs';
import { deliverReplyBubbles } from '../../companion/app/reply-bubbles.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
import { createTurnCollector } from '../../companion/app/turn-taking.mjs';
import { createQqMessageHistory } from '../../companion/app/qq-message-history.mjs';
import { pendingUserInputs } from '../../companion/app/conversation-input.mjs';
import { buildDialogueContext } from '../../companion/app/dialogue-context.mjs';

globalThis.fetch = () => { throw Error('No live network'); };
const ids = ['111111', '222222', '333333'];
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nimu-members-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'users.json'), ownerFile = path.join(root, 'owner.json');
  fs.writeFileSync(ownerFile, JSON.stringify({ schemaVersion: 1, owner: ids[0] }));
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, revision: 1, owner: ids[0], defaultRole: 'guest',
    roles: { [ids[1]]: 'user', [ids[2]]: 'user' }, memberScopes: { [ids[1]]: ['bot-a'], [ids[2]]: ['bot-a'] },
    agents: { [ids[1]]: 'own-agent' }, nicks: { [ids[1]]: 'original' }, grants: {} }));
  const registry = createUserRegistry({ file, ownerFile });
  const command = text => registry.command({ userId: ids[0], accountId: 'bot-a', authenticated: true, text });
  const scope = id => ({ accountId: 'bot-a', histKey: 'qq:' + id });
  const lease = (id = ids[1]) => registry.captureAccess({ userId: id, accountId: 'bot-a' });
  return { root, file, registry, command, scope, lease };
}

test('remove then re-add between permission checks never revives an admitted request', t => {
  const f = fixture(t), old = f.lease(), other = f.lease(ids[2]);
  assert.equal(old(), true);
  assert.equal(f.command('/del ' + ids[1]).ok, true);
  assert.equal(f.command('/add ' + ids[1]).ok, true);
  assert.equal(old(), false); assert.equal(other(), true); assert.equal(f.lease()(), true);
  assert.equal(f.registry.read().accessEpochs[ids[1]], 2);
  assert.equal(f.registry.read().agents[ids[1]], 'own-agent'); assert.equal(f.registry.read().nicks[ids[1]], 'original');
});
test('nickname changes, unrelated friends and no-op roles do not invalidate another person', t => {
  const f = fixture(t), own = f.lease();
  f.registry.transact(current => { current.nicks[ids[1]] = 'corrected'; });
  assert.equal(own(), true);
  f.command('/del ' + ids[2]); assert.equal(own(), true);
  f.command('/add ' + ids[1]); assert.equal(own(), true);
});
test('account scope and capability changes invalidate only the affected person, corrupt epoch data fails closed', t => {
  const f = fixture(t), old = f.lease(), other = f.lease(ids[2]);
  f.registry.transact(current => { current.memberScopes[ids[1]] = ['bot-b']; });
  assert.equal(old(), false); assert.equal(other(), true); assert.equal(f.lease()(), false);
  const users = f.registry.read(); users.accessEpochs[ids[1]] = -1; fs.writeFileSync(f.file, JSON.stringify(users));
  assert.equal(f.registry.readForAccess().unavailable, true); assert.equal(other(), false);
});
test('unreadable permissions revoke a lease permanently, even after a later repair', t => {
  const f = fixture(t), old = f.lease(), saved = fs.readFileSync(f.file);
  fs.writeFileSync(f.file, 'broken'); assert.equal(old(), false);
  fs.writeFileSync(f.file, saved); assert.equal(old(), false); assert.equal(f.lease()(), true);
});

test('three peers persist different voices, names, reply lengths and modes, while corrections affect only their own category', t => {
  const f = fixture(t), voiceFile = path.join(f.root, 'voices.json'), modeFile = path.join(f.root, 'modes.json');
  const profile = { schemaVersion: 2, revision: 1, voice: { id: 'default' },
    voices: ['default', 'sweet', 'casual'].map(id => ({ id, label: id, sha256: id, enabled: true, technicalVerified: true })) };
  const voices = createPersonalVoices({ file: voiceFile, getProfile: () => structuredClone(profile) });
  const modes = createVoiceReplyModes({ file: modeFile });
  for (const [index, id] of ids.entries()) {
    conversationGuidance(id, `以后叫我“小名${index}”，回复${index === 1 ? '详细' : '简短'}一点`, f.root, { now: 1800000000000 + index });
    voices.select(f.scope(id), profile.voices[index].id, { expectedRevision: voices.profile(f.scope(id)).revision });
    modes.set(f.scope(id), index === 1 ? 'text' : 'voice');
  }
  conversationGuidance(ids[1], '以后叫我“新名字”，回复简短一点', f.root, { now: 1800000000100 });
  conversationGuidance(ids[2], '这次回复详细一点', f.root, { now: 1800000000200 });
  const reopened = createPersonalVoices({ file: voiceFile, getProfile: () => structuredClone(profile) });
  for (const [index, id] of ids.entries()) {
    const guidance = conversationGuidance(id, '你好', f.root, { now: 1800000001000 });
    assert.match(guidance, new RegExp(index === 1 ? '新名字' : '小名' + index));
    assert.doesNotMatch(guidance, /小名1|回复详细一点/u);
    for (const other of ids.filter(value => value !== id)) assert(!guidance.includes(other));
    assert.equal(reopened.profile(f.scope(id)).voice.id, profile.voices[index].id);
    assert.equal(createVoiceReplyModes({ file: modeFile }).get(f.scope(id)).mode, index === 1 ? 'text' : 'voice');
  }
  assert.equal(reopened.profile({ ...f.scope(ids[1]), accountId: 'bot-b' }).voice.id, 'default');
  assert.equal(profile.voice.id, 'default');
});

test('authorization polling aborts in-flight synthesis and re-admission only permits a fresh turn', { timeout: 2000 }, async t => {
  const keepAlive = setInterval(() => {}, 1000); t.after(() => clearInterval(keepAlive));
  const f = fixture(t), turns = createQqTurns(), scope = 'qq:' + ids[1], entered = deferred();
  const guard = turns.start(scope, null, { allowed: f.lease(), pollMs: 10 });
  const identity = { id: 'fixture', sha256: 'synthetic' };
  let synthesisSignal, sends = 0;
  const pending = deliverManualVoiceReply({ histKey: scope, requested: true, replyText: '我在。', turnGuard: guard,
    verifySpeech: async () => ({ state: 'matched' }),
    getSettings: () => ({ enabled: true, maxChars: 120, delivery: 'chat', timeoutMs: 1000 }),
    getProfile: () => ({ schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: identity, reviews: { speech: { status: 'approved' } } }),
    synthesize: async (_text, options) => { synthesisSignal = options.signal; entered.resolve(); return new Promise(() => {}); },
    encode: async () => ({}), sendVoice: async () => { sends++; return { ok: true, messageId: 1 }; } });
  await entered.promise;
  f.command('/del ' + ids[1]); f.command('/add ' + ids[1]);
  const result = await pending;
  assert.equal(result.state, 'superseded'); assert.equal(synthesisSignal.aborted, true); assert.equal(sends, 0);
  turns.finish(scope, guard);
  const next = turns.start(scope, null, { allowed: f.lease(), pollMs: 10 });
  assert.equal(next.isCurrent(), true); turns.finish(scope, next);
});

test('actual queued reply after remove/re-add skips generation, settles its task and leaves a fresh request usable', async t => {
  const f = fixture(t), scheduler = createChatScheduler({ concurrency: 1 }), gate = deferred();
  let models = 0, sends = 0; const settled = [];
  const plannedTurn = { plan: { voice: false }, allowed: f.lease(), settle: async outcome => settled.push(outcome) };
  const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const begin = source.indexOf('    function platformReplyTurn('), end = source.indexOf('    async function feishuHandle', begin);
  const context = vm.createContext({ createTurnTiming, chatAgents: [{ id: 'fixture' }], chatBusy: new Set(),
    chatScheduler: scheduler, qqTurns: createQqTurns(), plannedTurn, Promise, Math, Date, setTimeout: fn => fn(),
    console: { log() {} }, runChatTurn: async () => { models++; return { reply: 'fixture', stickers: [] }; },
    firstReplyPause: () => 0, qqReplyBubbles: text => [text], naturalizeQqPunctuation: text => text,
    deliverReplyBubbles: (pieces, options) => deliverReplyBubbles(pieces, { ...options, pause: async () => {} }),
    send: async () => { sends++; return { ok: true, messageId: sends }; } });
  vm.runInContext(source.slice(begin, end), context);
  const dispatch = () => vm.runInContext('platformReplyTurn("qq","fixture","text","qq:222222",send,null,"",null,null,null,[],null,null,null,plannedTurn);', context);
  scheduler.enqueue('block', () => gate.promise); dispatch();
  f.command('/del ' + ids[1]); f.command('/add ' + ids[1]); gate.resolve(); await scheduler.idle();
  assert.equal(models, 0); assert.equal(sends, 0); assert.deepEqual(settled, ['superseded']);
  context.plannedTurn = { plan: { voice: false }, allowed: f.lease() }; dispatch(); await scheduler.idle();
  assert.equal(models, 1); assert.equal(sends, 1); assert.equal(context.chatBusy.size, 0);
});

test('finishing an authorization guard removes its polling timer', async () => {
  let checks = 0;
  const turns = createQqTurns(), token = turns.start('fixture', null, { allowed: () => { checks++; return true; }, pollMs: 5 });
  turns.finish('fixture', token); const before = checks; await sleep(20); assert.equal(checks, before);
});

test('collection, queued merge and prompt view exclude old admitted text after re-admission without deleting raw history', async t => {
  const f = fixture(t), oldAllowed = f.lease(), collected = deferred();
  const keepAlive = setInterval(() => {}, 1000); t.after(() => clearInterval(keepAlive));
  const collect = createTurnCollector({ quietMs: 5, maxMs: 100 });
  collect('peer', 'REVOKED_REQUEST', value => collected.resolve(value), { allowed: oldAllowed });
  f.command('/del ' + ids[1]); f.command('/add ' + ids[1]);
  collect('peer', 'FRESH_REQUEST', value => collected.resolve(value), { allowed: f.lease() });
  assert.equal(await collected.promise, 'FRESH_REQUEST');
  const turns = createQqTurns(), settled = [];
  turns.enqueue('peer', { text: 'REVOKED_REQUEST', incomingRevision: 1, plannedTurn: { allowed: oldAllowed, settle: state => settled.push(state) } });
  turns.enqueue('peer', { text: 'FRESH_REQUEST', incomingRevision: 2, plannedTurn: { allowed: f.lease() } });
  await turns.ready('peer'); assert.equal(turns.take('peer').text, 'FRESH_REQUEST'); assert.deepEqual(settled, ['superseded']);
  const histories = new Map(), input = createQqMessageHistory({ histories, persist() {}, trimHistory: h => h });
  input.receive('peer', { text: 'REVOKED_REQUEST', messageId: 1 }, 'bot-a', { accessEpoch: 0 });
  input.receive('peer', { text: 'FRESH_REQUEST', messageId: 2 }, 'bot-a', { accessEpoch: 2 });
  const history = histories.get('peer');
  assert.equal(history.length, 2); assert.equal(history[0].content, 'REVOKED_REQUEST');
  assert.equal(history[0].authorizationRevoked, true);
  assert.equal(pendingUserInputs(history).length, 1);
  assert.doesNotMatch(JSON.stringify(buildDialogueContext(history)), /REVOKED_REQUEST/u);
  assert.match(JSON.stringify(buildDialogueContext(history)), /FRESH_REQUEST/u);
});
