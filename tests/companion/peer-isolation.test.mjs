import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { parseQqCommand } from '../../companion/app/qq-commands.mjs';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { exclusiveQqAgent, isolatedQqPromptAgent, peerIsolationStatus, inspectQqBindings } from '../../companion/app/peer-isolation.mjs';
import { createQqSoul, qqSoul } from '../../companion/app/agentsoul/qq-bridge.mjs';
import { conversationGuidance } from '../../companion/app/conversation-guidance.mjs';
import { createVoiceReplyModes } from '../../companion/app/voice-reply-mode.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { createQqMessageHistory } from '../../companion/app/qq-message-history.mjs';
import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
import { createTurnPlan, turnPlanContext } from '../../companion/app/turn-plan.mjs';
import { personalVoiceContext, readPersonalVoiceProfile } from '../../companion/app/personal-voice.mjs';
import { resolvePrincipal, permits } from '../../companion/app/access-policy.mjs';
import { pendingUserInputs, typedUserText, controlUserText } from '../../companion/app/conversation-input.mjs';
import { voiceModeDirective, spokenVoiceModeControl } from '../../companion/app/voice-reply-mode.mjs';
import { audioTurnText } from '../../companion/app/qq-audio.mjs';
import { taskRecoveryContext } from '../../companion/app/task-store.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
after(() => qqSoul.close());
const ids = ['111111', '222222', '333333'];
const users = () => ({ schemaVersion: 1, revision: 1, owner: ids[0], roles: { [ids[1]]: 'user', [ids[2]]: 'user' }, agents: {}, nicks: {} });
const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const settle = async () => { await new Promise(resolve => setImmediate(resolve)); };
const user = (content, ts) => ({ role: 'user', content, ts });

function directory(t, close = () => {}) {
  const work = fileURLToPath(new URL('../../companion/app/work/', import.meta.url));
  const root = fs.mkdtempSync(path.join(work, 'peer-isolation-test-'));
  t.after(() => { close(); const relative = path.relative(work, root); assert.ok(relative.startsWith('peer-isolation-test-') && !relative.includes('..')); fs.rmSync(root, { recursive: true, force: true }); });
  return root;
}
function soulFixture(t, loadUsers = users) {
  let bridge;
  const root = directory(t, () => bridge?.close()); fs.mkdirSync(path.join(root, 'shared'));
  fs.writeFileSync(path.join(root, 'shared', 'IDENTITY.md'), 'PUBLIC_ROLE');
  fs.writeFileSync(path.join(root, 'shared', 'SOUL.md'), 'PUBLIC_VALUES');
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ nightFrom: 0, nightTo: 24, distillThreshold: 1, dailyDistillCap: 5 }));
  bridge = createQqSoul({ root, loadUsers, now: () => 1800000000000, log() {} });
  return { root, bridge };
}

function bindingHarness({ cfg = users(), agents = [], failWrite = false } = {}) {
  const histories = new Map(), logs = [];
  const start = source.indexOf('    function agentForQqUser('), end = source.indexOf('    function qqHandle(', start);
  const context = vm.createContext({ exclusiveQqAgent, chatAgents: agents, chatHists: histories, Date,
    userRegistry: { read: () => structuredClone(cfg), transact: (change, options) => {
      assert.equal(options.expectedRevision, cfg.revision);
      if (failWrite) throw Error('fake disk error'); const next = structuredClone(cfg); change(next); next.revision++; cfg = next; return next;
    } }, fs: { readFileSync: file => file.includes('persona-base') ? 'PUBLIC_BASE' : 'OWNER_PRIVATE_PERSONA' },
    whoHeader: (uid, _nick, owner) => JSON.stringify({ uid, owner }), persistChatAgents() {}, console: { log: (...args) => logs.push(args) },
  });
  vm.runInContext(source.slice(start, end) + '\nglobalThis.bind = agentForQqUser;', context);
  return { bind: (uid, nick = 'fixture') => context.bind(uid, 'shared-fallback', nick), agents, histories, logs, config: () => cfg };
}

