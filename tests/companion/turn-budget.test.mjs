import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTurnBudget, createTurnTiming } from '../../companion/app/turn-budget.mjs';
import { boundedStream } from '../../companion/app/reply-lifecycle.mjs';
import { firstReplyPause, qqReplyBubbles } from '../../companion/app/reply-bubbles.mjs';
import { createQqTurns } from '../../companion/app/qq-turns.mjs';
import { replyInputText } from '../../companion/app/conversation-input.mjs';
import { isolatedQqPromptAgent } from '../../companion/app/peer-isolation.mjs';
import { conversationFlow } from '../../companion/app/conversation-flow.mjs';
import { finalizeReply } from '../../companion/app/reply-review.mjs';
import { buildDialogueContext } from '../../companion/app/dialogue-context.mjs';
import { resolveImageReplyState, imageReplyStateContext } from '../../companion/app/image-reply-state.mjs';

test('preparation, generation and repair consume one allowance; nested work is not double counted', async () => {
  let clock = 0;
  const budget = createTurnBudget({ limitMs: 100, now: () => clock });
  await budget.run('vision', () => { clock += 25; });
  assert.equal(budget.remainingMs(), 75);
  const close = budget.enter('reply');
  await budget.run('generation', () => { clock += 50; });
  assert.equal(budget.remainingMs(), 25);
  await budget.run('repair', () => { clock += 15; }); close();
  assert.equal(budget.snapshot().processingMs, 90);
  assert.equal(budget.remainingMs(), 10);
});
test('parallel quote and image preparation count elapsed processing once; idle collection and image jobs do not consume it', () => {
  let clock = 0;
  const budget = createTurnBudget({ limitMs: 100, now: () => clock });
  const quote = budget.enter('quote'); clock = 10;
  const vision = budget.enter('vision'); clock = 30; quote(); clock = 40; vision();
  assert.equal(budget.snapshot().processingMs, 40);
  clock += 600000; assert.equal(budget.remainingMs(), 60);
  const reply = budget.enter('reply'); clock += 5; reply(); reply();
  assert.equal(budget.snapshot().processingMs, 45);
});
test('exhausted allowance does not call a subsequent provider or accept expired output', async () => {
  let clock = 0, calls = 0;
  const budget = createTurnBudget({ limitMs: 100, now: () => clock });
  await assert.rejects(budget.run('generation', () => { clock = 100; return 'expired'; }), { name: 'TimeoutError' });
  await assert.rejects(budget.run('repair', () => { calls++; }), { name: 'TimeoutError' });
  assert.equal(calls, 0);
});
test('hung providers release the stage even when they ignore cancellation; late completion cannot change its recorded outcome', { timeout: 1500 }, async () => {
  const budget = createTurnBudget({ limitMs: 40 });
  let signal, release;
  const start = performance.now();
  const operation = budget.run('generation', s => { signal = s; return new Promise(resolve => { release = resolve; }); });
  await assert.rejects(operation, { name: 'TimeoutError' });
  assert.equal(signal.aborted, true); assert.ok(performance.now() - start < 500);
  const before = budget.snapshot(); release('late'); await sleep(5);
  assert.deepEqual(budget.snapshot(), before);
  assert.equal(before.stages[0].outcome, 'timeout');
});
test('new input cancels a hung repair immediately and releases active accounting', { timeout: 1500 }, async () => {
  const budget = createTurnBudget({ limitMs: 1000 }), controller = new AbortController();
  let signal;
  const operation = budget.run('repair', s => { signal = s; return new Promise(() => {}); }, { signal: controller.signal });
  await Promise.resolve(); controller.abort(new Error('new input'));
  await assert.rejects(operation, /new input/); assert.equal(signal.aborted, true);
  assert.equal(budget.snapshot().stages[0].outcome, 'cancelled');
  const before = budget.snapshot().processingMs; await sleep(5);
  assert.equal(budget.snapshot().processingMs, before);
});
test('collection, queue, voice and delivery are observed separately from text processing and contain no identities', async () => {
  let clock = 1800000000000;
  const timing = createTurnTiming({ now: () => clock, budget: createTurnBudget({ now: () => clock }) });
  clock += 900; timing.collected(); clock += 30; timing.queued(); clock += 500; timing.started();
  const voice = timing.observe('voice'); clock += 12000; voice();
  const delivery = timing.observe('delivery'); clock += 12; delivery('unconfirmed');
  const row = timing.snapshot();
  assert.equal(row.collectionMs, 900); assert.equal(row.queueMs, 500); assert.equal(row.processingMs, 0);
  assert.equal(row.observations[0].durationMs, 12000); assert.equal(row.observations[1].outcome, 'unconfirmed');
  assert.ok(!/userId|accountId|content|text|token|nickname/iu.test(JSON.stringify(row)));
});
test('taking a merged QQ turn carries all completed preparations and the latest account through the real turn queue', async () => {
  let clock = 1800000000000;
  const make = () => createTurnTiming({ now: () => clock, budget: createTurnBudget({ limitMs: 100, now: () => clock }) });
  const a = make(); await a.budget.run('vision', () => { clock += 20; }); a.queued();
  const b = make(); await b.budget.run('quote', () => { clock += 10; }); b.queued();
  const turns = createQqTurns();
  turns.enqueue('fixture', { text: 'a', incomingRevision: 1, timing: a, mediaAccount: { id: 'old-bot' } });
  turns.enqueue('fixture', { text: 'b', incomingRevision: 2, timing: b, mediaAccount: { id: 'current-bot' } });
  const turn = turns.take('fixture'); assert.equal(turn.text, 'a\nb');
  assert.equal(turn.timing.budget.remainingMs(), 70); assert.equal(turn.mediaAccount.id, 'current-bot');
  assert.equal(turn.timing.snapshot().receivedAt, a.snapshot().receivedAt);
});
test('queued input expires after sixty seconds, while a fresh merged input remains actionable', () => {
  let clock = 0;
  const first = createTurnTiming({ now: () => clock }); first.queued(); clock = 60001;
  assert.equal(first.isQueueExpired(), true);
  const fresh = createTurnTiming({ now: () => clock }); fresh.queued(); fresh.absorb(first);
  assert.equal(fresh.isQueueExpired(), false);
});
test('debounced inputs retain earlier preparation costs even if only the latest callback reaches the dispatcher', async () => {
  let clock = 1800000000000;
  const make = () => createTurnTiming({ now: () => clock, budget: createTurnBudget({ limitMs: 100, now: () => clock }) });
  const turns = createQqTurns(), a = make();
  turns.receive('fixture', a); await a.budget.run('vision', () => { clock += 25; });
  const b = make(), revision = turns.receive('fixture', b);
  turns.enqueue('fixture', { text: 'merged text', incomingRevision: revision, timing: b });
  assert.equal(turns.take('fixture').timing.budget.remainingMs(), 75);
  const c = make(), nextRevision = turns.receive('fixture', c);
  turns.enqueue('fixture', { text: 'next turn', incomingRevision: nextRevision, timing: c });
  assert.equal(turns.take('fixture').timing.budget.remainingMs(), 100, 'old costs must not charge the next turn');
});
test('all first replies have zero artificial delay; only natural subsequent bubble boundaries are retained', () => {
  for (const text of ['嗯', '解释一下'.repeat(20)]) for (const elapsed of [0, 300, 15000]) {
    assert.equal(firstReplyPause(text, 'fixture reply', elapsed, () => { throw Error('No jitter needed'); }), 0);
  }
  assert.equal(qqReplyBubbles('一段正常的聊天回复，不需要拆成好几条。').length, 1);
});

