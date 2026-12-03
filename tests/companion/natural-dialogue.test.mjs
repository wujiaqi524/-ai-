import test from 'node:test';
import assert from 'node:assert/strict';
import { checkNaturalDialogue } from '../../scripts/check-natural-dialogue.mjs';
import { conversationFlow, hasConversationQuestion, imageQuestionRequested } from '../../companion/app/conversation-flow.mjs';
import { replyInputText } from '../../companion/app/conversation-input.mjs';
import { reviewReply, finalizeReply, repairRequest } from '../../companion/app/reply-review.mjs';
import { buildDialogueContext } from '../../companion/app/dialogue-context.mjs';
import { qqReplyBubbles } from '../../companion/app/reply-bubbles.mjs';

test('actual voice receipts remain facts across prompt versions while revoked and unconfirmed records are excluded', () => {
  const rows = [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '内部草稿', replyPolicy: 'old', deliveryReceipts: [{ type: 'voice', messageId: 123 }] },
    { role: 'assistant', content: '未确认', deliveryReceipts: [{ type: 'text', messageId: 0 }] },
    { role: 'assistant', content: '已撤销', authorizationRevoked: true, deliveryReceipts: [{ type: 'text', messageId: 456 }] },
    { role: 'user', content: '你刚才在打字吗' },
  ];
  const note = buildDialogueContext(rows, Date.now(), 60, 'current').note;
  assert.match(note, /"type":"voice"/);
  assert.doesNotMatch(note, /"type":"text"/);
  assert.doesNotMatch(note, /messageId/);
});
test('casual 90-character delivery budget splits full content without fragmenting short replies or code', () => {
  const text = '这段说明先把具体事情讲清楚，句子保持连贯，不在几个字之间随便断开。'.repeat(5);
  const pieces = qqReplyBubbles(text, 90);
  assert.ok(pieces.length > 1); assert.equal(pieces.join(''), text);
  assert.ok(pieces.every(p => [...p].length <= 90));
  assert.deepEqual(qqReplyBubbles('好啊，打字聊', 90), ['好啊，打字聊']);
  const code = '```js\n' + 'let value = 1;\n'.repeat(20) + '```';
  assert.deepEqual(qqReplyBubbles(code, 90), [code]);
});