test('exclusive binding accepts one peer and refuses shared, duplicate, foreign-tagged or mismatched canonical roles', () => {
  const cfg = users(); cfg.agents[ids[0]] = 'custom';
  const agent = { id: 'custom', persona: 'private' }; assert.equal(exclusiveQqAgent(ids[0], cfg, [agent]), agent);
  cfg.agents[ids[1]] = 'custom'; assert.equal(exclusiveQqAgent(ids[0], cfg, [agent]), null);
  delete cfg.agents[ids[1]]; assert.equal(exclusiveQqAgent(ids[0], cfg, [agent, { ...agent }]), null);
  assert.equal(exclusiveQqAgent(ids[0], cfg, [{ ...agent, qqUserId: ids[1] }]), null);
  cfg.agents[ids[0]] = 'ag-qq-' + ids[1]; assert.equal(exclusiveQqAgent(ids[0], cfg, [{ id: cfg.agents[ids[0]] }]), null);
});

test('actual binding creates independent agents and preserves one peer nickname without changing another', () => {
  const h = bindingHarness(); const agents = ids.map((id, i) => h.bind(id, 'nickname-' + i));
  assert.equal(new Set(agents).size, 3); assert.equal(h.agents.length, 3);
  assert.match(h.agents[0].persona, /OWNER_PRIVATE_PERSONA/u);
  for (const agent of h.agents.slice(1)) assert.doesNotMatch(agent.persona, /OWNER_PRIVATE_PERSONA/u);
  assert.equal(h.bind(ids[1], 'new-platform-display-name'), agents[1]);
  assert.deepEqual(structuredClone(h.config().nicks), { '111111': 'nickname-0', '222222': 'nickname-1', '333333': 'nickname-2' });
});

test('actual binding conflict never falls back to another person or mutates their state', () => {
  const cfg = users(); cfg.agents = { '111111': 'shared', '222222': 'shared' };
  const agents = [{ id: 'shared', persona: 'OWNER_PRIVATE' }], before = structuredClone(agents);
  const h = bindingHarness({ cfg, agents });
  assert.equal(h.bind(ids[0]), null); assert.equal(h.bind(ids[1]), null);
  assert.deepEqual(agents, before); assert.equal(h.histories.size, 0); assert.deepEqual(h.config(), cfg);
});

test('canonical role collision preserves its previous history and a failed registry save leaves no staged role', () => {
  const h = bindingHarness({ agents: [{ id: 'ag-qq-' + ids[1], persona: 'orphan-role' }] });
  h.histories.set('ag-qq-' + ids[1], [user('previous-private-history', 1)]);
  assert.equal(h.bind(ids[1]), null); assert.equal(h.histories.get('ag-qq-' + ids[1])[0].content, 'previous-private-history');
  const failed = bindingHarness({ failWrite: true });
  assert.equal(failed.bind(ids[1]), null); assert.equal(failed.agents.length, 0); assert.equal(failed.histories.size, 0);
});

test('private prompt falls back to shared public role when memory is absent or belongs to another peer', () => {
  const agent = { id: 'fixture', persona: 'OWNER_PRIVATE_PERSONA' };
  for (const soul of [null, { uid: ids[0], persona: 'OWNER_PRIVATE_MEMORY' }]) {
    const result = isolatedQqPromptAgent(agent, soul, ids[1], 'PUBLIC_ROLE');
    assert.doesNotMatch(result.persona, /OWNER_PRIVATE/u); assert.match(result.persona, /PUBLIC_ROLE/u); assert.match(result.persona, /222222/u);
  }
  assert.match(isolatedQqPromptAgent(agent, { uid: ids[1], persona: 'FRIEND_PRIVATE' }, ids[1]).persona, /FRIEND_PRIVATE/u);
  assert.equal(agent.persona, 'OWNER_PRIVATE_PERSONA');
});

test('public QQ prompt receives no private persona even when the configured default agent is private', () => {
  const result = isolatedQqPromptAgent({ id: 'private-agent', persona: 'OWNER_PRIVATE_PERSONA' }, null, null, 'PUBLIC_ROLE');
  assert.doesNotMatch(result.persona, /OWNER_PRIVATE/u); assert.match(result.persona, /当前公开聊天/u);
});

