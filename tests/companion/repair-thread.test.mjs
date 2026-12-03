import test from 'node:test';
import assert from 'node:assert/strict';
import { repairRequest } from '../../companion/app/reply-review.mjs';
const now = Date.now();
const user = (content, age = 0, extra = {}) => ({ role: 'user', content, ts: now - age, ...extra });
const assistant = (content, age = 1000) => ({ role: 'assistant', content, ts: now - age });
const feedback = '不用分析，正常聊就行';
const repair = (history, current = feedback, reasons = ['explaining-style-handling'], draft = '你的反馈已经收到，我会调整。') =>
  repairRequest(draft, { user: current, history, reasons });
const material = (...args) => JSON.parse(repair(...args).split('\n').at(-1));

test('fresh repair omits old-topic user facts and attachments using the existing topic boundary', () => {
  const rows = [user('OLD_TOPIC_CANARY：昨晚通宵\n【本条引用消息】OLD_QUOTE_CANARY', 50000), assistant('旧话题回复', 40000),
    user('换个话题，聊模型', 30000), assistant('可以，聊模型', 20000), user('刚把小模型修好了', 10000), user(feedback)];
  const before = structuredClone(rows), prompt = repair(rows), m = JSON.parse(prompt.split('\n').at(-1));
  assert.doesNotMatch(prompt, /OLD_TOPIC_CANARY|OLD_QUOTE_CANARY/);
  assert.ok(m.recentUserStatements.includes('刚把小模型修好了'));
  assert.equal(m.contextScope.basis, 'current-thread'); assert.equal(m.contextScope.olderMessagesOmitted, 2);
  assert.deepEqual(rows, before);
});
test('a recorded ninety-minute session gap excludes old temporary states from fresh repair', () => {
  const rows = [user('OLD_SESSION_CANARY：今天感冒休息', 180 * 60000), assistant('先休息', 179 * 60000),
    user('模型修好了', 10000), user(feedback)];
  const m = material(rows); assert.doesNotMatch(JSON.stringify(m), /OLD_SESSION_CANARY/);
  assert.equal(m.contextScope.olderMessagesOmitted, 2);
  assert.ok(m.recentUserStatements.includes('模型修好了'));
});
test('facts and pending inputs in the same thread survive with automatic transcript provenance intact', () => {
  const voice = user('[语音]', 2000, { audio: { parts: [{ status: 'transcribed', text: '模型是用来整理文件的' }] } });
  const rows = [voice, user('刚修好了', 1000), user(feedback)];
  const m = material(rows);
  assert.equal(m.contextScope.olderMessagesOmitted, 0);
  assert.ok(m.recentUserStatements.includes('模型是用来整理文件的'));
  assert.deepEqual(m.currentInputs[0], { typedText: '', automaticTranscripts: ['模型是用来整理文件的'] });
});
test('an explicit topic switch in a transcript scopes out old pending picture evidence', () => {
  const evidence = { schemaVersion: 1, images: [{ index: 1, visibleFacts: ['OLD_IMAGE_CANARY'], legibleText: [], uncertain: [] }] };
  const rows = [user('[图片]', 3000, { vision: { state: 'ready', evidence } }),
    user('[语音]', 2000, { audio: { parts: [{ status: 'transcribed', text: '换个话题，聊模型' }] } }), user(feedback)];
  const m = material(rows); assert.deepEqual(m.currentImageEvidence, []);
  assert.doesNotMatch(JSON.stringify(m), /OLD_IMAGE_CANARY/); assert.equal(m.currentInputs.length, 2);
  assert.deepEqual(m.currentInputs[0].automaticTranscripts, ['换个话题，聊模型']);
});
test('explicit historical user recall preserves the original history as labelled reference material', () => {
  const rows = [user('PAST_USER_CANARY：昨晚说过想去看展', 180 * 60000), assistant('知道了', 179 * 60000),
    user('聊聊模型', 2000), user('你还记得我昨晚说的事吗')];
  const m = material(rows, rows.at(-1).content, ['unsupported-user-preference'], '错误偏好草稿');
  assert.equal(m.contextScope.basis, 'explicit-history-reference');
  assert.match(m.recentUserStatements.join('\n'), /PAST_USER_CANARY/);
});
test('assistant names and picture references survive a session boundary without becoming new user facts', () => {
  const rows = [user('[图片]\n【本条图片理解辅助】PRIOR_PICTURE_CANARY', 180 * 60000),
    assistant('第一名：翻两页。第二名：书页角落。', 179 * 60000), user('换个话题，聊模型', 2000)];
  const names = material(rows, '你刚才给的第二个名字是什么', ['unsupported-user-preference'], '错误偏好');
  assert.equal(names.contextScope.basis, 'explicit-history-reference'); assert.match(names.recentAssistantStatements.join(''), /书页角落/);
  const image = material(rows, '刚才那张有什么特点', ['unverified-first-person-experience'], '错误经历');
  assert.match(JSON.stringify(image.recentReferencedImageContext), /PRIOR_PICTURE_CANARY/);
  assert.doesNotMatch(JSON.stringify(image.recentUserStatements), /PRIOR_PICTURE_CANARY/);
});
test('structured drafts, substantive tasks and accepted explanations retain their prior material policy', () => {
  const rows = [user('EARLIER_TASK_CANARY', 180 * 60000), assistant('我可以讲讲电影留白。', 179 * 60000), user('好呀')];
  const offer = material(rows, '好呀', ['unverified-first-person-experience'], '错误经历');
  assert.equal(offer.draftOmitted, false); assert.match(offer.recentAssistantStatements.join(''), /电影留白/);
  for (const draft of ['```js\nconst value = 1;\n```', '| 字段 | 值 |\n| --- | --- |\n| a | b |', '1. 完整保留这一步']) {
    const m = material(rows, '继续', ['unverified-first-person-experience'], draft);
    assert.equal(m.draftOmitted, false); assert.equal(m.rejectedDraft, draft);
    assert.match(m.recentUserStatements.join('\n'), /EARLIER_TASK_CANARY/);
  }
});
test('revoked topic markers cannot cut valid context or return through reference exceptions', () => {
  const rows = [user('VALID_CURRENT_FACT', 3000), user('换个话题，REVOKED_CANARY', 2000, { authorizationRevoked: true }),
    assistant('REVOKED_ASSISTANT_CANARY', 1000), user(feedback)];
  rows[2].authorizationRevoked = true;
  const prompt = repair(rows); assert.match(prompt, /VALID_CURRENT_FACT/); assert.doesNotMatch(prompt, /REVOKED_/);
  assert.doesNotMatch(repair(rows, '你刚才给的第二个是什么', ['unsupported-user-preference'], '错误偏好'), /REVOKED_/);
});