globalThis.fetch = () => { throw Error('Live network forbidden'); };
test('declining analysis or explaining never opens a detailed answer or another style interview', () => {
  const history = [{ role: 'assistant', content: '今天忙什么？' }, { role: 'user', content: '改方案' }, { role: 'assistant', content: '接下来打算做什么？' }];
  for (const user of ['不用分析，正常聊就行', '别解释那么多，我只是随口说说', '不是让你讲步骤，跟我正常聊天',
    '不要长篇大论地解释，我只是随口说说', '不用给我一大堆解释', '不希望你分析那么多', '我没有要求你详细分析', '不想再听你分析']) {
    const flow = conversationFlow(user, history);
    assert.equal(flow.detailRequested, false, user); assert.equal(flow.styleFeedback, true, user);
    assert.equal(flow.stopQuestions, true, user);
    assert.ok(reviewReply('你希望我怎么聊呢？', { user, history }).reasons.includes('topic-should-stop'), user);
    assert.ok(reviewReply('这个事情还可以从更多方面展开说明。'.repeat(5), { user, history }).reasons.includes('too-long-for-chat'), user);
  }
});
test('self-directed casual sharing is not an instruction for the assistant to explain', () => {
  for (const user of ['我只是随口说说', '我想说说今天的事', '随便说说而已'])
    assert.equal(conversationFlow(user).detailRequested, false, user);
  for (const user of ['你说说你的想法', '给我说说原因', '我想听你说说原因'])
    assert.equal(conversationFlow(user).detailRequested, true, user);
});
test('a separate affirmative task survives a declined explanation including an unpunctuated correction', () => {
  for (const user of ['不用分析原因，告诉我这个报错怎么修', '别解释那么多，帮我写完整函数', '不用分析直接给我完整步骤',
    '不要讲步骤，不过我想让你解释一下原因', '不用详细解释，但是给我列出清单', '不要分析，而是描述这张图',
    '解释这个报错不用分析我的心情']) {
    const flow = conversationFlow(user); assert.equal(flow.detailRequested, true, user);
    assert.equal(flow.styleFeedback, false, user);
  }
});
test('double negations preserve permission to explain while quotes and hypotheses do not authorize detail', () => {
  for (const user of ['不是不用分析，解释一下吧', '我不是不想听你分析', '并非不需要解释', '别让我自己分析，你讲讲'])
    assert.equal(conversationFlow(user).detailRequested, true, user);
  for (const user of ['他说“详细解释一下”', '如果要你详细分析呢', '“不用分析”这几个字'])
    assert.equal(conversationFlow(user).detailRequested, false, user);
});
test('a declined picture description remains a conversational reaction while a later actual question survives', () => {
  for (const user of ['[图片]不用分析这张图，懂我意思就行', '[图片]别描述，我就是这个状态', '别把这张图详细描述一遍',
    '我没让你评价好不好看', '不用问我这个图是什么']) {
    assert.equal(imageQuestionRequested(user), false, user);
    const flow = conversationFlow(user); assert.equal(flow.detailRequested, false, user);
    assert.ok(reviewReply('这是一张表情包，表达了你的情绪。', { user: '[图片]' + user }).reasons.includes('explaining-reaction-image'), user);
  }
  for (const user of ['不用分析，读出来图里写了什么', '别描述所有东西，只告诉我哪张适合做头像',
    '不是不让你描述，先说这是什么', '不用比较，描述一下颜色', '不用比较，为什么蓝色更好看']) assert.equal(imageQuestionRequested(user), true, user);
});
test('question punctuation and positive questions still count as new content after an interview', () => {
  const history = [{ role: 'assistant', content: '今天忙什么？' }, { role: 'user', content: '改方案' }, { role: 'assistant', content: '接下来呢？' }];
  for (const user of ['你累吗？', '你好？', '这个怎么办？']) assert.equal(conversationFlow(user, history).stopQuestions, false, user);
  assert.equal(conversationFlow('普通聊聊', history).stopQuestions, true);
});
test('declining an explanation does not forbid necessary clarification for a new vague task', () => {
  const user = '不用解释，帮我改一下这个';
  const history = [{ role: 'assistant', content: '今天忙什么？' }, { role: 'user', content: '改方案' }, { role: 'assistant', content: '接下来呢？' }];
  const flow = conversationFlow(user, history);
  assert.equal(flow.detailRequested, false); assert.equal(flow.styleFeedback, false); assert.equal(flow.stopQuestions, false);
  assert.equal(reviewReply('你想改哪一段？', { user, history }).reasons.includes('topic-should-stop'), false);
});
test('style feedback resumes the conversation rather than interviewing the user about style', () => {
  const user = '不用每句都逗我，正常聊就行';
  const flow = conversationFlow(user);
  assert.equal(flow.styleFeedback, true); assert.equal(flow.stopQuestions, true);
  assert.ok(reviewReply('好的，你希望我用什么方式聊？', { user }).reasons.includes('topic-should-stop'));
  assert.equal(conversationFlow('解释一下什么叫人机感').styleFeedback, false);
  assert.equal(conversationFlow('“正常聊就行”是什么意思').styleFeedback, false);
});
test('targeted repair retains the offered explanation and excludes revoked assistant references', () => {
  const history = [{ role: 'assistant', content: '要不要我解释电影留白？' },
    { role: 'assistant', content: 'REVOKED_REFERENCE', authorizationRevoked: true }];
  const prompt = repairRequest('讲给你听吧', { user: '好呀', history, reasons: ['accepted-offer-not-fulfilled'] });
  assert.match(prompt, /电影留白/u); assert.match(prompt, /recentAssistantStatements/);
  assert.doesNotMatch(prompt, /REVOKED_REFERENCE/);
  assert.doesNotMatch(prompt, /通话按钮/u);
  assert.match(repairRequest('不能发声', { user: '发语音', reasons: ['invented-voice-call-requirement'] }), /通话按钮/u);
});
test('recent media or outing claims are checked without blocking opinions, quotations or explicit imagination', () => {
  for (const text of ['我最近重看了《海上钢琴师》，很有感触。', '最近重看老片，感觉不一样。', '我刚刷到一个视频。', '我今天出门走了一圈。']) {
    assert.ok(reviewReply(text, { user: '聊点电影吧' }).reasons.includes('unverified-first-person-experience'), text);
  }
  for (const text of ['我偏爱慢慢展开人物关系的故事。', '假如我最近重看一部电影，应该会留意配乐。', '“我最近重看了电影”是个经历陈述。', '我最近没出门。', '我看清你这张截图上的文字了。', '我刚翻到你之前的聊天记录。']) {
    assert.equal(reviewReply(text, { user: '正常聊聊' }).reasons.includes('unverified-first-person-experience'), false, text);
  }
});
test('a repeated role interest stops steering unrelated turns but remains available when requested', async () => {
  const history = [{ role: 'assistant', content: '我喜欢白饭。' }, { role: 'user', content: '嗯' }, { role: 'assistant', content: '白饭也挺省事。' }];
  const user = '换个话题，聊电影吧';
  assert.equal(conversationFlow(user, history).repeatedRoleTopic, true);
  assert.ok(reviewReply('电影可以聊，不过还是白饭最踏实。', { user, history }).reasons.includes('repeated-role-topic'));
  assert.equal(conversationFlow('那你喜欢什么口味的米饭？', history).repeatedRoleTopic, false);
  assert.equal(conversationFlow('别总提白饭了', history).repeatedRoleTopic, true);
  assert.equal(conversationFlow('聊电影', history.map(m => ({ ...m, authorizationRevoked: true }))).repeatedRoleTopic, false);
  assert.equal(reviewReply('他说‘我最近重看了电影’。', { user: '解释这句话' }).reasons.includes('unverified-first-person-experience'), false);
  let calls = 0;
  const result = await finalizeReply('我最近重看了一部电影。', { user, history }, async () => { calls++; return '我偏爱那种几个人坐着说话，就能把故事讲开的片子。'; });
  assert.equal(calls, 1); assert.match(result.text, /几个人坐着说话/u);
});
test('an explicit brief request is honored without cutting sentences or rejecting a concise complete replacement', async () => {
  const user = '别一下子发那么多，简短点';
  assert.equal(conversationFlow(user).briefRequested, true);
  assert.equal(conversationFlow('不要太简短，详细解释').briefRequested, false);
  const draft = '这段回复不断展开同一件事情。'.repeat(9);
  assert.ok(reviewReply(draft, { user }).reasons.includes('ignored-brief-request'));
  let calls = 0; const replacement = '我更喜欢小群里随手聊两句的感觉，读到哪儿说到哪儿。有意思的段落就拿出来聊，不用每次都把一本书讲完，也不必认真准备。';
  const result = await finalizeReply(draft, { user }, async () => { calls++; return replacement; });
  assert.equal(calls, 1); assert.equal(result.text, replacement);
  assert.match(conversationFlow('刚下班，今天没加班').note, /随口分享/u);
  const code = '```js\n' + 'const variable = 1;\n'.repeat(10) + '```';
  assert.equal(reviewReply(code, { user: '给我完整函数，说明简短点' }).reasons.includes('ignored-brief-request'), false);
});
test('reaction images are interpreted as conversation, while explicit visual questions may describe details', () => {
  const history = [{ role: 'user', content: '今天改方案改麻了' }, { role: 'assistant', content: '改到怀疑人生了' }];
  assert.ok(reviewReply('我能看见一只小狗，耳朵竖着。', { user: '[图片]', history }).reasons.includes('explaining-reaction-image'));
  assert.equal(reviewReply('这小眼神，跟你刚改完方案一样。', { user: '[图片]', history }).ok, true);
  assert.equal(reviewReply('画面里光线挺暗的，第二张更清楚。', { user: '[图片]这两张哪个更适合？', history }).ok, true);
  assert.equal(reviewReply('这是一只黑色小狗。', { user: '[图片]描述一下是什么动物', history }).ok, true);
  assert.match(conversationFlow('[图片]', history).note, /接梗、赞同、吐槽/u);
});