test('three real SQLite stores recall only their own facts and private profile across reopening', async t => {
  const { root, bridge } = soulFixture(t);
  for (const [index, uid] of ids.entries()) {
    const folder = path.join(root, 'users', uid); fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'USER.md'), 'PROFILE_' + index);
    bridge.prepare(uid, [user('我的私人暗号是 SECRET_' + index, 1800000000000 + index)]);
    bridge.recordReply(uid, { role: 'assistant', content: 'recorded', ts: 1800000000100 + index });
  }
  const payloads = [];
  const distilled = await bridge.nightly(async (_system, input) => {
    payloads.push(input); const index = [0, 1, 2].find(i => input.includes('SECRET_' + i));
    assert.equal([0, 1, 2].filter(i => input.includes('SECRET_' + i)).length, 1);
    return JSON.stringify({ memories: [{ type: 'persona', content: '私人暗号 DISTILLED_' + index, priority: 80, action: 'new' }] });
  });
  assert.equal(distilled.results.length, 3); assert.equal(payloads.length, 3);
  bridge.close();
  const fresh = createQqSoul({ root, loadUsers: users, now: () => 1800000001000, log() {} });
  try {
    for (const [index, uid] of ids.entries()) {
      const context = fresh.prepare(uid, [user('关于我的资料和私人暗号', 1800000001000)]);
      const text = JSON.stringify(context); assert.match(text, new RegExp('PROFILE_' + index)); assert.match(text, new RegExp('DISTILLED_' + index));
      for (const other of [0, 1, 2].filter(i => i !== index)) assert.doesNotMatch(text, new RegExp('PROFILE_' + other + '|SECRET_' + other + '|DISTILLED_' + other));
    }
    assert.equal(fresh.publicPersona(), 'PUBLIC_ROLE\nPUBLIC_VALUES');
  } finally { fresh.close(); }
});

test('three users keep independent durable nicknames, temporary preference overrides and voice modes after reread', t => {
  const root = directory(t), modeFile = path.join(root, 'modes.json'); const modes = createVoiceReplyModes({ file: modeFile });
  for (const [index, uid] of ids.entries()) {
    conversationGuidance(uid, '以后叫我“小名' + index + '”', root, { now: 1800000000000 });
    modes.set({ accountId: 'bot-a', histKey: 'qq:' + uid }, index === 1 ? 'text' : 'voice');
  }
  conversationGuidance(ids[0], '这次详细点', root, { now: 1800000000100 });
  const fresh = createVoiceReplyModes({ file: modeFile });
  for (const [index, uid] of ids.entries()) {
    const guidance = conversationGuidance(uid, '你好', root, { now: 1800000001000 });
    assert.match(guidance, new RegExp('小名' + index)); assert.doesNotMatch(guidance, /这次详细点/u);
    for (const other of [0, 1, 2].filter(i => i !== index)) assert.doesNotMatch(guidance, new RegExp('小名' + other));
    assert.equal(fresh.get({ accountId: 'bot-a', histKey: 'qq:' + uid }).mode, index === 1 ? 'text' : 'voice');
  }
});

test('nightly authorization revoked during model work discards late memory and keeps raw messages undistilled', async t => {
  let cfg = users(); const { bridge } = soulFixture(t, () => cfg);
  bridge.prepare(ids[1], [user('我喜欢 PRIVATE_FRIEND_ITEM', 1800000000000)]);
  bridge.recordReply(ids[1], { role: 'assistant', content: 'recorded', ts: 1800000000001 });
  const before = bridge.status().users.find(row => row.uid === ids[1]);
  const result = await bridge.nightly(async () => {
    cfg = { ...cfg, roles: { ...cfg.roles, [ids[1]]: 'blocked' } };
    return JSON.stringify({ memories: [{ type: 'persona', content: 'LATE_PRIVATE_MEMORY', priority: 80, action: 'new' }] });
  });
  const after = bridge.status().users.find(row => row.uid === ids[1]);
  assert.equal(result.results[0].skipped, 'error');
  assert.equal(after.distilledCount, before.distilledCount); assert.equal(after.undistilledCount, before.undistilledCount);
  assert.equal(bridge.prepare(ids[1], [user('记得我什么', 1800000000002)]), null);
});

test('remove and re-add before a nightly model returns cannot save the old pending distillation', async t => {
  let cfg = users(); const { bridge } = soulFixture(t, () => cfg);
  bridge.prepare(ids[1], [user('我喜欢 PRIVATE_STABLE_FACT', 1800000000000)]);
  bridge.recordReply(ids[1], { role: 'assistant', content: 'recorded', ts: 1800000000001 });
  const before = bridge.status().users.find(row => row.uid === ids[1]);
  const result = await bridge.nightly(async () => {
    // Two committed membership transitions occurred while the model was away.
    // At completion the role is back to user, but the admitted epoch is stale.
    cfg = { ...cfg, accessEpochs: { [ids[1]]: 2 } };
    return JSON.stringify({ memories: [{ type: 'persona', content: 'LATE_REVOKED_MEMORY', priority: 80, action: 'new' }] });
  });
  const after = bridge.status().users.find(row => row.uid === ids[1]);
  assert.equal(result.results[0].skipped, 'error');
  assert.equal(after.distilledCount, before.distilledCount); assert.equal(after.undistilledCount, before.undistilledCount);
  assert.doesNotMatch(JSON.stringify(bridge.prepare(ids[1], [user('我的资料', 1800000001000)])), /LATE_REVOKED_MEMORY/u);
});

