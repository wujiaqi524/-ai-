import { createTurnTiming } from '../turn-budget.mjs';
import { audioTurnText } from '../qq-audio.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { createQqMessageHistory, imageRequestHistoryContext } from '../qq-message-history.mjs';
import { formatImageEvidence, directImageAnswer } from '../image-evidence.mjs';
import { createQqTurns } from '../qq-turns.mjs';
import { mediaIntent, recentQzoneContext, recentMediaContext, isPhotoFollowup } from '../media-intent.mjs';
import { buildDialogueContext } from '../dialogue-context.mjs';
import { resolveImageIntent } from '../image-intent.mjs';
import { createTurnPlan, turnPlanContext } from '../turn-plan.mjs';
import { personalVoiceContext, readPersonalVoiceProfile } from '../personal-voice.mjs';
import { createImageFeedback } from '../image-feedback.mjs';
import { createTurnCollector } from '../turn-taking.mjs';
import { resolvePrincipal, permits } from '../access-policy.mjs';
import { typedUserText, controlUserText, pendingUserInputs } from '../conversation-input.mjs';
import { createVoiceReplyModes, voiceModeDirective, spokenVoiceModeControl } from '../voice-reply-mode.mjs';
import { taskRecoveryContext } from '../task-store.mjs';
import { readImageCapabilities, imageCapabilitiesContext } from '../image-capabilities.mjs';
import { parseQqCommand, createQqCommands } from '../qq-commands.mjs';