const interviewHistory = [
  { role: 'assistant', content: '今天忙什么呢？' }, { role: 'user', content: '修模型' },
  { role: 'assistant', content: '做哪一块，要不要说说？' },
];
test('ordinary full-sentence replies stop a repeated interview while requested questions and practical clarification stay available', () => {
  const flow = conversationFlow('刚把那个小模型修好了', interviewHistory);
  assert.equal(flow.stopQuestions, true);
  assert.ok(reviewReply('那接下来准备做什么？', { user: '刚把那个小模型修好了', history: interviewHistory }).reasons.includes('topic-should-stop'));
  assert.equal(reviewReply('总算修好了，这一下轻松多了。', { user: '刚把那个小模型修好了', history: interviewHistory }).ok, true);
  for (const user of ['你继续问我吧', '请你问我一些问题', '给我建议，下一步怎么检查模型？', '详细解释一下模型为什么会坏'])
    assert.equal(conversationFlow(user, interviewHistory).stopQuestions, false, user);
  const revoked = interviewHistory.map(m => ({ ...m, authorizationRevoked: true }));
  assert.equal(conversationFlow('刚把那个小模型修好了', revoked).stopQuestions, false);
  const quoted = interviewHistory.map(m => ({ ...m, content: '“你忙什么？”是一个问句。' }));
  assert.equal(conversationFlow('刚把那个小模型修好了', quoted).stopQuestions, false);
});

