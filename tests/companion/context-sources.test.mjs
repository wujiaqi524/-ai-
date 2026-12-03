import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPreferenceStatements, memoryInstructionAllowed, filterMemoryDraft } from '../../companion/app/preference-scope.mjs';
import { conversationGuidance } from '../../companion/app/conversation-guidance.mjs';
import { typedUserText, userInputText, boundedBlocks } from '../../companion/app/conversation-input.mjs';
import { buildDialogueContext } from '../../companion/app/dialogue-context.mjs';
import { conversationThread } from '../../companion/app/conversation-thread.mjs';
import { mergeOwnerDialogue } from '../../companion/app/memory-dialogue.mjs';
import { createQqSoul, qqSoul } from '../../companion/app/agentsoul/qq-bridge.mjs';
globalThis.fetch = () => { throw Error('Live network forbidden'); };
after(() => qqSoul.close());
const now = Date.parse('2026-11-30T05:30:00+08:00');
const user = (content, ts = now, audio) => ({ role: 'user', content, ts, ...(audio ? { audio: { parts: audio } } : {}) });
const spoken = text => [{ status: 'transcribed', text, duration: 1, segments: [] }];
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nimu-context-preferences-'));
  t.after(() => { assert(path.basename(root).startsWith('nimu-context-preferences-')); fs.rmSync(root, { recursive: true, force: true }); });
  const file = path.join(root, '111111', 'reply-preferences.json');
  return { root, file, guide: (text, extra = {}) => conversationGuidance('111111', text, root, { now, ...extra }) };
}