const source = fs.readFileSync(new URL('../../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
function replyHarness({ budgetMs = 150, generate, gallery = async () => null, review, rows, userText = 'fixture', flowFn = () => ({}),
  persona = '', soulResult = null, buildPrompt = () => '', sourceOverride = source } = {}) {
  const histories = new Map([['qq:111111', rows ?? [{ role: 'user', content: 'fixture', ts: 1 }]]]);
  let calls = 0;
  const context = vm.createContext({ createTurnTiming, boundedStream, replyInputText, isolatedQqPromptAgent, chatHists: histories,
    chatAgents: [{ id: 'fixture', name: 'fixture', persona }], Date,
    lifeFor: () => null, mst: () => ({}), ruleScore: () => ({}), decayIco: () => ({}), appraise: () => ({}), generateCandidates: () => [],
    runPipeline: () => ({ labels: [], valence: 0 }), qzoneFactsForUser: () => ({}), resolveImageReplyState: () => null,
    lastImageDelivery: () => null, qqImageJobs: new Map(), readGalleryFacts: gallery,
    resolveModel: () => ({}), buildDialogueContext: () => ({ messages: [], note: '' }), qqSoul: { prepare: () => soulResult, publicPersona: () => 'PUBLIC_ROLE' },
    conversationFlow: flowFn, buildChatSystemPrompt: buildPrompt, stateSnapshot: () => ({}), stickerOn: () => false,
    voiceCapabilityContext: () => '', naturalChatPrompt: () => '', shortSocialTurn: () => false, imageEngineStatus: () => ({}), conversationGuidance: () => '',
    imageDeliveryContext: () => '', qqMediaJobs: { pending: () => false }, imageReplyStateContext: () => '',
    ctx: { llm: { stream: options => { calls++; return generate(options, calls); } } }, stripThink: text => text,
    mediaIntent: () => ({}), extractReplyMedia: text => ({ text }), extractVisible: text => ({ text, tokens: [] }),
    cleanServiceNotices: text => text, naturalizeQqPunctuation: text => text, REPLY_POLICY: 'fixture',
    finalizeReply: review ?? (async (text, _, repair) => ({ text: text || 'safe timeout fallback', revised: !text, reasons: [] })),
    console: { log: () => {} },
  });
  const start = sourceOverride.indexOf('    const runChatTurn = async'), end = sourceOverride.indexOf("    // ---- ⑤'", start);
  assert.ok(start > 0 && end > start);
  vm.runInContext(sourceOverride.slice(start, end) + '\nglobalThis.reply = runChatTurn;', context);
  const timing = createTurnTiming({ budget: createTurnBudget({ limitMs: budgetMs }) });
  const run = () => context.reply('fixture', userText, null, 'qq:111111', null, '', '111111', { isCurrent: () => true }, [], true, timing);
  return { run, timing, calls: () => calls, histories, context };
}
test('actual main reply shares transcript plus typed correction between flow and review while preserving raw source', async () => {
  const rows = [{ role: 'user', content: '[语音]', audio: { parts: [{ status: 'transcribed', text: '周六见' }] }, ts: 1 },
    { role: 'user', content: '不对，我说的是周日', ts: 2 }];
  const before = structuredClone(rows), raw = '[语音]\n【本条语音附件】...\n不对，我说的是周日';
  let flowInput, reviewInput;
  const h = replyHarness({ budgetMs: 500, rows, userText: raw, flowFn: value => { flowInput = value; return {}; },
    generate: () => (async function* () { yield { type: 'text-delta', text: '是周日。' }; })(),
    review: async (text, context) => { reviewInput = context; return { text, revised: false, reasons: [] }; } });
  await h.run(); assert.equal(flowInput, '周六见\n不对，我说的是周日');
  assert.equal(reviewInput.user, flowInput); assert.equal(reviewInput.rawInput, raw);
  assert.deepEqual(rows, before, 'unsent output must not rewrite the input or append an assistant receipt');
});
test('actual reply applies declined-detail cues without rewriting typed input or permitting another interview', async () => {
  for (const userText of ['不用分析，正常聊就行', '别解释那么多，我只是随口说说']) {
    const rows = [{ role: 'user', content: '刚把小模型修好了', ts: 1 },
      { role: 'assistant', content: '它是做什么的，接下来准备做什么？', ts: 2 }, { role: 'user', content: userText, ts: 3 }];
    const before = structuredClone(rows); let currentInput;
    const h = replyHarness({ budgetMs: 1000, userText, rows, flowFn: text => {
      currentInput = text; const flow = conversationFlow(text, rows);
      assert.equal(flow.detailRequested, false); assert.equal(flow.stopQuestions, true); return flow;
    }, review: finalizeReply, generate: (_options, call) => (async function* () {
      yield { type: 'text-delta', text: call === 1 ? '你希望我怎么聊呢？' : '好，那就接着聊。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })() });
    const answer = await h.run(); assert.equal(currentInput, userText);
    assert.equal(answer.reply, '好，那就接着聊。'); assert.equal(h.calls(), 2);
    assert.ok(h.timing.snapshot().replyReview.reasons.includes('topic-should-stop'));
    assert.deepEqual(rows, before);
  }
});
test('actual reply preserves a substantive task after a declined explanation without length repair', async () => {
  const userText = '不用分析我的心情，帮我写完整函数';
  const rows = [{ role: 'user', content: userText, ts: 1 }], before = structuredClone(rows);
  const code = '```js\nfunction example() {\n' + '  console.log("synthetic example");\n'.repeat(8) + '}\n```';
  const h = replyHarness({ budgetMs: 1000, userText, rows, flowFn: conversationFlow, review: finalizeReply,
    generate: () => (async function* () { yield { type: 'text-delta', text: code }; yield { type: 'finish', reason: { kind: 'stop' } }; })() });
  const answer = await h.run(); assert.equal(answer.reply, code); assert.equal(h.calls(), 1); assert.deepEqual(rows, before);
});
test('actual reply repairs observed style handling and unsolicited advice once and reports their finite reasons', async () => {
  for (const [draft, reason] of [['好，那就当听你说了一句，收下。', 'explaining-style-handling'],
    ['懂，改来改去还不如直接换个人写方案算了', 'unrequested-style-advice']]) {
    const userText = '别解释那么多，我只是随口说说';
    const rows = [{ role: 'user', content: '这个方案又改了一遍', ts: 1 }, { role: 'user', content: userText, ts: 2 }];
    const before = structuredClone(rows);
    const h = replyHarness({ budgetMs: 1000, userText, rows, flowFn: conversationFlow, review: finalizeReply,
      generate: (_options, call) => (async function* () {
        yield { type: 'text-delta', text: call === 1 ? draft : '嗯，又改一遍。' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })() });
    const answer = await h.run(); assert.equal(answer.reply, '嗯，又改一遍。'); assert.equal(h.calls(), 2);
    assert.ok(h.timing.snapshot().replyReview.reasons.includes(reason));
    assert.equal(h.timing.snapshot().stages.filter(row => row.stage === 'repair').length, 1);
    assert.deepEqual(rows, before);
  }
});
test('actual reply and repair both exclude unrelated old-topic state with the real context builder', async () => {
  const now = Date.now(), userText = '不用分析，正常聊就行';
  const rows = [{ role: 'user', content: 'OLD_THREAD_CANARY：昨晚通宵赶稿', ts: now - 60000 },
    { role: 'assistant', content: '旧话题回复', ts: now - 50000 },
    { role: 'user', content: '换个话题，聊模型', ts: now - 40000 },
    { role: 'assistant', content: '可以，聊模型', ts: now - 30000 },
    { role: 'user', content: '小模型修好了', ts: now - 20000 }, { role: 'user', content: userText, ts: now }];
  const before = structuredClone(rows); let scopedRepair = false;
  const h = replyHarness({ budgetMs: 1000, userText, rows, flowFn: conversationFlow, review: finalizeReply,
    generate: (options, call) => (async function* () {
      assert.doesNotMatch(JSON.stringify(options), /OLD_THREAD_CANARY/);
      if (call === 2) {
        const m = JSON.parse(options.messages[0].content[0].text.split('\n').at(-1));
        scopedRepair = m.contextScope?.basis === 'current-thread' && m.contextScope.olderMessagesOmitted === 2;
      }
      yield { type: 'text-delta', text: call === 1 ? '你的反馈已经收到，我会调整。' : '嗯，小模型修好了。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })() });
  h.context.buildDialogueContext = buildDialogueContext;
  const answer = await h.run(); assert.equal(answer.reply, '嗯，小模型修好了。');
  assert.equal(h.calls(), 2); assert.equal(scopedRepair, true); assert.deepEqual(rows, before);
});
test('repair gets its flow from the repair request once while stable persona and capability context are evaluated once', async () => {
  const requests = []; let prompts = 0, preferences = 0, capabilities = 0;
  const h = replyHarness({ budgetMs: 1000, flowFn: () => ({ note: 'FLOW_ONCE_CANARY' }),
    soulResult: { uid: '111111', persona: 'PUBLIC_PERSONA_CANARY', memoryNote: 'OWN_MEMORY_CANARY' },
    buildPrompt: () => { prompts++; return 'TRUSTED_SYSTEM_CANARY'; },
    review: async (_text, _context, repair) => ({ text: await repair('REPAIR_REQUEST\nFLOW_ONCE_CANARY'), revised: true, reasons: [] }),
    generate: options => (async function* () { requests.push(options); yield { type: 'text-delta', text: 'reply' }; yield { type: 'finish', reason: { kind: 'stop' } }; })() });
  h.context.conversationGuidance = () => { preferences++; return 'OWN_PREFERENCE_CANARY'; };
  h.context.voiceCapabilityContext = () => { capabilities++; return 'VOICE_CAPABILITY_CANARY'; };
  h.context.qzoneFactsForUser = () => ({ context: 'SCOPED_PUBLICATION_CANARY', publicationConfirmed: false });
  await h.run(); assert.equal(requests.length, 2);
  assert.match(requests[0].system, /FLOW_ONCE_CANARY/); assert.doesNotMatch(requests[1].system, /FLOW_ONCE_CANARY/);
  assert.equal((JSON.stringify(requests[1]).match(/FLOW_ONCE_CANARY/g) ?? []).length, 1);
  for (const marker of ['TRUSTED_SYSTEM_CANARY', 'OWN_MEMORY_CANARY', 'OWN_PREFERENCE_CANARY', 'VOICE_CAPABILITY_CANARY', 'SCOPED_PUBLICATION_CANARY'])
    assert.ok(requests.every(r => r.system.includes(marker)), marker);
  assert.equal(prompts, 1); assert.equal(preferences, 1); assert.equal(capabilities, 1);
});
test('repair refreshes picture state, delivered picture context, gallery and dialogue without stale snapshots', async () => {
  let state = { state: 'generating', taskActive: true, latestReceipt: null }, pending = true, deliveries = 'DELIVERY_OLD_CANARY';
  const requests = []; let dialogueReads = 0;
  const h = replyHarness({ budgetMs: 1000,
    gallery: async () => ({ state: 'available', total: state.state === 'generating' ? 10 : 20 }),
    review: async (_text, _context, repair) => ({ text: await repair('repair request'), revised: true, reasons: [] }),
    generate: (options, call) => (async function* () {
      requests.push(options);
      if (call === 1) { state = { state: 'sent', taskActive: false, latestReceipt: { messageId: 17, description: 'NEW_PICTURE_CANARY' } }; pending = false; deliveries = 'DELIVERY_NEW_CANARY'; }
      yield { type: 'text-delta', text: 'reply' }; yield { type: 'finish', reason: { kind: 'stop' } };
    })() });
  h.context.resolveImageReplyState = () => state;
  h.context.imageReplyStateContext = value => value ? 'IMAGE_STATE_CANARY:' + JSON.stringify(value) : '';
  h.context.galleryFactsContext = value => 'GALLERY_CANARY:' + value.total;
  h.context.imageDeliveryContext = () => deliveries;
  h.context.qqMediaJobs = { pending: () => pending };
  h.context.buildDialogueContext = () => { dialogueReads++; return { messages: [], note: 'DIALOGUE_CANARY:' + state.state }; };
  await h.run(); assert.equal(requests.length, 2); const [first, repair] = requests;
  assert.match(first.system, /"state":"generating"/); assert.match(first.system, /GALLERY_CANARY:10/);
  assert.match(first.system, /DELIVERY_OLD_CANARY/); assert.match(first.system, /图片仍在后台/);
  assert.match(repair.system, /"state":"sent"/); assert.match(repair.system, /GALLERY_CANARY:20/);
  assert.match(repair.system, /DELIVERY_NEW_CANARY|NEW_PICTURE_CANARY/); assert.match(repair.system, /DIALOGUE_CANARY:sent/);
  assert.doesNotMatch(repair.system, /"state":"generating"|GALLERY_CANARY:10|DELIVERY_OLD_CANARY|DIALOGUE_CANARY:generating|图片仍在后台/);
  assert.equal((repair.system.match(/IMAGE_STATE_CANARY/g) ?? []).length, 1); assert.equal(dialogueReads, 2);
});
test('a still-active background picture remains in repair context', async () => {
  const requests = [];
  const h = replyHarness({ budgetMs: 1000,
    review: async (_text, _context, repair) => ({ text: await repair('repair request'), revised: true, reasons: [] }),
    generate: options => (async function* () { requests.push(options); yield { type: 'text-delta', text: 'reply' }; yield { type: 'finish', reason: { kind: 'stop' } }; })() });
  h.context.qqMediaJobs = { pending: () => true }; await h.run();
  assert.equal(requests.length, 2); assert.ok(requests.every(r => /图片仍在后台/u.test(r.system)));
});
test('a picture completed during generation has current receipt facts in both repair system and real dialogue notes', async () => {
  const now = Date.now(), requests = [], receipt = { messageId: 55, description: 'synthetic blue picture', ts: now + 1 };
  const rows = [{ role: 'user', content: '帮我生成图片', ts: now - 10000, imageRequest: { jobId: 'fixture', state: 'generating' } },
    { role: 'user', content: '图片进度呢', ts: now }];
  const job = { jobId: 'fixture', status: { state: 'generating' }, inputRecord: { message: rows[0] } };
  let pending = true;
  const h = replyHarness({ budgetMs: 1000, userText: '图片进度呢', rows, review: finalizeReply,
    generate: (options, call) => (async function* () {
      requests.push(options);
      if (call === 1) {
        rows[0].imageRequest = { ...rows[0].imageRequest, state: 'sent', receipt };
        job.status = { state: 'sent', receipt }; pending = false;
      }
      yield { type: 'text-delta', text: call === 1 ? '图片还没发出去，再等一下。' : '图片已经发出去了。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })() });
  Object.assign(h.context, { buildDialogueContext, resolveImageReplyState, imageReplyStateContext,
    qqImageJobs: new Map([['111111', job]]), lastImageDelivery: () => pending ? null : receipt,
    imageDeliveryContext: () => pending ? '' : 'LATEST_DELIVERY_CANARY:synthetic blue picture', qqMediaJobs: { pending: () => pending } });
  const answer = await h.run(); assert.equal(answer.reply, '图片已经发出去了。'); assert.equal(requests.length, 2);
  assert.match(requests[0].system, /"state":"generating"/);
  assert.match(requests[0].system, /"result":"图片在处理，尚未确认发送"/);
  assert.match(requests[1].system, /"state":"sent"/);
  assert.match(requests[1].system, /"result":"有消息ID确认图片已发送"/);
  assert.match(requests[1].system, /LATEST_DELIVERY_CANARY/);
  assert.doesNotMatch(requests[1].system, /"state":"generating"|"result":"图片在处理，尚未确认发送"|图片仍在后台/);
  assert.equal((requests[1].system.match(/【图片任务的结构化实际状态】/gu) ?? []).length, 1);
  assert.equal(rows.filter(row => row.role === 'assistant').length, 0);
});
test('actual main reply never falls back to private legacy persona or foreign memory when scoped memory is unavailable', async () => {
  for (const soulResult of [null, { uid: '222222', persona: 'OTHER_PRIVATE_PERSONA', memoryNote: 'OTHER_PRIVATE_MEMORY' }]) {
    let promptPersona, system;
    const h = replyHarness({ budgetMs: 500, persona: 'LEGACY_PRIVATE_PERSONA', soulResult,
      buildPrompt: agent => { promptPersona = agent.persona; return agent.persona; },
      generate: options => { system = options.system; return (async function* () { yield { type: 'text-delta', text: '你好。' }; })(); } });
    await h.run(); assert.match(promptPersona, /PUBLIC_ROLE/u); assert.doesNotMatch(system, /LEGACY_PRIVATE|OTHER_PRIVATE/u);
  }
});
for (const draft of ['修好了就好，卡了挺久吧', '修好了就好，哪一步出的问题']) test(`actual reply repairs an unpunctuated follow-up once: ${draft}`, async () => {
  const rows = [
    { role: 'assistant', content: '今天忙什么呢', ts: 1 },
    { role: 'user', content: '修模型', ts: 2 },
    { role: 'assistant', content: '哪一块，接下来打算做什么', ts: 3 },
    { role: 'user', content: '刚把那个小模型修好了', ts: 4 },
  ];
  const h = replyHarness({ budgetMs: 1000, userText: rows.at(-1).content, rows, flowFn: conversationFlow, review: finalizeReply,
    generate: (_options, call) => (async function* () {
      yield { type: 'text-delta', text: call === 1 ? draft : '修好了，搞定一件事。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    })(),
  });
  const answer = await h.run();
  assert.equal(answer.reply, '修好了，搞定一件事。');
  assert.equal(h.calls(), 2);
  assert.equal(h.timing.snapshot().stages.filter(stage => stage.stage === 'repair').length, 1);
  const observed = h.timing.snapshot().replyReview;
  assert.equal(observed.revised, true); assert.ok(observed.reasons.includes('topic-should-stop'));
  assert.equal(observed.initialChars, [...draft].length); assert.equal(observed.finalChars, [...answer.reply].length);
});
test('actual reply handler bounds a hung gallery and model within the same allowance without committing unsent text', { timeout: 1500 }, async () => {
  const f = replyHarness({ budgetMs: 60, gallery: () => new Promise(() => {}), generate: () => { throw Error('must not start after gallery exhausted budget'); } });
  const reply = await f.run(); assert.match(reply.reply, /回复没完成/u);
  assert.equal(f.calls(), 0); assert.equal(f.histories.get('qq:111111').length, 1);
  assert.equal(f.timing.snapshot().stages.find(row => row.stage === 'gallery').outcome, 'timeout');
});
test('actual reply handler gives repair only remaining time and discards a repair provider that hangs', { timeout: 1500 }, async () => {
  const f = replyHarness({ budgetMs: 150,
    generate: (options, call) => call === 1 ? (async function* () { await sleep(70); yield { type: 'text-delta', text: 'draft' }; })()
      : { [Symbol.asyncIterator]() { return this; }, next: () => new Promise(() => {}), return: async () => ({ done: true }) },
    review: async (_, __, repair) => { try { return { text: await repair('repair fixture'), revised: true, reasons: [] }; }
      catch { return { text: 'safe repair fallback', revised: true, reasons: ['repair-unavailable'] }; } },
  });
  const began = performance.now(), reply = await f.run();
  assert.equal(reply.reply, 'safe repair fallback'); assert.equal(f.calls(), 2);
  assert.ok(performance.now() - began < 500);
  const rows = f.timing.snapshot().stages;
  assert.equal(rows.find(row => row.stage === 'repair').outcome, 'timeout');
  assert.ok(rows.find(row => row.stage === 'repair').durationMs < 140);
});
test('actual reply handler never sends late truncated generation as the final answer', { timeout: 1500 }, async () => {
  const f = replyHarness({ budgetMs: 40, generate: () => (async function* () {
    yield { type: 'text-delta', text: 'unreviewed truncated draft' }; await new Promise(() => {});
  })() });
  const reply = await f.run(); assert.match(reply.reply, /回复没完成/u); assert.doesNotMatch(reply.reply, /truncated/u); assert.equal(f.calls(), 1);
  assert.equal(f.timing.snapshot().failures.at(-1).code, 'processing-timeout');
});

test('the inner stream deadline is typed as timeout so partial drafts are cleared even when it wins', async () => {
  await assert.rejects(async () => {
    for await (const chunk of boundedStream(() => (async function* () {
      yield { type: 'text-delta', text: 'partial' }; await new Promise(() => {});
    })(), 20)) assert.equal(chunk.text, 'partial');
  }, { name: 'TimeoutError', message: 'Reply generation timed out' });
});

for (const kind of ['max-tokens', 'error', 'aborted', 'tool-calls']) test(`actual reply discards partial text on ${kind} finish before voice delivery`, async () => {
  const f = replyHarness({ budgetMs: 500, generate: () => (async function* () {
    yield { type: 'text-delta', text: 'PRIVATE_UNFINISHED_SENTENCE' };
    yield { type: 'finish', reason: { kind } };
  })() });
  const result = await f.run();
  assert.doesNotMatch(result.reply, /PRIVATE_UNFINISHED/);
  assert.match(result.reply, /没生成完整/u);
  assert.equal(f.calls(), 1);
  assert.equal(f.timing.snapshot().failures.at(-1).code, 'model-incomplete');
});

for (const status of [401, 402, 429, 503]) test(`actual main reply explains model HTTP ${status} without exposing errors or adding repair calls`, async () => {
  const f = replyHarness({ budgetMs: 500, generate: () => (async function* () {
    yield { type: 'text-delta', text: 'PRIVATE_PARTIAL' };
    yield { type: 'finish', reason: { failure: { status, message: 'PRIVATE_ERROR', requestId: 'PRIVATE_ID' } } };
  })() });
  const reply = await f.run();
  assert.ok(reply.reply); assert.doesNotMatch(reply.reply, /PRIVATE/u);
  assert.equal(f.calls(), 1); assert.equal(f.timing.snapshot().modelOutcome, 'empty');
  assert.equal(f.timing.snapshot().failures.at(-1).code, { 401: 'model-auth', 402: 'model-balance', 429: 'model-rate-limit', 503: 'model-unavailable' }[status]);
});
test('production continuation collector no longer calls a remote model to decide whether to wait', () => {
  const start = source.indexOf('    const collectQqTurn = createTurnCollector('), end = source.indexOf("    console.log('[self] qq deadline", start);
  let options;
  vm.runInNewContext(source.slice(start, end), { createTurnCollector: value => { options = value; }, console: { log() {} } });
  assert.equal(options.assess, undefined);
});