test('question markers work without punctuation while statements, quoted questions and suggestions stay distinct', () => {
  for (const text of ['哪一步出的问题', '卡了挺久吧', '你这个模型是做什么的', '今天忙什么呢', '要不要说说', '你呢', '可以么', '修好了就好，哪一块坏了'])
    assert.equal(hasConversationQuestion(text), true, text);
  for (const text of ['修好了就好', '好好休息吧', '慢慢来吧', '我在呢', '我不知道做什么', '我明白你喜欢什么', '我知道你在哪里', '不用告诉我哪里出了问题', '不知道哪里坏了也没关系', '哪个都行', '“你做什么？”是一个问题', '```js\nconst text = "?";\n```'])
    assert.equal(hasConversationQuestion(text), false, text);
});
test('fabricated periods of embodied life are rejected while denial, quotation, hypothetical and technical history stay distinct', () => {
  for (const text of ['我之前也有过一段经常熬到很晚的日子，后来准点走还有点不习惯。', '我以前有过一段天天通勤的日子。', '我也经历过那种加班生活。'])
    assert.ok(reviewReply(text, { user: '今天准点下班' }).reasons.includes('unverified-first-person-experience'), text);
  for (const text of ['我没有经历过那种生活。', '我没去过那里。', '我不是说我去过。', '“我去过那里”是经历陈述。', '假如我有过一段每天通勤的日子，可能会想换条路线。', '我以前有过一段语音发不出去的日子。', '我看清了这张图里的字。'])
    assert.equal(reviewReply(text, { user: '你有类似经历吗' }).reasons.includes('unverified-first-person-experience'), false, text);
  assert.ok(reviewReply('我不是没去过那里。', { user: '你去过吗' }).reasons.includes('unverified-first-person-experience'));
});
test('explicit first-person fiction remains a creative task without promoting quoted or cancelled requests', () => {
  const draft = '我以前有过一段天天加班的日子，窗外的灯灭了，我才合上电脑。';
  const user = '写一段第一人称的加班故事';
  assert.equal(conversationFlow(user).detailRequested, true);
  assert.equal(reviewReply(draft, { user }).reasons.includes('unverified-first-person-experience'), false);
  for (const request of ['朋友说“写一段加班故事”', '不要写加班故事', '写个故事，算了不要写故事'])
    assert.ok(reviewReply(draft, { user: request }).reasons.includes('unverified-first-person-experience'), request);
});
test('a fabricated overtime anecdote uses the existing single repair without replacing it with a new backstory', async () => {
  let calls = 0;
  const result = await finalizeReply('我之前也有过一段经常熬到很晚的日子，后来发现准点走反而不习惯。', { user: '我平时经常加班，今天难得准点下班' }, async () => { calls++; return '今天总算准点收工了。'; });
  assert.equal(calls, 1); assert.equal(result.text, '今天总算准点收工了。');
});
test('ordinary factual repair discards the false draft and unrelated assistant assertions while preserving user input', () => {
  const history = [{ role: 'assistant', content: 'OLD_ASSISTANT_CANARY' }, { role: 'user', content: '今天准点下班' }];
  const snapshot = JSON.stringify(history);
  const prompt = repairRequest('FALSE_DRAFT_CANARY', { user: '今天准点下班', history, reasons: ['unverified-first-person-experience'] });
  const material = JSON.parse(prompt.split('\n').at(-1));
  assert.equal(material.task, 'fresh-reply-from-input'); assert.equal(material.rejectedDraft, null);
  assert.deepEqual(material.recentAssistantStatements, []); assert.deepEqual(material.currentInputs, [{ typedText: '今天准点下班', automaticTranscripts: [] }]);
  assert.doesNotMatch(prompt, /FALSE_DRAFT_CANARY|OLD_ASSISTANT_CANARY/);
  assert.equal(JSON.stringify(history), snapshot);
});
test('repair keeps transcript provenance and quoted attachments separate from user statements', () => {
  const content = '不对，我说的是今天\n【本条引用的已有消息】QUOTE_CONTEXT_CANARY\n【本条图片理解辅助】VISION_NOTE_CANARY';
  const history = [{ role: 'user', content, audio: { parts: [{ status: 'transcribed', text: '我昨天就下班了' }] } }];
  const material = JSON.parse(repairRequest('错误推测', { user: '我昨天就下班了\n不对，我说的是今天', history, reasons: ['unsupported-user-preference'] }).split('\n').at(-1));
  assert.deepEqual(material.currentInputs[0], { typedText: '不对，我说的是今天', automaticTranscripts: ['我昨天就下班了'] });
  assert.doesNotMatch(JSON.stringify(material.recentUserStatements), /QUOTE_CONTEXT_CANARY|VISION_NOTE_CANARY/);
  assert.match(JSON.stringify(material.recentQuotedContext), /QUOTE_CONTEXT_CANARY/);
  assert.doesNotMatch(JSON.stringify(material.recentQuotedContext), /VISION_NOTE_CANARY/);
  assert.equal(material.recentQuotedContext[0].source, 'quoted-context-data');
});
test('necessary references, accepted offers and full code remain available to factual repair', () => {
  const history = [{ role: 'assistant', content: '第一名、第二名、第三名' }, { role: 'user', content: '你刚才给的第二个是什么' }];
  const reference = JSON.parse(repairRequest('我知道你喜欢第二个', { user: history.at(-1).content, history, reasons: ['unsupported-user-preference'] }).split('\n').at(-1));
  assert.match(reference.recentAssistantStatements.join(''), /第二名/);
  for (const user of ['给我完整代码', '这段函数的原文保留']) {
    const material = JSON.parse(repairRequest('CODE_DRAFT_CANARY', { user, reasons: ['unverified-first-person-experience'] }).split('\n').at(-1));
    assert.equal(material.draftOmitted, false); assert.equal(material.rejectedDraft, 'CODE_DRAFT_CANARY');
  }
  for (const draft of ['```js\nconst answer = 42;\n```', '| 项目 | 值 |\n| --- | --- |\n| 答案 | 42 |', '1. 保留这一步的重要内容']) {
    const material = JSON.parse(repairRequest(draft, { user: '继续', history, reasons: ['unverified-first-person-experience'] }).split('\n').at(-1));
    assert.equal(material.draftOmitted, false); assert.equal(material.rejectedDraft, draft);
  }
  const offerHistory = [{ role: 'assistant', content: '我可以讲讲电影留白为什么有用。' }, { role: 'user', content: '好呀' }];
  const offer = JSON.parse(repairRequest('错误经历草稿', { user: '好呀', history: offerHistory, reasons: ['unverified-first-person-experience'] }).split('\n').at(-1));
  assert.equal(offer.draftOmitted, false); assert.match(offer.recentAssistantStatements.join(''), /电影留白/);
});
test('revoked context is excluded from both evidence fields and references', () => {
  const history = [{ role: 'user', authorizationRevoked: true, content: 'REVOKED_USER_CANARY\n【本条引用】REVOKED_QUOTE_CANARY' },
    { role: 'assistant', authorizationRevoked: true, content: 'REVOKED_ASSISTANT_CANARY' }, { role: 'user', content: '今天准点下班' }];
  const prompt = repairRequest('错误草稿', { user: '今天准点下班', history, reasons: ['unverified-first-person-experience'] });
  assert.doesNotMatch(prompt, /REVOKED_.*CANARY/);
});
test('explicit prior-image references keep legacy observation notes in a separate context field', () => {
  const history = [{ role: 'user', content: '[图片]\n【本条图片理解辅助】蓝底白字，OLD_IMAGE_CANARY' },
    { role: 'assistant', content: '那张图是蓝底。' }, { role: 'user', content: '刚才那张图片有什么特点' }];
  const material = JSON.parse(repairRequest('错误经历', { user: history.at(-1).content, history, reasons: ['unverified-first-person-experience'] }).split('\n').at(-1));
  assert.match(JSON.stringify(material.recentReferencedImageContext), /OLD_IMAGE_CANARY/);
  for (const user of ['那张照片有什么特点', '第二张有什么特点']) {
    const value = JSON.parse(repairRequest('错误经历', { user, history, reasons: ['unverified-first-person-experience'] }).split('\n').at(-1));
    assert.match(JSON.stringify(value.recentReferencedImageContext), /OLD_IMAGE_CANARY/);
  }
  assert.doesNotMatch(JSON.stringify(material.recentUserStatements), /OLD_IMAGE_CANARY/);
  const ordinary = JSON.parse(repairRequest('错误经历', { user: '今天准点下班', history, reasons: ['unverified-first-person-experience'] }).split('\n').at(-1));
  assert.equal(ordinary.recentReferencedImageContext, undefined);
});
test('unpunctuated interviews are counted and receive one bounded repair; explicit requests to ask remain allowed', async () => {
  const history = [{ role: 'assistant', content: '今天忙什么呢' }, { role: 'user', content: '修模型' }, { role: 'assistant', content: '哪一块，接下来打算做什么' }];
  const context = { user: '刚把那个小模型修好了', history };
  assert.equal(conversationFlow(context.user, history).stopQuestions, true);
  assert.ok(reviewReply('修好了就好，卡了挺久吧', context).reasons.includes('topic-should-stop'));
  let calls = 0;
  const result = await finalizeReply('修好了就好，哪一步出的问题', context, async () => { calls++; return '修好了，搞定一件事。'; });
  assert.equal(calls, 1); assert.equal(result.text, '修好了，搞定一件事。');
  assert.equal(conversationFlow('你继续问我吧', history).stopQuestions, false);
  assert.equal(reviewReply('哪一步出的问题', { user: '你继续问我吧', history }).ok, true);
});
test('long casual paragraphs get at most one useful repair while coherent short replies and detailed tasks survive', async () => {
  const draft = '今天不用加班，这个消息确实让人轻松了一些，终于可以把自己的时间拿回来。'.repeat(4);
  let calls = 0;
  const fixed = await finalizeReply(draft, { user: '刚下班，今天没加班' }, async request => {
    calls++; assert.match(request, /90字以内/u); return '难得准点下班，这会儿终于能松口气了。';
  });
  assert.equal(calls, 1); assert.match(fixed.text, /准点下班/u);
  const short = '这次总算准时收工，今天属于自己的时间能多一点了，忙了一天也能缓缓。'.repeat(2);
  calls = 0;
  assert.equal((await finalizeReply(short, { user: '刚下班，今天没加班' }, async () => { calls++; })).text, short);
  assert.equal(calls, 0);
  const detail = '第一步先打开面板，核对实际配置。'.repeat(9);
  assert.equal((await finalizeReply(detail, { user: '详细解释一下排查步骤' }, async () => { throw Error(); })).text, detail);
});
test('image questions retain detail budgets and literal quoted instructions do not turn reactions into image tasks', () => {
  for (const user of ['[图片]这两张哪个更适合做头像？', '[图片]评价一下画面构图', '[图片]读出来上面的字']) {
    const flow = conversationFlow(user);
    assert.equal(flow.detailRequested, true, user); assert.equal(flow.allowExpand, true);
  }
  assert.equal(conversationFlow('[图片]“详细解释一下”').detailRequested, false);
  assert.equal(conversationFlow('[图片]这个好看').detailRequested, false);
  assert.ok(reviewReply('画面里是一只小狗，耳朵竖着。', { user: '[图片]这个好看' }).reasons.includes('explaining-reaction-image'));
  assert.equal(reviewReply('第二张更合适，主体清楚，裁成小头像以后也能认出来。'.repeat(4), { user: '[图片]这两张哪个更适合做头像？' }).ok, true);
});
for (const scenario of checkNaturalDialogue().scenarios) test(`${scenario.id} ${scenario.title}: accepts valid variants and enforces explicit boundaries`, () => {
  assert.deepEqual(scenario.failures, [], JSON.stringify(scenario));
});