// Extract the actual installed handler, but replace all transport and storage.
globalThis.fetch = () => { throw Error('Live network is forbidden in these tests'); };
const source = fs.readFileSync(new URL('../../dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
const handlerStart = source.indexOf('    function qqHandle(');
const handlerEnd = source.indexOf('    function ensureQqProbe()', handlerStart);
const requestStart = source.indexOf('    const requestQqImage = async');
const requestEnd = source.indexOf("    console.log('[self] qq quote context ready", requestStart);
const continuationStart = source.indexOf('    const isImageContinuation =');
const continuationEnd = source.indexOf('    const requestQqImage = async', continuationStart);
assert.ok(handlerStart > 0 && handlerEnd > handlerStart && requestEnd > requestStart);

function harness({ requestImage, getImageJobStatus = async () => null, cancelImageJob = async () => { throw Error('Unexpected cancel API'); }, commandRunner,
  commandSend = async () => ({ ok: true, messageId: 1000 }), previewSend = async () => ({ ok: true, messageId: 1003 }), voiceEnabled = true,
  replyModes = { get: () => ({ ready: true, mode: 'text', revision: 0 }) },
  capabilityReader = readImageCapabilities, audioInput = { cancel() {}, prepare: async () => [] }, access = () => ({ owner: '111111', roles: {} }), collect = (_key, text, flush) => flush(text), intentModel = async () => '{"action":"none","evidence":"fixture"}', describeQqImages = async () => '', describeQqReply = async () => '', maxHistory = 200 } = {}) {
  let time = Date.now(), nextJob = 0;
  const histories = new Map(), snapshots = [], replies = [], errors = [];
  const trimHistory = rows => rows.slice(-maxHistory);
  const persist = key => snapshots.push({ key, rows: structuredClone(histories.get(key)) });
  const history = createQqMessageHistory({ histories, persist, trimHistory, now: () => time++ });
  const context = vm.createContext({ createTurnTiming, qqAudioInput: audioInput, audioTurnText, createTurnPlan, turnPlanContext,
    createImageFeedback: options => createImageFeedback({ ...options, send: async () => ({ ok: false }) }),
    personalVoiceContext: scope => personalVoiceContext(scope, () => ({ voice: { label: 'fixture voice' }, personalRevision: 0 })),
    readPersonalVoiceProfile, personalVoices: { profile: () => ({ voice: { id: 'fixture-voice', label: 'fixture voice' } }) },
    typedUserText, controlUserText, pendingUserInputs, voiceModeDirective, spokenVoiceModeControl, taskRecoveryContext, readImageCapabilities: capabilityReader, imageCapabilitiesContext,
    parseQqCommand, qqCommands: commandRunner ?? { run: async () => ({ text: 'fixture command' }) }, sendQqPrivate: commandSend,
    readVoiceChatSettings: () => ({ enabled: voiceEnabled }),
    createMediaTransportGate: () => ({ assertReady: async () => ({ id: 'offline', enabled: true, apiBase: 'http://fixture' }) }),
    encodeVoiceSample: async sample => { assert.ok(Buffer.isBuffer(sample)); return { silk: Buffer.from('fixture'), durationMs: 1000 }; },
    sendPrivateVoice: previewSend,
    voiceReplyModes: replyModes,
    voiceRuntimeStatus: () => ({ speech: { identityVerified: true, engineFiles: { ready: true }, canAttempt: voiceEnabled } }),
    qqAccounts: [{ id: 'offline', enabled: true, name: 'offline', apiBase: 'http://fixture', agentId: 'fixture' }],
    onebotIngress: { authenticate: ({ accounts }) => accounts[0] },
    userRegistry: { readForAccess: access, command: () => null },
    resolvePrincipal, permits,
    fs: { readFileSync: () => JSON.stringify({ owner: '111111', roles: {}, defaultRole: 'none' }) },
    console: { log: (...args) => { if (String(args[0]).includes('failed')) errors.push(args.join(' ')); } },
    qqTurns: createQqTurns(), qqMessageHistory: history, chatHists: histories, persistChatHist: persist,
    qqImageJobs: new Map(), qqImageLastJobs: new Map(), qqVisionPending: new Map(),
    crypto: { randomUUID: () => '11111111-1111-4111-8111-' + String(++nextJob).padStart(12, '0') },
    AbortController, AbortSignal, Date, Promise,
    parseOnebotEvent: body => ({ messageType: 'private', userId: 111111, nickname: 'fixture', ...body }),
    wxSeen: () => true, conversationGuidance: () => '',
    mediaIntent, recentQzoneContext, recentMediaContext, isPhotoFollowup, lastImageDelivery: () => null,
    resolveImageIntent: (text, history, options) => resolveImageIntent(text, history, { ...options, model: intentModel }),
    describeQqImages, describeQqReply, imageEngineStatus: () => ({ available: true }),
    IMAGE_DELIVERY_TIMEOUT_MS: 480000,
    requestImage: requestImage ?? (async () => ({ state: 'failed' })),
    getImageJobStatus, cancelImageJob,
    recordImageDelivery: () => {},
    burstMerge: collect,
    agentForQqUser: () => 'fixture',
    platformReplyTurn: (...args) => replies.push(args),
  });
  vm.runInContext(source.slice(continuationStart, continuationEnd) + '\n' + source.slice(requestStart, requestEnd) + '\n' + source.slice(handlerStart, handlerEnd), context);
  return { histories, snapshots, replies, errors, context, history,
    send: (text, id, extra = {}) => { context.event = { text, messageId: id, ...extra }; vm.runInContext('qqHandle("offline", event, { headers: {} });', context); },
    rows: () => histories.get('qq:111111') ?? [],
  };
}

const settle = async () => { await new Promise(resolve => setImmediate(resolve)); };

function memoryModes() {
  const files = new Map(); let writes = 0;
  const io = {
    readFileSync(p) { if (!files.has(p)) throw Object.assign(Error('Absent'), { code: 'ENOENT' }); return files.get(p); },
    writeFileSync(p, value) { files.set(p, value); writes++; },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(p) { if (!files.delete(p)) throw Object.assign(Error('Absent'), { code: 'ENOENT' }); },
  };
  return { modes: createVoiceReplyModes({ file: 'memory', io }), writes: () => writes };
}

test('actual QQ entry persists a bare request but a counted request leaves future text replies unchanged', async () => {
  const f = memoryModes(), modes = f.modes, scope = { accountId: 'offline', histKey: 'qq:111111' }, plans = [], notices = [];
  const h = harness({ replyModes: modes, commandRunner: createQqCommands({ modes }),
    commandSend: async (_fetch, _account, _target, text) => { notices.push(text); return { ok: true, messageId: 1000 + notices.length }; } });
  h.context.voiceRuntimeStatus = options => { assert.equal(options.profile.voice.id, 'fixture-voice'); return { speech: { canAttempt: true } }; };
  h.context.platformReplyTurn = (...args) => { plans.push(args[14].plan);
    h.rows().push({ role: 'assistant', content: 'synthetic answer', qqAccountId: 'offline', ts: Date.now() }); };
  h.send('发语音', 9101); await settle();
  assert.equal(modes.get(scope).mode, 'voice', JSON.stringify({ notices, errors: h.errors, rows: h.rows().map(row => ({ command: row.qqCommand, account: row.qqAccountId })) }));
  assert.equal(plans.length, 0); assert.match(notices[0], /已开启语音聊天/);
  h.send('你好', 9102); await settle(); assert.equal(plans[0].voice, true);
  h.send('文字聊', 9103); await settle(); assert.equal(modes.get(scope).mode, 'text');
  const writes = f.writes();
  h.send('发一条语音', 9104); await settle(); assert.equal(plans[1].voice, true);
  assert.equal(f.writes(), writes); assert.equal(modes.get(scope).mode, 'text');
  h.send('再聊一句', 9105); await settle(); assert.equal(plans[2].voice, false);
  assert.deepEqual(h.errors, []);
});

test('actual spoken entry distinguishes a counted recording request from enabling the durable mode', async () => {
  const f = memoryModes(), scope = { accountId: 'offline', histKey: 'qq:111111' }, plans = []; let text = '发一条语音';
  const h = harness({ replyModes: f.modes, audioInput: { cancel() {}, prepare: async () => [
    { status: 'transcribed', inputQuality: 'not-assessed', text },
  ] } });
  h.context.platformReplyTurn = (...args) => { plans.push(args[14].plan);
    h.rows().push({ role: 'assistant', content: 'synthetic answer', qqAccountId: 'offline', ts: Date.now() }); };
  h.send('', 9201, { records: [{ file: 'fixture.amr' }] }); await settle();
  assert.equal(plans[0].voice, true); assert.equal(f.writes(), 0); assert.equal(f.modes.get(scope).mode, 'text');
  text = '发语音'; h.send('', 9202, { records: [{ file: 'fixture2.amr' }] }); await settle();
  assert.equal(plans[1].voice, true); assert.equal(f.modes.get(scope).mode, 'voice'); assert.equal(f.writes(), 1);
  assert.deepEqual(h.errors, []);
});

test('actual collector merges a drawing request and correction before exactly one gallery dispatch', async () => {
  const calls = [], collect = createTurnCollector({ quietMs: 10, maxMs: 80 });
  const h = harness({ collect, requestImage: async options => { calls.push(options); return { state: 'sent', messageId: 5 }; } });
  h.send('帮我画张图', 1); h.send('不用生成图片，发图库里面的', 2);
  assert.equal(calls.length, 0);
  await new Promise(resolve => setTimeout(resolve, 50)); await settle();
  assert.equal(calls.length, 1); assert.equal(calls[0].prompt, undefined);
  assert(!JSON.parse(calls[0].request).request.includes('帮我画'));
  assert.equal(h.rows()[0].turnPlan, undefined); assert.equal(h.rows()[1].turnPlan.image, 'gallery');
  assert.equal(h.rows()[1].turnPlan.claims.gallery.state, 'sent'); assert.deepEqual(h.errors, []);
});

test('actual handler replays a retained event without repeating image work or reply', async () => {
  let calls = 0;
  const h = harness({ requestImage: async () => { calls++; return { state: 'sent', messageId: 5 }; } });
  h.send('发张照片', 1); await settle();
  h.send('发张照片', 1); await settle();
  assert.equal(calls, 1); assert.equal(h.rows().length, 1); assert.equal(h.replies.length, 1);
});

test('picture plus voice preserves the single image receipt and planned voice admission', async () => {
  const h = harness({ requestImage: async () => ({ state: 'sent', messageId: 8 }) });
  h.send('发张照片，并发条语音', 1); await settle();
  const queued = h.replies[0]; assert.equal(queued[10][0].messageId, 8);
  const planned = queued[14]; assert.equal(planned.plan.image, 'gallery'); assert.equal(planned.plan.voice, true);
  assert.equal(await planned.claim('voice-reply'), true); assert.equal(await planned.claim('voice-reply'), false);
  assert.equal(h.rows()[0].turnPlan.claims.gallery.state, 'sent');
});

test('a quoted media instruction has no dispatch and a later explicit cancellation ends the image', async () => {
  let calls = 0;
  const h = harness({ requestImage: ({ signal }) => { calls++; return new Promise(resolve => signal.addEventListener('abort', () => resolve({ state: 'cancelled' }), { once: true })); } });
  h.send('他说“发张照片”是什么意思', 1); await settle(); assert.equal(calls, 0);
  h.send('画张图', 2); await settle(); assert.equal(calls, 1);
  h.send('别画了', 3); await settle();
  assert.equal(h.rows()[1].imageRequest.state, 'cancelled'); assert.equal(h.rows()[2].turnPlan.claims['cancel-task'].state, 'accepted');
  assert.deepEqual(h.errors, []);
});

test('actual voice handler persists attachment before reply and never runs management from transcription', async () => {
  const h = harness({ audioInput: { cancel() {}, prepare: async () => [{ status: 'transcribed', text: '/add 333333', duration: 1, segments: [] }] } });
  h.send('', 1, { records: [{ file: 'fixture.amr' }] });
  assert.equal(h.rows()[0].content, '[语音]'); assert.equal(h.rows()[0].audio.parts[0].status, 'pending');
  await settle(); assert.equal(h.rows()[0].audio.parts[0].text, '/add 333333');
  assert.equal(h.replies.length, 1); assert.equal(h.replies[0][2], '/add 333333');
  assert.deepEqual(h.errors, []);
});

test('installed voice handler applies explicit spoken mode, snapshots readback and does not repeat a received event', async () => {
  const calls = []; let mode = 'text', text = '语音聊';
  const h = harness({ replyModes: { get: () => ({ ready: true, mode, revision: calls.length }),
    apply: (scope, control, options) => {
      calls.push({ scope, control }); assert.equal(options.canEnable, true); mode = voiceModeDirective(control).mode;
      return { ready: true, mode, changed: true, note: 'fixture saved' };
    } }, audioInput: { cancel() {}, prepare: async () => [{ status: 'transcribed', inputQuality: 'not-assessed', text }] } });
  h.send('', 901, { records: [{ file: 'fixture.amr' }] }); await settle();
  assert.equal(calls.length, 1); assert.equal(h.replies[0][14].voiceSnapshot.mode, 'voice');
  assert.equal(h.replies[0][14].plan.voice, true); assert.equal(h.rows()[0].voiceModeControl.source, 'automatic-transcript');
  text = '打字聊'; h.send('', 902, { records: [{ file: 'fixture2.amr' }] }); await settle();
  assert.equal(calls.length, 2); assert.equal(h.replies[1][14].voiceSnapshot.mode, 'text');
  assert.equal(h.replies[1][14].plan.voice, false);
  h.send('', 902, { records: [{ file: 'fixture2.amr' }] }); await settle();
  assert.equal(calls.length, 2); assert.deepEqual(h.errors, []);
});

test('voice followed by text preserves attachment and only queues the latest correction', async () => {
  let release;
  const h = harness({ audioInput: { cancel() {}, prepare: () => new Promise(resolve => { release = resolve; }) } });
  h.send('', 1, { records: [{ file: 'fixture.amr' }] }); await settle();
  h.send('不对，是周日下午', 2); await settle();
  release([{ status: 'transcribed', text: '周六下午见', duration: 1, segments: [] }]); await settle();
  assert.equal(h.replies.length, 1); assert.equal(h.replies[0][2], '不对，是周日下午');
  assert.equal(h.rows()[0].audio.parts[0].text, '周六下午见');
  assert.match(buildDialogueContext(h.rows()).messages[0].content, /周六下午见/);
  assert.deepEqual(h.errors, []);
});

test('consecutive voice messages attach to their own records and only latest event replies', async () => {
  const releases = [];
  const h = harness({ audioInput: { cancel() {}, prepare: () => new Promise(resolve => releases.push(resolve)) } });
  h.send('', 1, { records: [{ file: 'first' }] }); h.send('', 2, { records: [{ file: 'second' }] });
  releases[0]([{ status: 'transcribed', text: '前半句', duration: 1, segments: [] }]);
  releases[1]([{ status: 'transcribed', text: '后半句', duration: 1, segments: [] }]); await settle();
  assert.equal(h.rows()[0].audio.parts[0].text, '前半句'); assert.equal(h.rows()[1].audio.parts[0].text, '后半句');
  assert.equal(h.replies.length, 1); assert.equal(h.replies[0][2], '后半句'); assert.deepEqual(h.errors, []);
});

test('explicit ignore command cancels only the current conversation preparation', async () => {
  let cancelKey;
  const h = harness({ audioInput: { prepare: async () => [], cancel: key => { cancelKey = key; } } });
  h.send('忽略上一条语音', 1); await settle();
  assert.equal(cancelKey, 'qq:111111'); assert.deepEqual(h.errors, []);
});

test('voice authorization is checked before decoding and again after recognition', async () => {
  let calls = 0, release, users = { owner: '999999', roles: { '111111': 'user' } };
  const h = harness({ access: () => users, audioInput: { cancel() {}, prepare: () => { calls++; return new Promise(resolve => { release = resolve; }); } } });
  h.send('', 1, { records: [{ file: 'x' }] }); await settle(); assert.equal(calls, 1);
  users = { owner: '999999', roles: { '111111': 'blocked' } };
  release([{ status: 'failed', code: 'permission-changed' }]); await settle();
  assert.equal(h.replies.length, 0);
  h.send('', 2, { records: [{ file: 'y' }] }); await settle(); assert.equal(calls, 1); assert.equal(h.rows().length, 1);
  assert.deepEqual(h.errors, []);
});

test('revoked permission or changed bot binding prevents a queued voice text send', async () => {
  let users = { owner: '999999', roles: { '111111': 'user' } };
  const h = harness({ access: () => users, audioInput: { cancel() {}, prepare: async () => [{ status: 'transcribed', text: '说句话', duration: 1, segments: [] }] } });
  h.send('', 1, { records: [{ file: 'x' }] }); await settle(); assert.equal(h.replies.length, 1);
  users = { owner: '999999', roles: { '111111': 'blocked' } };
  assert.equal((await h.replies[0][4]('late reply')).code, 'permission-changed');
  users = { owner: '999999', roles: { '111111': 'user' } };
  h.context.qqAccounts[0].apiBase = 'http://changed';
  assert.equal((await h.replies[0][4]('late reply')).code, 'permission-changed');
});

test('actual image-content questions do not reach the dispatcher, while a new-photo followup does', async () => {
  let calls = 0;
  const h = harness({ intentModel: () => { throw Error('Must not classify existing-image questions'); },
    requestImage: async () => { calls++; return { state: 'sent', messageId: 789, ts: Date.now() }; },
  });
  h.histories.set('qq:111111', [
    { role: 'user', content: '发张照片', ts: Date.now() - 2000, imageRequest: { state: 'sent', receipt: { messageId: 788 } } },
    { role: 'assistant', content: '蓝头发那条鲸鱼坐在那里', ts: Date.now() - 1000 },
  ]);
  h.send('你自己要发的你不知道是什么吗', 1); await settle();
  assert.equal(calls, 0); assert.equal(h.rows().at(-1).imageRequest, undefined);
  h.send('再来一个', 2); await settle();
  assert.equal(calls, 1);
});

test('the actual handler forwards a confirmed proposal into the gallery selection request', async () => {
  let selection;
  const h = harness({ intentModel: () => { throw Error('Confirmation should not require model'); },
    requestImage: async options => { selection = JSON.parse(options.request); return { state: 'sent', messageId: 321, ts: Date.now() }; },
  });
  h.histories.set('qq:111111', [
    { role: 'user', content: '想看图库的照片', ts: Date.now() - 2000 },
    { role: 'assistant', content: '换张海边背景的图片，好吗？', ts: Date.now() - 1000 },
  ]);
  h.send('可以', 1); await settle();
  assert.match(selection.request, /海边背景/);
  assert.equal(h.rows().at(-1).imageRequest.state, 'sent');
  h.send('可以', 2); await settle();
  assert.equal(h.rows().at(-1).imageRequest, undefined, 'consumed confirmation must not start another image');
});

test('gallery wording and contextual omissions reach the actual request handler', async () => {
  for (const text of ['发图库里面的', '不用生成图片，发图库里面的', '发我呀', '还有没有']) {
    let calls = 0;
    const h = harness({ requestImage: async options => { calls++; assert.equal(options.prompt, undefined); return { state: 'sent', messageId: 123, ts: Date.now() }; } });
    h.histories.set('qq:111111', [{ role: 'user', content: '想看照片', ts: Date.now() - 1000 }]);
    h.send(text, 1); await settle();
    assert.equal(calls, 1, text); assert.equal(h.rows().at(-1).imageRequest.state, 'sent');
  }
});

test('semantic confirmation starts a real mocked gallery job, rather than just producing an agreeable reply', async () => {
  let calls = 0;
  const h = harness({ intentModel: async () => '{"action":"gallery","evidence":"可以"}',
    requestImage: async () => { calls++; return { state: 'sent', messageId: 124, ts: Date.now() }; },
  });
  h.histories.set('qq:111111', [
    { role: 'user', content: '看照片', ts: Date.now() - 2000 },
    { role: 'assistant', content: '给你看看图库里另一张图片，好不好？', ts: Date.now() - 1000 },
  ]);
  h.send('可以', 1); await settle(); await settle();
  assert.equal(calls, 1); assert.equal(h.rows().at(-1).imageRequest.state, 'sent');
});

test('a newer input invalidates a delayed semantic decision without starting an obsolete image', async () => {
  let release, calls = 0;
  const h = harness({ intentModel: () => new Promise(resolve => { release = resolve; }),
    requestImage: async () => { calls++; return { state: 'sent', messageId: 125 }; },
  });
  h.histories.set('qq:111111', [{ role: 'user', content: '看照片', ts: Date.now() - 1000 }]);
  h.send('想欣赏另一种感觉的', 1); await settle();
  h.send('先聊别的', 2); await settle();
  release('{"action":"gallery","evidence":"另一种感觉"}'); await settle(); await settle();
  assert.equal(calls, 0);
  assert.equal(h.rows()[1].imageRequest.state, 'cancelled');
  assert.ok(h.replies.every(reply => reply[2] !== '想欣赏另一种感觉的'));
});

test('the real acknowledgment sequence keeps an active image job, while send confirmation dispatches after completion', async () => {
  let release, calls = 0, cancelled = false;
  const h = harness({ requestImage: ({ signal }) => {
    calls++; signal.addEventListener('abort', () => { cancelled = true; });
    return new Promise(resolve => { release = resolve; });
  } });
  h.send('那你现在可以发照片吗', 1); await settle();
  h.send('应该可以吧', 2); await settle();
  h.send('好', 3); await settle();
  h.send('发吧', 4); await settle();
  h.send('我看看', 5); await settle();
  assert.equal(calls, 1); assert.equal(cancelled, false);
  assert.equal(h.context.qqImageJobs.size, 1);
  release({ state: 'sent', messageId: 123, ts: Date.now(), description: 'fixture photo' }); await settle();
  assert.equal(h.rows()[0].imageRequest.state, 'sent');
  h.rows().push({ role: 'assistant', content: '可以呀，等着，给你来一张', ts: Date.now() });
  h.send('发吧', 6); await settle();
  assert.equal(calls, 2, 'explicit sending permission in the photo topic must reach the real image dispatcher');
  release({ state: 'sent', messageId: 124, ts: Date.now(), description: 'second fixture' }); await settle();
  assert.deepEqual(h.errors, []);
});

test('actual picture progress queries the original account and job without dispatching or duplicating', async () => {
  const lookups = []; let calls = 0;
  const jobId = '11111111-1111-4111-8111-111111111111';
  const h = harness({ requestImage: async () => { calls++; return { state: 'sent', messageId: 8 }; },
    getImageJobStatus: async (id, recipient, options) => {
      lookups.push({ id, recipient, ...options });
      return { jobId: id, recipient, accountId: 'offline', state: 'sent', receipt: { messageId: 7, description: '海边的蓝发角色' } };
    } });
  h.histories.set('qq:111111', [{ role: 'user', content: '画张图', qqAccountId: 'offline', ts: Date.now() - 2000,
    imageRequest: { state: 'generating', jobId } }]);
  h.send('画好了没', 1); await settle();
  assert.equal(calls, 0); assert.deepEqual(lookups, [{ id: jobId, recipient: '111111', accountId: 'offline' }]);
  assert.equal(h.rows()[0].imageRequest.state, 'sent'); assert.equal(h.rows().at(-1).turnPlan.queryImage, true);
  assert.match(h.replies[0][6], /最近一次任务已确认发送/u); assert.deepEqual(h.errors, []);
});

test('actual casual, quoted, stale and off-topic inputs do not query an old picture job', async () => {
  for (const [text, tail, age] of [
    ['最近怎么样了', '', 2000], ['工作的进度怎么样了', '', 2000], ['他说“画好了没”是什么意思', '', 2000],
    ['好了没', '', 6 * 60000], ['还有没有', '今晚吃面条吧', 2000], ['再来一张', '聊点别的', 2000],
  ]) {
    let calls = 0, lookups = 0;
    const h = harness({ requestImage: async () => { calls++; return { state: 'sent', messageId: 8 }; },
      getImageJobStatus: async () => { lookups++; return null; }, intentModel: () => { throw Error('No action'); } });
    h.histories.set('qq:111111', [{ role: 'user', content: '发张图片', qqAccountId: 'offline', ts: Date.now() - age,
      imageRequest: { state: 'sent', jobId: '11111111-1111-4111-8111-111111111111', receipt: { messageId: 7 } } },
      ...(tail ? [{ role: 'user', content: tail, ts: Date.now() - 1000 }] : [])]);
    h.send(text, 1); await settle();
    assert.equal(calls, 0, text); assert.equal(lookups, 0, text);
    assert.equal(h.rows().at(-1).turnPlan.queryImage, false, text); assert.deepEqual(h.errors, []);
  }
});

test('actual active picture is kept for content and progress questions, then cancelled on request', async () => {
  let calls = 0, aborted = false;
  const h = harness({ requestImage: ({ signal }) => {
    calls++;
    return new Promise(resolve => signal.addEventListener('abort', () => { aborted = true; resolve({ state: 'cancelled' }); }, { once: true }));
  } });
  h.send('画张猫的图片', 1); await settle();
  h.send('这张是什么', 2); await settle();
  assert.equal(calls, 1); assert.equal(aborted, false); assert.equal(h.rows().at(-1).turnPlan.queryImage, false);
  h.send('画好了没', 3); await settle();
  assert.equal(calls, 1); assert.equal(aborted, false); assert.match(h.replies.at(-1)[6], /对方正在问图片进度/u);
  h.send('画好了没，先别画', 4); await settle();
  assert.equal(aborted, true); assert.equal(calls, 1); assert.equal(h.rows()[0].imageRequest.state, 'cancelled');
  assert.equal(h.rows().at(-1).turnPlan.queryImage, false); assert.deepEqual(h.errors, []);
});

test('actual repeat and mixed progress requests dispatch one new picture instead of keeping the old request', async () => {
  for (const text of ['再来一张', '画好了没，另外再画一张猫']) {
    const calls = []; let aborted = false;
    const h = harness({ requestImage: options => {
      calls.push(options);
      if (calls.length > 1) return Promise.resolve({ state: 'sent', messageId: 8 });
      return new Promise(resolve => options.signal.addEventListener('abort', () => { aborted = true; resolve({ state: 'cancelled' }); }, { once: true }));
    } });
    h.send('发张图片', 1); await settle();
    h.send(text, 2); await settle(); await settle();
    assert.equal(calls.length, 2, text); assert.equal(aborted, true, text);
    assert.equal(h.rows()[0].imageRequest.state, 'cancelled'); assert.equal(h.rows()[1].imageRequest.state, 'sent');
    assert.equal(h.rows()[1].turnPlan.queryImage, false); assert.deepEqual(h.errors, []);
  }
});

test('photo input is durable before image work; interruption keeps both user messages and final cancellation', async () => {
  let started = false;
  const h = harness({ requestImage: ({ signal }) => {
    started = true;
    return new Promise(resolve => signal.addEventListener('abort', () => resolve({ state: 'cancelled' }), { once: true }));
  } });
  h.send('帮我画一张图', 1);
  assert.equal(h.rows()[0].content, '帮我画一张图');
  assert.equal(h.snapshots[0].rows[0].qqMessageId, 1);
  assert.equal(started, false, 'storage must happen before the async request');
  await settle(); assert.equal(started, true); assert.equal(h.replies.length, 0);
  h.send('先聊别的事情', 2);
  await settle();
  assert.deepEqual(h.rows().map(m => m.content), ['帮我画一张图', '先聊别的事情']);
  assert.equal(h.rows()[0].imageRequest.state, 'cancelled');
  assert.equal(h.rows()[0].imageRequest.reason, 'superseded-by-new-message');
  assert.ok(h.rows()[0].imageRequest.cancelRequestedAt);
  assert.equal(h.replies.length, 1, 'the obsolete image callback must not enqueue a reply');
  assert.equal(h.replies[0][2], '先聊别的事情');
  assert.match(buildDialogueContext(h.rows()).note, /图片任务已取消/u);
  assert.deepEqual(h.errors, []);
});

test('actual collector submits one complete drawing for a burst with outfit and scene adjustments', async () => {
  const calls = [], collect = createTurnCollector({ quietMs: 10, maxMs: 80 });
  const h = harness({ collect, requestImage: async options => { calls.push(options); return { state: 'sent', messageId: 9 }; } });
  h.send('画一张穿红裙子的蓝发角色', 61); h.send('改成蓝色', 62); h.send('背景换成海边', 63);
  await new Promise(resolve => setTimeout(resolve, 50)); await settle();
  assert.equal(calls.length, 1); const request = JSON.parse(calls[0].prompt).request;
  assert.match(request, /蓝发角色/); assert.match(request, /改成蓝色/); assert.match(request, /海边/);
  assert.equal(h.rows()[2].imageRequest.replacesPlanId, undefined); assert.deepEqual(h.errors, []);
});

test('actual capability questions read facts without submitting, polling or cancelling the current image', async () => {
  let submissions = 0, lookups = 0, reads = 0, aborted = false, release;
  const facts = { state: 'available', engine: { character: true }, cases: [] };
  const h = harness({ capabilityReader: () => { reads++; return facts; },
    getImageJobStatus: async () => { lookups++; return null; },
    requestImage: options => {
      submissions++; options.signal.addEventListener('abort', () => { aborted = true; });
      return new Promise(resolve => { release = resolve; });
    } });
  h.send('画张挥手图', 90); await settle(); h.send('你会画看书吗', 91); await settle();
  assert.equal(submissions, 1); assert.equal(lookups, 0); assert.equal(aborted, false); assert.equal(reads, 1);
  assert.equal(h.rows()[1].turnPlan.image, 'none'); assert.equal(h.replies.at(-1)[14].imageCapabilities, facts);
  assert.match(h.replies.at(-1)[6], /当前图片能力事实/);
  release({ state: 'sent', messageId: 91 }); await settle(); assert.deepEqual(h.errors, []);
});

test('actual QQ commands are persisted once before execution, acknowledged once and excluded from ordinary replies', async () => {
  const calls=[], sends=[];
  const h=harness({ commandRunner:{run:async(command,args)=>{
    assert.equal(h.rows()[0].qqCommand.state,'claimed'); assert.equal(args.scope.accountId,'offline');assert.equal(args.scope.histKey,'qq:111111');
    assert.equal(args.canUse('tts'),true);calls.push(command);return{text:'已切换本人音色'};
  }}, commandSend:async(_fetch,_account,_recipient,text)=>{sends.push(text);return{ok:true,messageId:1001};}});
  h.send('/音色 4',95);await settle();h.send('/音色 4',95);await settle();
  assert.equal(calls.length,1);assert.equal(sends.length,1);assert.equal(h.replies.length,0);
  assert.equal(h.rows()[0].qqCommand.state,'sent');assert.equal(h.rows()[1].commandReply,true);
  assert.deepEqual(h.errors,[]);
});

test('actual slash image commands keep original input and execute the existing gallery or generation plan', async()=>{
  const calls=[];const h=harness({requestImage:async options=>{calls.push(options);return{state:'sent',messageId:1002};}});
  h.send('/发图 海边',96);await settle(); assert.equal(calls.length,1);assert.equal(calls[0].prompt,undefined);
  assert.equal(h.rows()[0].commandInput,'/发图 海边');assert.match(JSON.parse(calls[0].request).request,/图库/);
  h.send('/画图 Q版小鲸鱼挥手',97);await settle();assert.equal(calls.length,2);assert.ok(calls[1].prompt);
  assert.deepEqual(h.errors,[]);
});

test('quoted and recognized command-like speech cannot run personal setting commands',async()=>{
  let calls=0;const h=harness({commandRunner:{run:async()=>{calls++;return{text:'unexpected'};}},
    audioInput:{cancel(){},prepare:async()=>[{status:'transcribed',text:'/音色 4'}]}});
  h.send('他说“/音色 4”是什么意思',98);await settle();
  h.send('',99,{records:[{file:'fixture.amr'}]});await settle();assert.equal(calls,0);assert.deepEqual(h.errors,[]);
});

test('actual preview sends one voice receipt and a repeated event never previews twice',async()=>{
  let calls=0;
  const h=harness({commandRunner:{run:async()=>({sample:Buffer.from('fixture wav'),label:'少女'})},previewSend:async()=>{calls++;return{ok:true,messageId:1003};}});
  h.send('/试听 1',100);await settle();h.send('/试听 1',100);await settle();
  assert.equal(calls,1);assert.equal(h.replies.length,0);assert.equal(h.rows()[0].qqCommand.state,'sent');
  assert.match(h.rows()[1].content,/未切换声音/);assert.deepEqual(h.errors,[]);
});

test('unknown preview delivery is not repeated; rejection or disabled output gives one clear text notice',async()=>{
  for(const state of ['unconfirmed','failed','disabled']){
    let voices=0,texts=0;
    const h=harness({commandRunner:{run:async()=>({sample:Buffer.from('fixture wav'),label:'少女'})},voiceEnabled:state!=='disabled',
      previewSend:async()=>{voices++;return{ok:false,state};},commandSend:async()=>{texts++;return{ok:true,messageId:1004};}});
    h.send('/试听 1',101);await settle();
    assert.equal(voices,state==='disabled'?0:1);assert.equal(texts,state==='unconfirmed'?0:1);
    assert.equal(h.rows()[0].qqCommand.state,state==='unconfirmed'?'unconfirmed':'sent');assert.deepEqual(h.errors,[]);
  }
});

test('actual quoted capability questions and mixed explicit drawing requests keep their separate meanings', async () => {
  let reads = 0, submissions = 0;
  const h = harness({ capabilityReader: () => { reads++; throw Error('Should not query for these inputs'); },
    requestImage: async () => { submissions++; return { state: 'sent', messageId: 92 }; } });
  h.send('他说“你会画看书吗”是什么意思', 92); await settle();
  assert.equal(submissions, 0); assert.equal(reads, 0);
  h.send('你支持哪些动作，顺便给我画一张挥手图', 93); await settle();
  assert.equal(submissions, 1); assert.equal(reads, 0); assert.deepEqual(h.errors, []);
});

test('actual capability read failure retains an unavailable fact and never pretends that a job was submitted', async () => {
  let submissions = 0;
  const h = harness({ capabilityReader: () => { throw Error('Synthetic capability read failure'); },
    requestImage: async () => { submissions++; return { state: 'sent', messageId: 94 }; } });
  h.send('你支持哪些服装', 94); await settle();
  assert.equal(submissions, 0); assert.equal(h.replies[0][14].imageCapabilities.state, 'unavailable');
  assert.match(h.replies[0][6], /不说马上补齐/); assert.deepEqual(h.errors, []);
});

test('actual adjustment saves the relation before abort and waits before submitting a distinct job', async () => {
  const calls = []; let release, aborted = false;
  const h = harness({ requestImage: options => {
    calls.push(options);
    if (calls.length > 1) return Promise.resolve({ state: 'sent', messageId: 19 });
    options.signal.addEventListener('abort', () => {
      aborted = true;
      assert.equal(h.rows()[0].imageRequest.replacedByPlanId, h.rows()[1].turnPlan.id);
    });
    return new Promise(resolve => { release = resolve; });
  } });
  h.send('画一张穿红裙子的蓝发角色', 64); await settle();
  h.send('改成蓝色', 65); await settle();
  assert.equal(aborted, true); assert.equal(calls.length, 1, 'the original outcome is still pending');
  release({ state: 'cancelled' }); await settle(); await settle();
  assert.equal(calls.length, 2); assert.notEqual(calls[0].jobId, calls[1].jobId);
  const request = JSON.parse(calls[1].prompt).request;
  assert.match(request, /蓝发角色/); assert.match(request, /改成蓝色/);
  assert.equal(h.rows()[1].imageRequest.replacesJobId, calls[0].jobId);
  assert.equal(h.rows()[0].imageRequest.state, 'cancelled'); assert.equal(h.rows()[1].imageRequest.state, 'sent');
  assert.deepEqual(h.errors, []);
});

test('actual gallery adjustment stays on gallery and persists successive preferences', async () => {
  const calls = [];
  const h = harness({ requestImage: async options => { calls.push(options); return { state: 'sent', messageId: 30 + calls.length }; } });
  h.send('从图库发张蓝发角色图片', 66); await settle();
  h.send('衣服要白色', 67); await settle();
  h.send('衣服很好看', 86); await settle(); assert.equal(calls.length, 2, 'a compliment is not another edit');
  h.send('背景换成海边', 68); await settle();
  assert.equal(calls.length, 3); assert.ok(calls.every(call => call.prompt === undefined));
  const request = JSON.parse(calls[2].request).request;
  assert.match(request, /蓝发角色/); assert.match(request, /衣服要白色/); assert.match(request, /背景换成海边/);
  assert.equal(h.rows()[3].turnPlan.imageSpec.changes.length, 2); assert.deepEqual(h.errors, []);
});

test('changing the picture feeling replaces the task, while a voice-style change does not send a picture', async () => {
  const calls = [];
  const h = harness({ requestImage: options => {
    calls.push(options);
    if (calls.length > 1) return Promise.resolve({ state: 'sent', messageId: 35 });
    return new Promise(resolve => options.signal.addEventListener('abort', () => resolve({ state: 'cancelled' }), { once: true }));
  } });
  h.send('发张图库照片', 83); await settle(); h.send('换个感觉', 84); await settle(); await settle();
  assert.equal(calls.length, 2); assert.equal(h.rows()[0].imageRequest.state, 'cancelled');
  h.send('换种语气', 85); await settle();
  assert.equal(calls.length, 2); assert.deepEqual(h.errors, []);
});

test('a short acknowledgment while cancellation is pending carries the requested adjustment exactly once', async () => {
  const calls = []; let release;
  const h = harness({ requestImage: options => {
    calls.push(options);
    if (calls.length > 1) return Promise.resolve({ state: 'sent', messageId: 39 });
    return new Promise(resolve => { release = resolve; });
  } });
  h.send('画张蓝发角色图', 80); await settle(); h.send('改成蓝色', 81); await settle();
  h.send('好', 82); await settle();
  release({ state: 'cancelled' }); await settle(); await settle();
  assert.equal(calls.length, 2); assert.match(JSON.parse(calls[1].prompt).request, /改成蓝色/);
  assert.equal(h.rows()[2].imageRequest.state, 'sent'); assert.deepEqual(h.errors, []);
});

test('actual delivery in progress keeps the original job and does not claim an adjustment was applied', async () => {
  let release, calls = 0, aborted = false;
  const h = harness({ requestImage: options => {
    calls++; options.onProgress({ state: 'delivering' });
    options.signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(resolve => { release = resolve; });
  } });
  h.send('画张蓝发角色图', 69); await settle(); h.send('换套衣服', 70); await settle();
  assert.equal(calls, 1); assert.equal(aborted, false); assert.match(h.replies.at(-1)[6], /调整尚未应用/);
  assert.equal(h.rows()[1].turnPlan.image, 'none');
  release({ state: 'sent', messageId: 49 }); await settle();
  assert.equal(h.rows()[0].imageRequest.state, 'sent'); assert.deepEqual(h.errors, []);
});

test('unknown cancellation prevents recreation and a late old receipt remains attached only to the original', async () => {
  let calls = 0;
  const h = harness({ requestImage: options => {
    calls++;
    return new Promise(resolve => options.signal.addEventListener('abort', () => resolve({ state: 'unconfirmed' }), { once: true }));
  } });
  h.send('画张蓝发角色图', 71); await settle(); h.send('改成蓝色', 72); await settle(); await settle();
  assert.equal(calls, 1); assert.equal(h.rows()[1].imageRequest.state, 'skipped');
  assert.match(h.replies.at(-1)[6], /本次没有提交新图/);
  h.history.updateImage({ key: 'qq:111111', message: h.rows()[0] }, { state: 'sent', messageId: 59 });
  assert.equal(h.rows()[0].imageRequest.state, 'sent'); assert.equal(h.rows()[1].imageRequest.state, 'skipped');
  assert.deepEqual(h.errors, []);
});

test('late original send is not retracted and a newer input invalidates the waiting replacement', async () => {
  const calls = []; let release;
  const h = harness({ requestImage: options => { calls.push(options); return new Promise(resolve => { release = resolve; }); } });
  h.send('画张蓝发角色图', 73); await settle(); h.send('改成蓝色', 74); await settle();
  h.send('先聊别的', 75); await settle(); release({ state: 'sent', messageId: 69 }); await settle(); await settle();
  assert.equal(calls.length, 1); assert.equal(h.rows()[0].imageRequest.state, 'sent');
  assert.equal(h.rows()[1].imageRequest?.jobId, undefined);
  assert.ok(h.replies.every(reply => reply[2] !== '改成蓝色')); assert.deepEqual(h.errors, []);
});

test('actual replacement cannot abort or submit after its relation save fails', async () => {
  let calls = 0, aborted = false, release;
  const h = harness({ requestImage: options => {
    calls++; options.signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(resolve => { release = resolve; });
  } });
  h.send('画张蓝发角色图', 76); await settle();
  h.history.linkImageReplacement = async () => { throw Error('Synthetic replacement save failure'); };
  h.send('改成蓝色', 77); await settle();
  assert.equal(calls, 1); assert.equal(aborted, false); assert.match(h.errors.join(' '), /Synthetic replacement save failure/);
  release({ state: 'cancelled' }); await settle();
});

test('restored replacement validates the cancellation response before starting a new job', async () => {
  for (const accountId of ['offline', 'foreign']) {
    let calls = 0; const cancellations = [];
    const h = harness({ requestImage: async () => { calls++; return { state: 'sent', messageId: 79 }; },
      cancelImageJob: async (jobId, recipient, options) => { cancellations.push({ jobId, recipient, ...options }); return { state: 'cancelled', jobId, recipient, accountId }; } });
    const handle = h.history.receive('qq:111111', { text: '画张蓝发角色图', messageId: 78 }, 'offline');
    const decision = await createTurnPlan({ text: '画张蓝发角色图', identity: { accountId: 'offline', conversationKey: 'qq:111111', userId: '111111', messageId: 78 }, revision: 1 });
    await h.history.setPlan(handle, decision);
    const jobId = '88888888-8888-4888-8888-888888888888'; h.history.updateImage(handle, { state: 'generating', jobId });
    h.context.qqImageJobs.set('111111', { jobId, status: { state: 'generating' }, restored: true, inputRecord: handle });
    h.send('改成蓝色', 79); await settle(); await settle();
    assert.equal(calls, accountId === 'offline' ? 1 : 0);
    assert.equal(cancellations[0].accountId, 'offline');
    if (accountId !== 'offline') assert.match(h.replies.at(-1)[6], /本次没有提交新图/);
    assert.deepEqual(h.errors, []);
  }
});

test('interruption before collection finishes keeps original input without starting an image request', async () => {
  let calls = 0;
  const h = harness({ requestImage: async () => { calls++; return { state: 'sent', messageId: 12 }; } });
  h.send('帮我画一张图', 1);
  h.send('改聊别的', 2);
  await settle();
  assert.equal(calls, 0);
  assert.equal(h.rows().length, 2);
  assert.equal(h.rows()[0].imageRequest, undefined);
  assert.equal(h.replies.length, 1);
  assert.deepEqual(h.errors, []);
});

test('a sent receipt arriving after interruption stays sent and never creates an obsolete text reply', async () => {
  let release;
  const h = harness({ requestImage: () => new Promise(resolve => { release = resolve; }) });
  h.send('帮我画一张图', 1); await settle();
  h.send('聊点别的', 2); await settle();
  release({ state: 'sent', messageId: 99, description: '测试画面' }); await settle();
  const request = h.rows()[0].imageRequest;
  assert.equal(request.state, 'sent'); assert.equal(request.receipt.messageId, 99);
  assert.equal(h.replies.length, 1);
  assert.match(buildDialogueContext(h.rows()).note, /测试画面/u);
  assert.deepEqual(h.errors, []);
});

test('failed, skipped, unknown and missing-ID results are recorded without inventing success', async () => {
  for (const [result, expected] of [
    [{ state: 'failed' }, 'failed'], [{ state: 'skipped' }, 'skipped'],
    [{ state: 'sent' }, 'unconfirmed'], [null, 'unconfirmed'],
  ]) {
    const h = harness({ requestImage: async () => { if (!result) throw Error('offline failure'); return result; } });
    h.send('发一张图片', 1); await settle();
    assert.equal(h.rows().length, 1);
    assert.equal(h.rows()[0].imageRequest.state, expected);
    assert.equal(h.rows()[0].imageRequest.receipt, undefined);
    assert.equal(h.replies.length, 1);
    assert.deepEqual(h.errors, []);
  }
});

test('successful image reply reuses the already saved input instead of appending a duplicate', async () => {
  const h = harness({ requestImage: async () => ({ state: 'sent', messageId: 88, description: '测试图片' }) });
  h.send('发一张图片', 1); await settle();
  assert.equal(h.rows().length, 1); assert.equal(h.replies.length, 1);
  assert.equal(h.rows()[0].imageRequest.receipt.messageId, 88);
  // Execute the actual runChatTurn history prologue with the QQ flag.
  const start = source.indexOf('        const hist = chatHists.get(histKey) ?? [];', source.indexOf('    const runChatTurn = async'));
  const end = source.indexOf('        if (turnGuard && !turnGuard.isCurrent())', start);
  vm.runInNewContext(source.slice(start, end), { chatHists: h.histories, histKey: 'qq:111111', inputRecorded: true,
    text: '发一张图片', now: 5000, persistChatHist: () => { throw Error('Duplicate persistence'); } });
  assert.equal(h.rows().length, 1);
  vm.runInNewContext(source.slice(start, end), { chatHists: h.histories, histKey: 'page', inputRecorded: false,
    text: '页面聊天', now: 5000, persistChatHist() {} });
  assert.equal(h.histories.get('page')[0].content, '页面聊天', 'other chat callers still append normally');
  const call = source.slice(source.indexOf('                const turn = await runChatTurn(id, text,'), source.indexOf('                if (turn.superseded'));
  assert.match(call, /turnReceipts, platform === 'qq'/u);
  assert.deepEqual(h.errors, []);
});

test('vision and quotation notes stay attached to the original input after interruption', async () => {
  let finishVision;
  const h = harness({ describeQqImages: () => new Promise(resolve => { finishVision = resolve; }),
    describeQqReply: async () => '【本条引用】测试引用' });
  h.send('帮我画一张图', 1, { images: [{ file: 'fixture' }], replyMessageId: '123' });
  await settle(); // Budgeted preparation starts asynchronously and is independently cancellable.
  h.send('换个话题', 2);
  finishVision('【本条图片理解】测试图片'); await settle();
  assert.ok(h.rows()[0].content.includes('测试引用'));
  assert.ok(h.rows()[0].content.includes('测试图片'));
  assert.equal(h.rows()[1].content, '换个话题');
  assert.equal(h.rows()[0].imageRequest, undefined, 'no image action was admitted before the correction');
  assert.deepEqual(h.errors, []);
});

test('actual QQ handler attaches typed visual evidence to the original image message', async () => {
  const evidence = { schemaVersion: 1, images: [{ index: 1, visibleFacts: ['蓝色圆形'], legibleText: ['TEST 482'], uncertain: [] }] };
  const h = harness({ describeQqImages: async () => formatImageEvidence(evidence) });
  h.send('描述一下画面', 91, { images: [{ file: 'fixture' }] });
  await settle();
  const input = h.rows()[0];
  assert.equal(input.vision?.state, 'ready');
  assert.equal(input.vision.evidence.images[0].visibleFacts[0], '蓝色圆形');
  assert.match(directImageAnswer('描述一下画面', [input]), /蓝色圆形/);
  assert.deepEqual(h.errors, []);
});

test('ingress history stays bounded and retains the live array; confirmed results cannot be downgraded', () => {
  const h = harness({ maxHistory: 2 });
  const first = h.history.receive('fixture', { text: 'first', messageId: 1 }, 'offline');
  const live = h.histories.get('fixture');
  h.history.receive('fixture', { text: 'second', messageId: 2 }, 'offline');
  const third = h.history.receive('fixture', { text: 'third', messageId: 3 }, 'offline');
  assert.equal(h.histories.get('fixture'), live); assert.equal(live.length, 2);
  h.history.updateImage(third, { state: 'sent', messageId: 123 });
  h.history.updateImage(third, { state: 'cancelled' });
  assert.equal(third.message.imageRequest.state, 'sent');
  h.history.updateImage(first, { state: 'failed' });
  assert.equal(live.length, 2, 'late callbacks must not resurrect trimmed input');
  assert.match(imageRequestHistoryContext(live), /消息ID确认/u);
});

test('the installed handler resolves omitted photo requests from earlier turns only', async () => {
  for (const text of ['发一张', '你发一张看看', '再来一个呗', '你随便挑']) {
    let calls = 0;
    const h = harness({ requestImage: async () => { calls++; return { state: 'sent', messageId: 123 }; } });
    h.send('我给你加了好多图片', 1); await settle();
    h.send(text, 2); await settle();
    assert.equal(calls, 1, text); assert.equal(h.rows()[1].imageRequest.state, 'sent', text);
    assert.deepEqual(h.errors, []);
    const empty = harness({ requestImage: async () => { throw Error('No preceding image topic'); } });
    empty.send(text, 1); await settle();
    assert.equal(empty.rows()[0].imageRequest, undefined, 'no context: ' + text);
    assert.deepEqual(empty.errors, []);
  }
});

test('selection during active image work keeps the original request rather than cancelling or duplicating it', async () => {
  let calls = 0, signal, release;
  const h = harness({ requestImage: options => {
    calls++; signal = options.signal;
    return new Promise(resolve => { release = resolve; });
  } });
  h.send('发一张图片', 1); await settle();
  h.send('你随便挑', 2); await settle();
  assert.equal(calls, 1); assert.equal(signal.aborted, false);
  assert.equal(h.rows()[1].imageRequest, undefined);
  assert.equal(h.rows()[0].imageRequest.cancelRequestedAt, undefined);
  release({ state: 'sent', messageId: 123 }); await settle();
  assert.equal(h.rows()[0].imageRequest.state, 'sent');
  assert.equal(h.replies.length, 1, 'the obsolete image callback must not generate another text reply');
  assert.deepEqual(h.errors, []);
});

test('the installed handler starts a new image for the real addressed follow-up after praise and acknowledgment', async () => {
  let calls = 0;
  const h = harness({ requestImage: async () => ({ state: 'sent', messageId: ++calls }) });
  h.send('发一张照片看看呢', 1); await settle();
  h.send('棒棒哒', 2); await settle();
  h.rows().push({ role: 'assistant', content: '谢谢捧场啊哈哈，不过图我这边还是没能真发出去，只能先欠着', ts: Date.now() });
  h.send('发出来了呀', 3); await settle();
  h.rows().push({ role: 'assistant', content: '欸真的到啦！就是托腮那张对吧，那我放心了嘿嘿', ts: Date.now() });
  h.send('再发一张吧鲸宝', 4); await settle();
  assert.equal(calls, 2, 'the follow-up must actually call image transport');
  assert.equal(h.rows().at(-1).imageRequest.state, 'sent');
  assert.deepEqual(h.errors, []);
});

test('after reconstruction a picture status question reconciles only its original bot-peer-job and never submits again', async () => {
  const jobId = '99999999-9999-4999-8999-999999999999'; let reads = 0, submissions = 0;
  const h = harness({ requestImage: async () => { submissions++; throw Error('Must not resubmit'); },
    getImageJobStatus: async (id, uid, options) => {
      assert.equal(id, jobId); assert.equal(uid, '111111'); assert.equal(options.accountId, 'offline'); reads++;
      return { jobId, recipient: '111111', accountId: 'offline', state: 'sent', receipt: { messageId: 707, description: 'synthetic restored image' } };
    } });
  const old = h.history.receive('qq:111111', { text: '发张照片', messageId: 20 }, 'offline');
  h.history.updateImage(old, { state: 'generating', jobId });
  h.send('图片进度怎么样', 21); await settle();
  assert.equal(reads, 1); assert.equal(submissions, 0); assert.equal(h.rows()[0].imageRequest.state, 'sent');
  assert.equal(h.rows()[0].imageRequest.receipt.messageId, 707); assert.equal(h.replies.length, 1); assert.deepEqual(h.errors, []);
});

test('foreign account or peer status cannot confirm an old picture request', async () => {
  for (const foreign of [{ accountId: 'another-bot', recipient: '111111' }, { accountId: 'offline', recipient: '222222' }]) {
    const jobId = '99999999-9999-4999-8999-999999999999';
    const h = harness({ getImageJobStatus: async () => ({ jobId, ...foreign, state: 'sent', messageId: 808 }) });
    const old = h.history.receive('qq:111111', { text: '发张照片', messageId: 30 }, 'offline');
    h.history.updateImage(old, { state: 'generating', jobId }); h.send('图片进度怎么样', 31); await settle();
    assert.equal(h.rows()[0].imageRequest.state, 'generating'); assert.equal(h.rows()[0].imageRequest.receipt, undefined);
    assert.equal(h.context.qqImageLastJobs.size, 0); assert.deepEqual(h.errors, []);
  }
});

test('a surviving image worker is queried again and losing it clears only the reconstructed active view', async () => {
  const jobId = '99999999-9999-4999-8999-999999999999'; let reads = 0;
  const h = harness({ getImageJobStatus: async () => ++reads === 1 ? { jobId, recipient: '111111', accountId: 'offline', state: 'generating' } : null });
  const old = h.history.receive('qq:111111', { text: '发张照片', messageId: 40 }, 'offline');
  h.history.updateImage(old, { state: 'generating', jobId }); h.send('图片进度怎么样', 41); await settle();
  assert.equal(h.context.qqImageJobs.get('111111').restored, true);
  h.send('图片进度怎么样', 42); await settle();
  assert.equal(reads, 2); assert.equal(h.context.qqImageJobs.has('111111'), false);
  assert.equal(h.context.qqImageLastJobs.get('111111').state, 'unconfirmed'); assert.deepEqual(h.errors, []);
});
