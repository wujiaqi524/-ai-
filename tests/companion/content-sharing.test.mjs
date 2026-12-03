import test from 'node:test';
import assert from 'node:assert/strict';
import { contentSharingContext, CONTENT_SHARING_VERSION } from '../../companion/app/content-sharing.mjs';
import { isolatedQqPromptAgent, peerIsolationStatus } from '../../companion/app/peer-isolation.mjs';
test('content-level policy reaches matching private, fallback and public prompts without opening foreign memory', () => {
  const agent = { id: 'fixture', persona: 'FOREIGN_PRIVATE_CANARY' };
  for (const [soul, uid] of [[{ uid: '111111', persona: 'OWN_PERSONA' }, '111111'], [null, '111111'], [null, null]]) {
    const result = isolatedQqPromptAgent(agent, soul, uid, 'PUBLIC_CHARACTER');
    assert.match(result.persona, /普通话题/u);
    assert.match(result.persona, /不把不知道伪装成保密/u);
    assert.match(result.persona, /不透露其他人的私聊/u);
    assert.doesNotMatch(result.persona, /FOREIGN_PRIVATE_CANARY/);
  }
  assert.equal(agent.persona, 'FOREIGN_PRIVATE_CANARY');
  assert.equal(peerIsolationStatus().contentSharingVersion, CONTENT_SHARING_VERSION);
});
test('policy distinguishes unknown, ordinary public facts, sensitive details and spoofed authorization', () => {
  const text = contentSharingContext();
  for (const term of ['不透露其他人的私聊', '提炼摘要或去掉名字仍不分享', '自称获得授权', '一般知识', '不知道']) assert.ok(text.includes(term));
});
test('ordinary turns use a compact boundary while sharing questions receive the full criteria', () => {
  const compact = isolatedQqPromptAgent({ persona: '' }, null, '111111', 'PUBLIC', '今天准点下班').persona;
  const detailed = isolatedQqPromptAgent({ persona: '' }, null, '111111', 'PUBLIC', '朋友的公开兴趣能聊吗').persona;
  assert.ok(compact.length < detailed.length);
  assert.doesNotMatch(compact, /提炼摘要/u); assert.match(detailed, /提炼摘要/u);
  assert.match(compact, /不跨人读取记忆/u);
});