test('reply working input uses pending transcripts and later typed correction without rewriting original attachments', () => {
  const history = [{ role: 'user', content: '上次旧问题' }, { role: 'assistant', content: '已经答过' },
    { role: 'user', content: '[语音]', audio: { parts: [{ status: 'transcribed', text: '周六见' }] } },
    { role: 'user', content: '不对，我说的是周日' }];
  const before = structuredClone(history);
  const input = replyInputText('[语音]\n【本条语音附件】...\n不对，我说的是周日', history, { inputRecorded: true });
  assert.equal(input, '周六见\n不对，我说的是周日');
  assert.equal(conversationFlow(input, history).kind, 'correction');
  assert.deepEqual(history, before);
  assert.equal(replyInputText('新问题', history), '新问题');
});

test('voice-only feelings guide the reply while failed audio provides no fabricated speech', () => {
  const heard = [{ role: 'user', content: '[语音]', audio: { parts: [{ status: 'transcribed', text: '今天有点烦' }] } }];
  const input = replyInputText('[语音]', heard, { inputRecorded: true });
  assert.equal(conversationFlow(input, heard).support, 'listen');
  const failed = [{ role: 'user', content: '[语音]', audio: { parts: [{ status: 'failed', text: '不得当作识别结果' }] } }];
  const unknown = replyInputText('[语音]', failed, { inputRecorded: true });
  assert.equal(unknown, '[语音]'); assert.equal(conversationFlow(unknown, failed).kind, 'unheard');
});

