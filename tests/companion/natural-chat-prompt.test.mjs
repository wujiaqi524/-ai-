import test from 'node:test';
import assert from 'node:assert/strict';
import { naturalChatPrompt } from '../../companion/app/natural-chat-prompt.mjs';
import { syntheticChatPrompt, promptVariants } from '../../scripts/compare-chat-naturalness.mjs';

test('experimental candidate can build with synthetic state and retains an explicit example boundary', () => {
  const before = syntheticChatPrompt(promptVariants.baseline, '今天终于下班了', []);
  const after = syntheticChatPrompt(promptVariants.candidate, '今天终于下班了', []);
  assert.ok(after.length < before.length);
  assert.match(after, /虚构表达示例/u);
  assert.match(after, /不是你们的经历/u);
  assert.match(after, /功能结果/u);
});
test('examples do not copy private history, and active intent guidance remains available', () => {
  const history = [{ role: 'user', content: 'PRIVATE_CANARY_123' }];
  const prompt = naturalChatPrompt('先不要建议，还是给我一个办法吧', history);
  assert.doesNotMatch(prompt, /PRIVATE_CANARY/u);
  assert.match(prompt, /当前明确请求建议/u);
  assert.match(naturalChatPrompt('晚安，我睡了'), /收尾/u);
});
