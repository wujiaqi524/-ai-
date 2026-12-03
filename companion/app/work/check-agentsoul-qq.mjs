import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createQqSoul, qqSoul, recallTerms } from '../agentsoul/qq-bridge.mjs';

globalThis.fetch = () => { throw new Error('Live network forbidden in isolated AgentSoul tests'); };
const root = fs.mkdtempSync('E:/NimuQDock-dsh/companion/app/work/agentsoul-qq-test-');
fs.mkdirSync(path.join(root, 'shared'));
fs.writeFileSync(path.join(root, 'shared', 'IDENTITY.md'), 'COMMON_CHARACTER_IDENTITY');
fs.writeFileSync(path.join(root, 'shared', 'SOUL.md'), 'COMMON_CHARACTER_VALUES');
fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ distillThreshold: 2 }));
const users = { owner: '905475544', defaultRole: 'none', roles: { '3334959535': 'user' } };
let time = Date.parse('2026-10-27T09:00:00+08:00');
const logs = [];
let bridge = createQqSoul({ root, loadUsers: () => users, now: () => time, log: (line) => logs.push(line) });
const owner = '905475544', friend = '3334959535';
function conversation(secret, query) {
  return [
    { role: 'user', content: '我的私人暗号是' + secret, ts: time - 24 * 3600_000 },
    { role: 'assistant', content: '一段旧的套话', ts: time - 24 * 3600_000 + 1000 },
    ...Array.from({ length: 14 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: '普通记录' + index, ts: time - (14 - index) * 1000 })),
    { role: 'user', content: query, ts: time },
  ];
}
const history = conversation('OWNER_ONLY', '我的私人暗号是什么');
const before = JSON.stringify(history);
const ownerContext = bridge.prepare(owner, history, '【关于鱼片】\nOWNER_LEGACY_PRIVATE 与私人暗号有关');
assert.equal(JSON.stringify(history), before);
assert.ok(ownerContext.persona.includes('COMMON_CHARACTER_VALUES'));
assert.ok(ownerContext.memoryNote.includes('OWNER_ONLY'));
assert.ok(ownerContext.memoryNote.includes('OWNER_LEGACY_PRIVATE'));
assert.ok(!ownerContext.memoryNote.includes('一段旧的套话'));
const friendHistory = conversation('FRIEND_ONLY', '我的私人暗号是什么');
const friendContext = bridge.prepare(friend, friendHistory, '【关于鱼片】\nOWNER_LEGACY_PRIVATE 与私人暗号有关');
assert.ok(friendContext.persona.includes('COMMON_CHARACTER_VALUES'));
assert.ok(friendContext.memoryNote.includes('FRIEND_ONLY'));
assert.ok(!JSON.stringify(friendContext).includes('OWNER_ONLY'));
assert.ok(!JSON.stringify(friendContext).includes('OWNER_LEGACY_PRIVATE'));
const statsBefore = bridge.status();
assert.ok(statsBefore.users.every((item) => item.backend === 'sqlite' && item.undistilledCount === 1 && item.distilledCount === 0));
bridge.prepare(owner, history);
assert.equal(bridge.status().users.find((item) => item.uid === owner).count, statsBefore.users.find((item) => item.uid === owner).count);
assert.equal(bridge.prepare('../905475544', history), null);
assert.equal(bridge.prepare('11111111', history), null);
assert.equal(fs.existsSync(path.join(root, 'users', '11111111')), false);
assert.ok(recallTerms('我午餐吃了什么').includes('午饭'));

let modelCalls = 0;
const model = async (system, user) => {
  modelCalls++;
  assert.ok(system.includes('AI 自身的行为或输出'));
  assert.ok(!user.includes('一段旧的套话'));
  assert.ok(!user.includes('OWNER_ONLY') && !user.includes('FRIEND_ONLY')); // Migration does not trigger extraction.
  const content = user.includes('OWNER_FUTURE_SECRET') ? 'OWNER_DISTILLED_PRIVATE' : 'FRIEND_DISTILLED_ONLY';
  return JSON.stringify({ memories: [{ content, type: 'instruction', priority: 90, action: 'new' }] });
};
assert.equal((await bridge.nightly(model)).skipped, 'outside-night-window');
assert.equal(modelCalls, 0);
bridge.prepare(owner, [{ role: 'user', content: 'OWNER_FUTURE_SECRET', ts: time + 100 }]);
bridge.recordReply(owner, { role: 'assistant', content: 'owner response', ts: time + 200 });
bridge.recordReply(friend, { role: 'assistant', content: 'friend response', ts: time + 200 });
time = Date.parse('2026-10-28T03:30:00+08:00');
const distilled = await bridge.nightly(model);
assert.equal(modelCalls, 2);
assert.equal(distilled.results.length, 2);
assert.ok(distilled.results.every((item) => item.stored === 1));
const afterOwner = bridge.prepare(owner, [{ role: 'user', content: '你好', ts: time }]);
const afterFriend = bridge.prepare(friend, [{ role: 'user', content: '你好', ts: time }]);
assert.ok(afterOwner.memoryNote.includes('OWNER_DISTILLED_PRIVATE'));
assert.ok(!afterFriend.memoryNote.includes('OWNER_DISTILLED_PRIVATE'));
assert.ok(afterFriend.memoryNote.includes('FRIEND_DISTILLED_ONLY'));
await bridge.nightly(model);
assert.equal(modelCalls, 2);
assert.ok(fs.existsSync(path.join(root, 'users', owner, 'memory', 'memory.db')));
assert.ok(fs.existsSync(path.join(root, 'users', friend, 'memory', 'memory.db')));
bridge.close();
bridge = createQqSoul({ root, loadUsers: () => users, now: () => time, log: () => {} });
assert.ok(bridge.prepare(owner, [{ role: 'user', content: '你好', ts: time }]).memoryNote.includes('OWNER_DISTILLED_PRIVATE'));
users.roles[friend] = 'none';
assert.equal(bridge.prepare(friend, friendHistory), null);
bridge.close();
qqSoul.close();
const fixtureRelative = path.relative(path.resolve('E:/NimuQDock-dsh/companion/app/work'), fs.realpathSync(root));
assert.ok(fixtureRelative.startsWith('agentsoul-qq-test-') && !fixtureRelative.includes('..'));
fs.rmSync(root, { recursive: true, force: true });
console.log('PASS: upstream AgentSoul SQLite core, real-history copy without extraction, no history edits, duplicate protection, relevant user-only recall, shared personality, per-QQ private files/DB, owner legacy boundary, night-only distillation, one attempt/day, persistence and permission revocation; no live network or production memory writes');
