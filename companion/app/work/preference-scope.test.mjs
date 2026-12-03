import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyPreference, activePreferences, filterMemoryDraft, memoryInstructionAllowed, memoryBoundaryContext } from '../preference-scope.mjs';
import { conversationGuidance } from '../conversation-guidance.mjs';
import { generateMemoryDraft } from '../memory-dialogue.mjs';
import { createAccessLease } from '../access-policy.mjs';

globalThis.fetch = () => { throw Error('Live network forbidden'); };
const now = Date.parse('2026-11-01T12:00:00+08:00');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-preferences-'));
  t.after(() => {
    const relative = path.relative(fs.realpathSync(os.tmpdir()), fs.realpathSync(root));
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, file: path.join(root, '111111', 'reply-preferences.json'),
    guide: (text, options = {}) => conversationGuidance('111111', text, root, { now, ...options }),
  };
}

test('scope distinguishes one reply, one conversation and an explicit lasting preference', () => {
  for (const text of ['这次回复简短点', '这条回复详细一些', '你要简短回复', '现在先别追问我']) assert.equal(classifyPreference(text).scope, 'turn', text);
  for (const text of ['今天回复都简短点', '这段聊天别追问我', '这次聊天语气自然些']) assert.equal(classifyPreference(text).scope, 'session', text);
  for (const text of ['以后回复简短点', '平时语气自然一些', '叫我小鱼', '别老是反问我']) assert.equal(classifyPreference(text).scope, 'persistent', text);
  assert.equal(classifyPreference('“以后回复简短点”这句话是什么意思？').scope, 'none');
  assert.equal(classifyPreference('假如你以后回复都很长').scope, 'none');
});

test('turn and session preferences guide replies without creating a permanent preference file', t => {
  const f = fixture(t);
  assert.match(f.guide('这次回复简短点'), /"scope":"turn"/);
  assert.match(f.guide('今天别追问我'), /"scope":"session"/);
  assert.equal(fs.existsSync(f.file), false);
  assert.equal(f.guide('你好'), '');
});

test('a lasting preference survives a restart without writing twice for the same latest statement', t => {
  const f = fixture(t);
  f.guide('以后回复简短点');
  const before = fs.readFileSync(f.file, 'utf8'), stamp = fs.statSync(f.file).mtimeMs;
  f.guide('以后回复简短点');
  assert.equal(fs.statSync(f.file).mtimeMs, stamp);
  assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  assert.match(conversationGuidance('111111', '你好', f.root, { now: now + 1000 }), /以后回复简短点/);
});

test('the newest same-category preference wins, including a return to an older choice', t => {
  const f = fixture(t);
  f.guide('以后回复简短点'); f.guide('以后回复详细一些', { now: now + 1 });
  const detailed = f.guide('你好', { now: now + 2 });
  assert.match(detailed, /以后回复详细一些/); assert.doesNotMatch(detailed, /以后回复简短点/);
  f.guide('以后回复简短点', { now: now + 3 });
  const brief = f.guide('你好', { now: now + 4 });
  assert.match(brief, /以后回复简短点/); assert.doesNotMatch(brief, /以后回复详细一些/);
  assert.equal(JSON.parse(fs.readFileSync(f.file)).length, 3);
});

test('a temporary override affects only the current reply and does not erase the lasting preference', t => {
  const f = fixture(t); f.guide('以后回复简短点');
  const original = fs.readFileSync(f.file, 'utf8');
  const current = f.guide('这次回复详细一点');
  assert.match(current, /这次回复详细一点/); assert.doesNotMatch(current, /以后回复简短点/);
  assert.match(f.guide('你好'), /以后回复简短点/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), original);
});

test('session guidance is reconstructed from this conversation and expires across a long break or new day', t => {
  const f = fixture(t), content = '今天回复都简短点';
  assert.match(f.guide('你好', { history: [{ role: 'user', content, ts: now - 1000 }] }), /今天回复都简短点/);
  assert.equal(f.guide('你好', { history: [{ role: 'user', content, ts: now - 2 * 3600000 }, { role: 'user', content: '你好', ts: now }] }), '');
  const midnight = Date.parse('2026-11-02T00:10:00+08:00');
  assert.equal(f.guide('你好', { now: midnight, history: [{ role: 'user', content, ts: midnight - 30 * 60000 }] }), '');
});

test('the current request wins even when an old preference has a future timestamp', t => {
  const f = fixture(t);
  f.guide('以后回复简短点', { now: now + 86400000 });
  const context = f.guide('这次回复详细一点');
  assert.match(context, /这次回复详细一点/);
  assert.doesNotMatch(context, /以后回复简短点/);
});

test('a newer lasting correction outranks an earlier session preference on following turns', t => {
  const f = fixture(t);
  f.guide('以后回复详细一些', { now });
  const history = [{ role: 'user', content: '今天回复都简短点', ts: now - 1000 }];
  const context = f.guide('你好', { history, now: now + 1 });
  assert.match(context, /以后回复详细一些/);
  assert.doesNotMatch(context, /今天回复都简短点/);
});