test('overlapping nightly requests share a single run and release the guard after failure', async t => {
  const { bridge } = soulFixture(t); bridge.prepare(ids[0], [user('我喜欢 SYNTHETIC_ITEM', 1800000000000)]);
  bridge.recordReply(ids[0], { role: 'assistant', content: 'recorded', ts: 1800000000001 });
  const started = deferred(), gate = deferred(); let calls = 0;
  const first = bridge.nightly(async () => { calls++; started.resolve(); await gate.promise; throw Error('synthetic unavailable'); });
  await started.promise;
  assert.equal((await bridge.nightly(() => { calls++; })).skipped, 'busy'); assert.equal(calls, 1);
  gate.resolve(); await first;
  const next = await bridge.nightly(async () => '{"memories":[]}'); assert.notEqual(next.skipped, 'busy');
});

function ingressHarness(t, { binding = uid => 'agent-' + uid } = {}) {
  const root = directory(t), cfg = users(), histories = new Map(), turns = createQqTurns();
  const inputs = createQqMessageHistory({ histories, persist: () => {}, trimHistory: x => x });
  const modes = createVoiceReplyModes({ file: path.join(root, 'modes.json') });
  const replies = [], queue = [], cancelled = [], jobs = new Map(), gates = new Map(), notices = [];
  let messageId = 1;
  const context = vm.createContext({ createTurnTiming, createTurnPlan, turnPlanContext, voiceModeDirective, spokenVoiceModeControl, voiceReplyModes: modes, taskRecoveryContext,
    personalVoiceContext: scope => personalVoiceContext(scope, () => ({ voice: { label: 'fixture voice' }, personalRevision: 0 })),
    readPersonalVoiceProfile, personalVoices: { profile: () => ({ voice: { id: 'fixture-voice', label: 'fixture voice' } }) },
    typedUserText, controlUserText, pendingUserInputs, qqTurns: turns, qqMessageHistory: inputs, chatHists: histories,
    qqAccounts: [{ id: 'bot-a', enabled: true, apiBase: 'http://synthetic.invalid', agentId: 'public' }],
    onebotIngress: { authenticate: ({ accounts }) => accounts[0] }, userRegistry: { readForAccess: () => cfg, command: () => null },
    resolvePrincipal, permits, wxSeen: () => true, parseOnebotEvent: body => ({ messageType: 'private', nickname: 'fixture', ...body }),
    readVoiceChatSettings: () => ({ enabled: true }), voiceRuntimeStatus: () => ({ speech: { identityVerified: true, canAttempt: true } }), persistChatHist() {},
    qqAudioInput: { cancel: key => { cancelled.push(key); gates.get(key)?.resolve([]); }, prepare: key => {
      const gate = deferred(); gates.set(key, gate); return gate.promise;
    } }, audioTurnText,
    qqImageJobs: jobs, qqImageLastJobs: new Map(), qqVisionPending: new Map(),
    parseQqCommand, recentMediaContext: () => ({}), isPhotoFollowup: () => false, isImageContinuation: () => false,
    isImageProgressQuestion: () => false, resolveImageIntent: async () => ({}),
    burstMerge: (_key, text, callback) => queue.push(Promise.resolve(callback(text))),
    imageEngineStatus: () => ({ available: true }), lastImageDelivery: () => null,
    agentForQqUser: binding, platformReplyTurn: (...args) => replies.push(args),
    sendQqPrivate: async (_fetch, _account, uid, text) => { notices.push({ uid, text }); return { ok: true, messageId: 999 }; },
    console: { log() {} }, AbortController, AbortSignal, Date, Promise,
  });
  const start = source.indexOf('    function qqHandle('), end = source.indexOf('    function ensureQqProbe()', start);
  vm.runInContext(source.slice(start, end), context);
  return { histories, modes, turns, replies, jobs, cancelled, gates, notices,
    send: (uid, text, extra = {}) => context.qqHandle('bot-a', { userId: +uid, text, messageId: messageId++, ...extra }, { headers: {} }),
    flush: async () => { await Promise.all(queue.splice(0)); await settle(); },
  };
}