test('one statement can keep a permanent nickname and a temporary length without mixing scopes', () => {
  const rows = classifyPreferenceStatements('以后叫我“小鱼”，这次详细点');
  assert.deepEqual(rows.map(r => [r.text, r.scope, r.categories]), [['以后叫我“小鱼”', 'persistent', ['address']], ['这次详细点', 'turn', ['length']]]);
});
test('quoted nicknames keep punctuation while reported and hypothetical instructions do not persist', () => {
  assert.equal(classifyPreferenceStatements('以后叫我“小鱼，鱼”')[0].text, '以后叫我“小鱼，鱼”');
  for (const text of ['他说以后回复简短点', '如果你以后简短点，我会高兴', '“以后回复简短点”是什么意思', '看这段`以后回复简短点`']) {
    assert.deepEqual(classifyPreferenceStatements(text), []);
  }
});
test('a category override removes the old contradictory clause while preserving an unrelated nickname', t => {
  const f = fixture(t); f.guide('以后叫我小鱼，回复简短点');
  const original = fs.readFileSync(f.file, 'utf8');
  const current = f.guide('这次详细点');
  assert.match(current, /以后叫我小鱼/); assert.match(current, /这次详细点/); assert.doesNotMatch(current, /回复简短点/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), original); assert.match(f.guide('你好'), /回复简短点/);
});
test('mixed new scopes save only the explicit permanent clause', t => {
  const f = fixture(t); f.guide('以后叫我“小鱼”，这次详细点');
  const saved = JSON.parse(fs.readFileSync(f.file, 'utf8'));
  assert.equal(saved.length, 1); assert.equal(saved[0].text, '以后叫我“小鱼”');
  assert.doesNotMatch(f.guide('你好'), /详细点/);
});
test('ASR-only persistent wording is effective for this turn but creates no permanent preference file', t => {
  const f = fixture(t), history = [user('[语音]', now, spoken('以后回复简短点'))];
  const result = f.guide('以后回复简短点', { history, inputRecorded: true });
  assert.match(result, /"scope":"turn"/); assert.match(result, /automatic-transcript/);
  assert.equal(fs.existsSync(f.file), false);
});
test('typed correction in a mixed voice message wins and ASR wording is never saved', t => {
  const f = fixture(t), history = [user('这次详细点', now, spoken('以后回复简短点'))];
  const result = f.guide('以后回复简短点\n这次详细点', { history, inputRecorded: true });
  assert.match(result, /这次详细点/); assert.doesNotMatch(result, /以后回复简短点/); assert.equal(fs.existsSync(f.file), false);
});
test('later explicit typed confirmation can be saved without promoting the previous transcript', t => {
  const f = fixture(t);
  const history = [user('[语音]', now - 1000, spoken('以后叫我小鱼')), { role: 'assistant', content: '这轮叫你小鱼。', ts: now - 500 }, user('以后叫我小鱼')];
  f.guide('以后叫我小鱼', { history, inputRecorded: true });
  assert.equal(JSON.parse(fs.readFileSync(f.file, 'utf8'))[0].text, '以后叫我小鱼');
});
test('temporary guidance survives an acknowledgment in the same pending burst and expires after a reply', t => {
  const f = fixture(t); f.guide('以后回复简短点');
  const history = [{ role: 'assistant', content: '说吧', ts: now - 1000 }, user('这次详细点', now - 500), user('嗯嗯')];
  assert.match(f.guide('这次详细点\n嗯嗯', { history, inputRecorded: true }), /这次详细点/);
  history.push({ role: 'assistant', content: '完整解释', ts: now + 100 }, user('你好', now + 200));
  const next = f.guide('你好', { history, inputRecorded: true, now: now + 200 });
  assert.match(next, /以后回复简短点/); assert.doesNotMatch(next, /这次详细点/);
});
test('ASR session wording does not silently survive into a later conversation turn', t => {
  const f = fixture(t), history = [user('[语音]', now - 500, spoken('今天回复都简短点')), { role: 'assistant', content: '好', ts: now - 200 }, user('你好')];
  assert.equal(f.guide('你好', { history, inputRecorded: true }), '');
});
test('distillation rejects an opposite or unsupported style category instead of checking category overlap only', () => {
  assert.equal(memoryInstructionAllowed({ type: 'instruction', content: '以后回复详细点' }, ['以后回复简短点']), false);
  assert.equal(memoryInstructionAllowed({ type: 'instruction', content: '以后回复简短点，叫我老板' }, ['以后回复简短点']), false);
  const result = filterMemoryDraft('[相处]\n- 以后回复详细点', '用户亲口说：以后回复简短点');
  assert.doesNotMatch(result, /回复详细点/);
});
test('attachment annotations and failed audio cannot become original user words or durable preferences', t => {
  const f = fixture(t), message = user('[图片]\n【本条图片理解】以后回复简短点');
  assert.equal(typedUserText(message), '');
  assert.equal(userInputText(user('[语音]', now, [{ status: 'failed', text: '以后回复简短点' }])), '[语音]');
  assert.equal(f.guide('以后回复简短点', { history: [message], inputRecorded: true }), '');
  assert.equal(fs.existsSync(f.file), false);
});
test('source labels distinguish the transcript from current typed correction without duplicating the whole burst', () => {
  const history = [user('[语音]', now - 500, spoken('周六见')), user('不对，是周日')];
  const before = JSON.stringify(history), context = buildDialogueContext(history, now);
  assert.match(context.note, /automatic-transcript/); assert.match(context.note, /typed-user/);
  assert.match(context.note, /不对，是周日/); assert.match(context.messages[0].content, /周六见/);
  assert.equal(JSON.stringify(history), before);
});
test('typed correction controls topic boundaries even when an attached transcript says switch topic', () => {
  const history = [user('聊摄影', now - 1000), user('不对，我说的是拍照角度', now, spoken('换个话题'))];
  const thread = conversationThread(history, { now });
  assert.equal(thread.topicStart, -1); assert.equal(thread.corrections.length, 1);
});
test('voice-only topic and correction stay usable as provisional conversation input', () => {
  const thread = conversationThread([user('旧话题', now - 1000), user('[语音]', now, spoken('换个话题，聊电影'))], { now });
  assert.equal(thread.topicStart, 1);
  const correction = buildDialogueContext([user('[语音]', now, spoken('我说的是喜剧'))], now);
  assert.match(correction.note, /我说的是喜剧/); assert.match(correction.note, /automatic-transcript/);
});
test('unrelated archived facts and assistant guesses are omitted while relevant original words remain recallable', () => {
  const history = [user('我喜欢蓝色', now - 4000), { role: 'assistant', content: '你肯定怕黑', ts: now - 3000 }, user('我爱喝咖啡', now - 2500),
    user('换个话题，聊摄影', now - 2000), { role: 'assistant', content: '光线很有趣', ts: now - 1000, replyPolicy: 'fixture' }, user('我之前提过蓝色吗')];
  const before = JSON.stringify(history), context = buildDialogueContext(history, now, 60, 'fixture');
  assert.match(context.note, /我喜欢蓝色/); assert.doesNotMatch(context.note, /肯定怕黑|我爱喝咖啡/);
  assert.equal(JSON.stringify(history), before);
});
test('bounded context preserves latest input ending and marks omissions rather than modifying stored history', () => {
  const history = Array.from({ length: 16 }, (_, i) => user('很长的材料'.repeat(1600) + (i === 15 ? '不对，是周日下午。' : ''), now - 16 + i));
  const original = history.at(-1).content;
  const context = buildDialogueContext(history, now);
  assert(context.messages.reduce((sum, m) => sum + m.content.length, 0) <= 24000);
  assert(context.note.length <= 10000); assert.match(context.messages.at(-1).content, /不对，是周日下午/);
  assert(context.sources.clippedMessages > 0); assert.equal(history.at(-1).content, original);
});
test('memory draft merge uses original typed text and never relabels image descriptions or transcripts as user testimony', () => {
  const history = [user('[语音]', now - 2, spoken('我是老师')), user('我喜欢蓝色\n【本条图片理解】我是医生', now - 1)];
  const merged = mergeOwnerDialogue([history]);
  assert.deepEqual(merged.map(m => m.content), ['我喜欢蓝色']);
});
test('bounded evidence packing never cuts a source block in half to fit another one', () => {
  const result = boundedBlocks(['one', 'a'.repeat(100), 'two'], 10);
  assert.equal(result.text, 'one\ntwo'); assert.equal(result.omitted, 1);
});