test('legacy temporary entries are ignored during reading and the original file stays intact', t => {
  const f = fixture(t); fs.mkdirSync(path.dirname(f.file), { recursive: true });
  const original = JSON.stringify([{ text: '这次回复详细一点', at: 1 }, { text: '以后语气自然点', at: 2 }]);
  fs.writeFileSync(f.file, original);
  const guide = f.guide('你好');
  assert.match(guide, /以后语气自然点/); assert.doesNotMatch(guide, /这次回复详细一点/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), original);
  f.guide('以后别追问我');
  assert.ok(JSON.parse(fs.readFileSync(f.file)).some(entry => entry.text === '这次回复详细一点'), 'adding a preference must preserve legacy records');
});

test('unreadable or malformed storage never gets overwritten and a temporary instruction still works', t => {
  const f = fixture(t); fs.mkdirSync(path.dirname(f.file), { recursive: true }); fs.writeFileSync(f.file, '{broken');
  assert.match(f.guide('以后回复简短点'), /以后回复简短点/);
  assert.match(f.guide('以后回复简短点', { log() {} }), /保存未确认/);
  assert.equal(fs.readFileSync(f.file, 'utf8'), '{broken');
  assert.match(f.guide('这次回复详细一点'), /这次回复详细一点/);
});

test('different users never share preferences and invalid identities cannot write a file', t => {
  const f = fixture(t); f.guide('以后回复简短点');
  assert.equal(conversationGuidance('222222', '你好', f.root), '');
  assert.equal(conversationGuidance('../111111', '以后回复简短点', f.root), '');
});

test('latest preference priority preserves unrelated categories rather than discarding every old setting', () => {
  const result = activePreferences([
    { text: 'old tone and length', categories: ['tone', 'length'] },
    { text: 'new length', categories: ['length'] },
  ]);
  assert.deepEqual(result.map(item => item.categories), [['tone'], ['length']]);
});

test('nightly drafts cannot promote a temporary instruction into a fabricated permanent style', async () => {
  const dialog = '用户亲口说：这次回复简短点';
  const reply = await generateMemoryDraft(async function* () { yield { type: 'text-delta', text: '[鱼片]\n- 今天心情烦躁\n[相处]\n- 以后回复简短点' }; }, {}, dialog);
  assert.doesNotMatch(reply, /心情烦躁|以后回复简短点/);
  assert.match(filterMemoryDraft('[相处]\n- 回复要简短', '用户亲口说：以后回复简短点'), /回复要简短/);
  assert.equal(memoryInstructionAllowed({ type: 'instruction', content: '用户要求以后回复简短' }, ['这次回复简短点']), false);
  assert.equal(memoryInstructionAllowed({ type: 'instruction', content: '用户要求以后回复简短' }, ['以后回复简短点']), true);
  assert.equal(memoryInstructionAllowed({ type: 'instruction', content: '今天回复简短' }, ['以后回复简短点']), false);
  assert.equal(memoryInstructionAllowed({ type: 'persona', content: '用户喜欢蓝色' }, []), true);
});

test('the actual nightly adapter filters saves and updates without changing raw memory records', async () => {
  const source = fs.readFileSync(new URL('../agentsoul/qq-bridge.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('      let sources = [];');
  const end = source.indexOf('      const result = await distiller.maybeDistill();', start);
  assert.ok(start > 0 && end > start);
  const createAdapter = new Function('core', 'config', 'callModel', 'memoryInstructionAllowed', 'memoryBoundaryContext', 'bodyOf', 'createDistillationEngine', 'identity', 'entry', 'createAccessLease', 'loadUsers', source.slice(start, end) + '\nreturn distiller;');
  let raw = [{ role: 'user', content: '〔原发言时间：2026-11-01 12:00〕\n这次回复简短点' }];
  const saves = [], updates = [];
  const core = { memory: {
    getUndistilledMessages: () => raw,
    saveDistilled: records => { saves.push(records); return records.length; },
    updateDistilled: (id, record) => { updates.push({ id, record }); return true; },
  }, logger: {} };
  const adapter = createAdapter(core, {}, async system => system, memoryInstructionAllowed, memoryBoundaryContext,
    text => text.replace(/^〔原发言时间：[^〕]+〕\n/u, ''), value => value, () => ({ uid: '111111' }), { name: '111111' }, createAccessLease,
    () => ({ owner: '111111', roles: {} }));
  const instruction = { type: 'instruction', content: '用户要求以后回复简短' };
  assert.equal(adapter.memory.getUndistilledMessages(), raw);
  assert.equal(adapter.memory.saveDistilled([instruction]), 0);
  assert.equal(adapter.memory.updateDistilled(1, instruction), false);
  assert.equal(updates.length, 0);
  raw = [{ role: 'user', content: '以后回复简短点' }];
  adapter.memory.getUndistilledMessages();
  assert.equal(adapter.memory.saveDistilled([instruction]), 1);
  assert.equal(adapter.memory.updateDistilled(1, instruction), true);
  assert.match(await adapter.callModel('system', 'user'), /记忆与偏好的适用边界/);
  assert.equal(raw[0].content, '以后回复简短点');
});

test('the main reply appends current preference guidance after historical memory', () => {
  const source = fs.readFileSync(new URL('../../patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const marker = source.indexOf('+ (soul?.memoryNote');
  const guidance = source.indexOf("conversationGuidance(soulUserId, text, undefined, { history: hist, inputRecorded })", marker);
  assert.ok(marker > 0 && guidance > marker);
});