test('actual ingress interleaves three peers without merging text, plans, voice modes or private history', async t => {
  const h = ingressHarness(t);
  await Promise.all(ids.map((id, index) => h.send(id, index === 0 ? '接下来语音聊' : 'private-fact-' + index))); await h.flush();
  assert.equal(h.replies.length, 3);
  for (const uid of ids) assert.equal(h.histories.get('qq:' + uid).length, 1);
  for (const args of h.replies) {
    assert.equal(args[1], 'agent-' + args[7]); assert.equal(args[3], 'qq:' + args[7]);
    assert.equal(args[14].plan.voice, args[7] === ids[0]);
    assert.equal(args[14].voiceScope.histKey, 'qq:' + args[7]);
  }
  await h.send(ids[1], '改文字'); await h.flush(); assert.equal(h.modes.get({ accountId: 'bot-a', histKey: 'qq:' + ids[0] }).mode, 'voice');
});

test('one peer cancels only their image job and cannot invalidate another peer voice guard', async t => {
  const h = ingressHarness(t), controllers = ids.map(() => new AbortController());
  for (const [index, uid] of ids.entries()) h.jobs.set(uid, { jobId: 'fixture-' + index, controller: controllers[index] });
  for (const uid of ids) h.turns.receive('qq:' + uid);
  const other = h.turns.start('qq:' + ids[1]);
  await h.send(ids[0], '算了'); await h.flush();
  assert.equal(controllers[0].signal.aborted, true); assert.equal(controllers[1].signal.aborted, false); assert.equal(controllers[2].signal.aborted, false);
  assert.equal(other.isCurrent(), true); assert.equal(other.signal.aborted, false);
});

test('ASR cancellation is scoped to the sender while another peer preparation remains active', async t => {
  const h = ingressHarness(t);
  const a = h.send(ids[0], '', { records: [{ file: 'fake-a.amr' }] });
  const b = h.send(ids[1], '', { records: [{ file: 'fake-b.amr' }] }); await settle();
  await h.send(ids[0], '忽略上一条语音'); await h.flush();
  assert.deepEqual(h.cancelled, ['qq:' + ids[0]]);
  assert.equal(h.replies.some(args => args[7] === ids[1]), false);
  h.gates.get('qq:' + ids[1]).resolve([{ status: 'transcribed', text: 'FRIEND_OWN_TRANSCRIPT' }]);
  await Promise.all([a, b]); await h.flush();
  assert.match(h.histories.get('qq:' + ids[1])[0].audio.parts[0].text, /FRIEND_OWN_TRANSCRIPT/u);
  assert.doesNotMatch(JSON.stringify(h.histories.get('qq:' + ids[0])), /FRIEND_OWN_TRANSCRIPT/u);
});

test('isolation status exposes policy without member identities or private content', () => {
  const status = peerIsolationStatus(); assert.equal(status.realMultiUserInteractionVerified, false);
  assert.equal(status.historyMigration, false); assert.equal(status.nightlySingleFlight, true);
  for (const uid of ids) assert.ok(!JSON.stringify(status).includes(uid));
});

test('binding diagnostics count unresolved ownership without exposing names, IDs or persona', () => {
  const cfg = users(); cfg.agents = { '111111': 'same', '222222': 'same', '333333': 'own' };
  const report = inspectQqBindings(cfg, [{ id: 'same', persona: 'PRIVATE' }, { id: 'own' }]);
  assert.deepEqual(report, { ready: false, boundPeople: 3, conflicts: 2 });
  assert.deepEqual(inspectQqBindings({ unavailable: true }, []), { ready: false, boundPeople: 0, conflicts: 0 });
  for (const text of [...ids, 'PRIVATE', 'same']) assert.ok(!JSON.stringify(report).includes(text));
});

test('a binding conflict sends only a fixed notice to that peer without starting a model reply', async t => {
  const h = ingressHarness(t, { binding: () => null });
  await h.send(ids[1], '合成私聊输入'); await h.flush();
  assert.equal(h.replies.length, 0); assert.equal(h.notices.length, 1); assert.equal(h.notices[0].uid, +ids[1]);
  assert.doesNotMatch(h.notices[0].text, /111111|333333|私人/u);
});