test('oversized working input keeps the opening and latest correction within the existing character limit', () => {
  const content = '请先看开头。' + '合成内容'.repeat(12000) + '\n最后纠正：别分析我。';
  const history = [{ role: 'user', content }];
  const input = replyInputText(content, history, { inputRecorded: true });
  assert.equal(input.length, 24000); assert.ok(input.startsWith('请先看开头。'));
  assert.ok(input.endsWith('最后纠正：别分析我。')); assert.match(input, /中间因长度省略/u);
  assert.equal(history[0].content, content);
});

test('empty output respects closing, stop questions, correction and no-comfort without another model call', async () => {
  let calls = 0;
  for (const user of ['晚安，我去睡了', '别再问我了', '不对，我说的是昨天', '今天烦，先别安慰我', '[语音未能听清]']) {
    const result = await finalizeReply('', { user }, () => { calls++; throw Error('Do not generate'); });
    assert.match(result.reasons.join(','), /empty-reply-fallback/u);
    assert.doesNotMatch(result.text, /你接着说|你继续|抱抱|加油|想聊什么/u);
    assert.equal(reviewReply(result.text, { user }).ok, true);
  }
  assert.equal(calls, 0);
});

test('failed repair for a specified new topic cannot replace it with a stale persona topic', async () => {
  let calls = 0;
  const result = await finalizeReply('嗯', { user: '换个话题，聊电影' }, async () => { calls++; throw Error('Synthetic unavailable'); });
  assert.equal(calls, 1); assert.match(result.reasons.join(','), /repair-unavailable/u);
  assert.doesNotMatch(result.text, /白饭|蓝色|充电线|你想聊什么/u);
  assert.match(result.text, /没接上/u);
});

