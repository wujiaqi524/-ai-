import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewReply, repairRequest, finalizeReply } from '../../companion/app/reply-review.mjs';
import { summarizeReplyObservations, sanitizeReplyReview } from '../../companion/app/reply-observations.mjs';
const user = '别解释那么多，我只是随口说说';
const history = [{ role: 'user', content: '刚下班，今天没加班' }];
const target = ['explaining-style-handling', 'unrequested-style-advice'];
const flagged = (text, context) => reviewReply(text, context).reasons.filter(reason => target.includes(reason));

test('observed feedback handling and unsolicited replacement advice are checked only on a style correction', () => {
  assert.deepEqual(flagged('好，那就当听你说了一句，收下。', { user, history }), ['explaining-style-handling']);
  assert.deepEqual(flagged('懂，改来改去还不如直接换个人写方案算了', { user: '[图片]不用分析这张图，懂我意思就行' }), ['unrequested-style-advice']);
  assert.deepEqual(flagged('你的反馈已经收到，我会调整措辞。', { user }), ['explaining-style-handling']);
});
test('brief acknowledgments, concrete replies, permission and ordinary comparisons remain valid', () => {
  for (const text of ['好。', '行，那就接着聊。', '嗯，今天没加班。', '你可以不同意我的看法呀。',
    '这个表达还不如刚才那句自然。', '那句就当没听见，哈哈。', '好，我说简单点。']) assert.deepEqual(flagged(text, { user, history }), [], text);
  assert.deepEqual(flagged('好，就当听你说了一句。', { user: '别解释，你就当我随口说说吧' }), []);
});
test('gifts, actual advice requests, quoted analysis and fiction do not inherit the style-only rule', () => {
  for (const [text, current] of [['我收下啦。', '送你这个小礼物'], ['你可以先把步骤整理一下。', '给我一点建议，怎么改方案'],
    ['“你的反馈已经收到”是一种确认收到的说法。', '解释这句话是什么意思'],
    ['她说：“还不如换个人写。”', '写一段虚构对话'], ['那就换个人写。', '正常聊就行，我准备换个人写这个方案']])
    assert.deepEqual(flagged(text, { user: current }), [], current);
});
test('style repair drops the failed draft while preserving the actual user facts', () => {
  const draft = '懂，改来改去还不如直接换个人写方案算了';
  const current = '[图片]不用分析这张图，懂我意思就行';
  const rows = [{ role: 'user', content: '这个方案又改了一遍' }, { role: 'user', content: current }];
  const before = structuredClone(rows);
  const prompt = repairRequest(draft, { user: current, history: rows, reasons: ['unrequested-style-advice'] });
  const material = JSON.parse(prompt.split('\n').at(-1));
  assert.equal(material.draftOmitted, true); assert.equal(material.rejectedDraft, null);
  assert.ok(material.recentUserStatements.some(text => text.includes('方案又改了一遍')));
  assert.doesNotMatch(prompt, /换个人写方案/u); assert.deepEqual(rows, before);
});
test('one repair can replace each observed failure with a contextual reply', async () => {
  for (const [draft, current, reply] of [['好，那就当听你说了一句，收下。', user, '嗯，今天没加班。'],
    ['还不如直接换个人写方案算了', '不用分析，正常聊就行', '嗯，又改一遍。']]) {
    let calls = 0;
    const r = await finalizeReply(draft, { user: current, history }, async request => {
      calls++; assert.equal(JSON.parse(request.split('\n').at(-1)).draftOmitted, true); return reply;
    });
    assert.equal(calls, 1); assert.equal(r.text, reply); assert.equal(r.revised, true);
  }
});
test('valid replies do not call repair and a second failed draft cannot start another repair', async () => {
  const good = await finalizeReply('好。', { user }, () => { throw Error('No repair needed'); });
  assert.equal(good.text, '好。'); assert.equal(good.revised, false);
  let calls = 0;
  const bad = await finalizeReply('你的反馈已经收到，我会调整。', { user }, async () => { calls++; return '还不如直接换个人写'; });
  assert.equal(calls, 1); assert.ok(bad.reasons.includes('repair-rejected'));
  assert.deepEqual(flagged(bad.text, { user }), []);
});
test('new reason codes join the existing anonymous tone category without storing unknown text', () => {
  const review = sanitizeReplyReview({ revised: true, reasons: [...target, 'PRIVATE_UNKNOWN'], initialChars: 30, finalChars: 8 });
  assert.deepEqual(review.reasons, target); assert.equal(review.unclassifiedReasons, 1);
  const r = summarizeReplyObservations([{ outcome: 'sent', modelOutcome: 'received', repairAttempted: true, replyReview: review }]);
  assert.equal(r.categories.tone, 1); assert.equal(r.categories.other, 1); assert.equal(r.naturalnessVerified, false);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE_UNKNOWN/u);
});