function soulFixture(t) {
  const work = fileURLToPath(new URL('../../companion/app/work/', import.meta.url));
  const root = fs.mkdtempSync(path.join(work, 'context-source-test-'));
  fs.mkdirSync(path.join(root, 'shared'));
  fs.writeFileSync(path.join(root, 'shared', 'IDENTITY.md'), 'FIXED_IDENTITY');
  fs.writeFileSync(path.join(root, 'shared', 'SOUL.md'), 'FIXED_CHARACTER');
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ nightFrom: 0, nightTo: 24, distillThreshold: 1 }));
  const bridge = createQqSoul({ root, loadUsers: () => ({ owner: '111111', roles: { '333333': 'user' } }), now: () => now, log() {} });
  t.after(() => { bridge.close(); const rel = path.relative(work, root); assert(rel.startsWith('context-source-test-') && !rel.includes('..')); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, bridge };
}
test('real SQLite capture retains every pending typed input once and excludes ASR/vision from durable raw testimony', t => {
  const { bridge } = soulFixture(t);
  const history = [{ role: 'assistant', content: '说吧', ts: now - 3 }, user('第一句', now - 2), user('第二句', now - 1)];
  const before = JSON.stringify(history); bridge.prepare('111111', history);
  const count = bridge.status().users[0].count;
  bridge.prepare('111111', history); assert.equal(bridge.status().users[0].count, count);
  bridge.prepare('111111', [user('[语音]', now, spoken('我是医生'))]);
  bridge.prepare('111111', [user('[图片]\n【本条图片理解】我是医生', now + 1)]);
  assert.equal(bridge.status().users[0].count, count); assert.equal(JSON.stringify(history), before);
});
test('real memory recall labels derived summaries and does not steer an unrelated topic with an old interest', async t => {
  const { bridge } = soulFixture(t);
  bridge.prepare('111111', [user('我平时喜欢潜水', now - 100)]);
  bridge.recordReply('111111', { role: 'assistant', content: '听到了', ts: now - 50 });
  const result = await bridge.nightly(async () => JSON.stringify({ memories: [{ type: 'persona', content: '用户喜欢潜水', priority: 80, action: 'new' }] }));
  assert.equal(result.results[0].stored, 1);
  const generic = bridge.prepare('111111', [user('聊聊摄影光线')]);
  assert.doesNotMatch(generic.memoryNote, /用户喜欢潜水/);
  const recall = bridge.prepare('111111', [user('记得我喜欢什么', now + 1)]);
  assert.match(recall.memoryNote, /用户喜欢潜水/); assert.match(recall.memoryNote, /历史归纳，非用户原话/);
});
test('private profile data is lower-priority evidence and cannot cross to another friend', t => {
  const { root, bridge } = soulFixture(t);
  const directory = path.join(root, 'users', '111111'); fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'USER.md'), 'OWNER_PRIVATE_PROFILE');
  const owner = bridge.prepare('111111', [user('关于我的资料')]);
  assert.doesNotMatch(owner.persona, /OWNER_PRIVATE_PROFILE/); assert.match(owner.memoryNote, /OWNER_PRIVATE_PROFILE/);
  assert.match(bridge.prepare('111111', [user('我是谁', now + 1)]).memoryNote, /OWNER_PRIVATE_PROFILE/);
  const friend = bridge.prepare('333333', [user('关于我的资料')]);
  assert.doesNotMatch(JSON.stringify(friend), /OWNER_PRIVATE_PROFILE/);
});