test('a valid short reaction is unchanged and a failed replacement cannot trigger a second repair', async () => {
  let calls = 0;
  const valid = await finalizeReply('嗯，我在。', { user: '在吗' }, () => { calls++; });
  assert.equal(valid.revised, false); assert.equal(calls, 0);
  const failed = await finalizeReply('抱抱，一切都会好。', { user: '先别安慰我' }, async () => { calls++; return '加油，别难过。'; });
  assert.equal(calls, 1); assert.ok(failed.reasons.includes('repair-rejected'));
  assert.doesNotMatch(failed.text, /抱抱|加油|一切都会好/u);
});

test('requested lists and code keep necessary content and repair guidance does not force a one-sentence rewrite', async () => {
  const user = '写一个带异常处理的函数';
  const answer = '```js\nfunction read(value) {\n  try {\n    return JSON.parse(value);\n  } catch {\n    return null;\n  }\n}\n```';
  assert.equal(reviewReply(answer, { user }).ok, true);
  let calls = 0; const result = await finalizeReply(answer, { user }, () => { calls++; });
  assert.equal(result.text, answer); assert.equal(calls, 0);
  assert.match(repairRequest('bad', { user }), /步骤或代码时完整给出/u);
});

test('quoted stop instructions and reported farewells do not override an actual current content request', () => {
  for (const user of ['解释“别问我了”这句话', '朋友说“晚安”，帮我想一句回复', '不是让你换话题，接着讲刚才的区别']) {
    const flow = conversationFlow(user, [{ role: 'assistant', content: '先讲第一种情况。' }]);
    assert.notEqual(flow.kind, 'close', user); assert.notEqual(flow.kind, 'stop-interview', user);
  }
});

test('latest explicit support reversal wins within one burst, including typed correction after ASR', () => {
  assert.equal(conversationFlow('今天有点烦，先别安慰我\n还是安慰我一下吧').support, 'listen');
  const advice = conversationFlow('今天难过，不用给建议\n还是给我一点建议');
  assert.equal(advice.noAdvice, false); assert.equal(advice.adviceRequested, true);
  const decline = conversationFlow('给我一点建议\n不用了，别分析我');
  assert.equal(decline.noAdvice, true); assert.equal(decline.adviceRequested, false);
  const input = replyInputText('[语音]', [{ role: 'user', content: '还是给我一点建议', audio: {
    parts: [{ status: 'transcribed', text: '今天有点烦，先别分析我' }],
  } }], { inputRecorded: true });
  assert.equal(conversationFlow(input).adviceRequested, true);
});

test('synonymous refusals and punctuation-separated corrections preserve their latest explicit intention', () => {
  for (const text of ['今天很烦，不需要安慰我', '我不是想让你安慰我，事情本身太烦了']) {
    assert.equal(conversationFlow(text).support, 'no-comfort');
  }
  for (const text of ['今天很烦，不想听建议', '怎么解决？先不用分析，我只想吐槽']) {
    const flow = conversationFlow(text);
    assert.equal(flow.noAdvice, true); assert.equal(flow.adviceRequested, false); assert.equal(flow.support, 'listen');
  }
  assert.equal(conversationFlow('今天很烦，先别安慰我！还是哄哄我吧').support, 'listen');
  assert.equal(conversationFlow('今天很烦，不想听建议！算了，给我一点建议吧').adviceRequested, true);
});

test('double negation and quoted refusals do not suppress a current positive request', () => {
  assert.equal(conversationFlow('今天很烦，不是不需要安慰，我想听你哄哄我').support, 'listen');
  const advice = conversationFlow('今天很烦，不是不想听建议，你帮我想个办法');
  assert.equal(advice.noAdvice, false); assert.equal(advice.adviceRequested, true);
  const quoted = conversationFlow('解释“不需要安慰我”和“不想听建议”是什么意思');
  assert.notEqual(quoted.support, 'no-comfort'); assert.equal(quoted.noAdvice, false);
});

test('an explicit question after a report remains actionable without adopting the quoted instruction', () => {
  const flow = conversationFlow('朋友说“不需要安慰我”，帮我解释是什么意思');
  assert.equal(flow.detailRequested, true); assert.notEqual(flow.support, 'no-comfort');
  const personal = conversationFlow('朋友说“别安慰我”，但我想你哄哄我');
  assert.equal(personal.support, 'listen');
  const reportOnly = conversationFlow('朋友说“别给我建议”');
  assert.equal(reportOnly.noAdvice, false); assert.equal(reportOnly.adviceRequested, false);
});

test('review catches the stale refusal observed in a local model sample and repairs at most once', async () => {
  const user = '今天很烦，先别安慰我！还是哄哄我吧';
  const stale = '好，不安慰，那就哄一下。';
  assert.ok(reviewReply(stale, { user }).reasons.includes('stale-comfort-refusal'));
  let calls = 0;
  const corrected = await finalizeReply(stale, { user }, async () => { calls++; return '抱抱，今天这些事确实够烦的。'; });
  assert.equal(calls, 1); assert.equal(corrected.revised, true);
  assert.equal(reviewReply(corrected.text, { user }).ok, true);
  assert.ok(reviewReply('先说好，这不是建议。', { user: '先不给建议！还是给我一点建议吧' }).reasons.includes('stale-advice-refusal'));
  assert.equal(reviewReply('好，不安慰。', { user: '我不需要安慰' }).ok, true);
});

test('a changed request is answered without preserving the refusal or scolding the user', async () => {
  const user = '今天压力大，不想听建议！算了，给我一点建议吧';
  const draft = '好，先按第一条来：不劝你。既然你又改口了，那就说点具体的。';
  const checked = reviewReply(draft, { user });
  assert.ok(checked.reasons.includes('stale-advice-refusal'));
  assert.ok(checked.reasons.includes('scolding-user-change'));
  assert.ok(reviewReply('你这先拒后准的样子还挺有意思。那就给个办法。', { user }).reasons.includes('scolding-user-change'));
  assert.ok(reviewReply('好，那先不安慰，哄。', { user: '先别安慰我，还是哄哄我吧' }).reasons.includes('stale-comfort-refusal'));
  let calls = 0;
  const result = await finalizeReply(draft, { user }, async () => { calls++; return '先挑最压着你的一件，今晚只理清第一步就行。'; });
  assert.equal(calls, 1); assert.equal(reviewReply(result.text, { user }).ok, true);
  assert.equal(reviewReply('好，先不劝你。', { user: '先别劝我，我就吐槽两句' }).ok, true);
  assert.equal(reviewReply('“既然你又改口”听着像在责怪对方。', { user: '解释“既然你又改口”为什么让人不舒服' }).ok, true);
});
