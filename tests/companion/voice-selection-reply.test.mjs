import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeContext, formatRuntimeContext, voiceSelectionCorrection } from '../../companion/app/runtime-context.mjs';
import { finalizeReply } from '../../companion/app/reply-review.mjs';
const scope = { accountId: 'fixture', histKey: 'qq:111111' };
const profile = { voice: { id: 'voice-a', label: '清糯日常' }, revision: 15, personalRevision: 2 };
const state = value => buildRuntimeContext({ scope, voiceProfile: { scope, value } });

test('saved selection is explicit without inventing a voice delivery receipt', () => {
  const snapshot = state(profile);
  assert.equal(snapshot.voice.selectionSaved, true); assert.equal(snapshot.lastDelivery.state, 'unknown');
  assert.equal(state({ ...profile, personalRevision: 0 }).voice.selectionSaved, false);
  assert.match(formatRuntimeContext({ scope, voiceProfile: { scope, value: profile } }), /选择已保存并读回/);
});

test('known saved voice cannot be denied merely because the current turn has no switching command or voice send', async () => {
  for (const draft of ['我没看到音色切换。', '我看不到你切换音色。', '我不知道现在是什么音色。', '现在的音色还没法确认。', '还没有切换成功。']) {
    const result = await finalizeReply(draft, { user: '你现在音色切换成功了吗？', runtimeState: state(profile) },
      () => { throw Error('No model needed to correct a verified setting'); });
    assert.equal(result.text, '已经切好了，现在是「清糯日常」。');
    assert(result.reasons.includes('saved-voice-facts-correction'));
    assert(!result.text.includes('已经发'));
  }
});

test('unreadable, unscoped or default-only settings cannot be reported as a successful personal switch', () => {
  const user = '你现在音色切换成功了吗？', draft = '我不知道现在的音色。';
  for (const snapshot of [state(null), state({ ...profile, personalRevision: 0 }),
    buildRuntimeContext({ scope, voiceProfile: { scope: { ...scope, accountId: 'foreign' }, value: profile } })]) {
    assert.equal(voiceSelectionCorrection(draft, user, snapshot), null);
  }
});

test('ordinary conversation, quotations and another person voice are not turned into settings notices', () => {
  for (const user of ['你好', '朋友的声音切换了吗？', '你知道我的声音吗？', '翻译：我不知道现在的音色', '你现在什么音色，顺便讲个笑话']) {
    assert.equal(voiceSelectionCorrection('我不知道现在是什么音色。', user, state(profile)), null);
  }
  for (const draft of ['现在是清糯日常。', '之前没看到切换音色，现在已经确认了。', '你刚才说“我不知道现在是什么音色”。']) {
    assert.equal(voiceSelectionCorrection(draft, '你现在是什么音色？', state(profile)), null);
  }
});

test('facts are re-read at review time rather than borrowing the initial state snapshot', async () => {
  let reads = 0;
  const result = await finalizeReply('我没看到音色切换。', { user: '你现在是什么音色？', runtimeState: state(profile),
    getRuntimeState: () => { reads++; return state({ ...profile, voice: { id: 'voice-b', label: '御姐温润' }, revision: 16 }); } });
  assert.equal(reads, 1); assert.match(result.text, /御姐温润/); assert.doesNotMatch(result.text, /清糯/);
});

test('repair cannot reintroduce denial of the saved voice selection', async () => {
  const result = await finalizeReply('', { user: '你现在是什么音色？', runtimeState: state(profile) }, () => '我不知道现在是什么音色。');
  // Empty replies use the existing empty fallback without requesting a repair.
  assert.equal(result.reasons.includes('saved-voice-facts-correction'), false);
  const repaired = await finalizeReply('现在用什么音色，这得你先喊主人我才回应。',
    { user: '你现在是什么音色？', runtimeState: state(profile) }, async () => '我不知道现在是什么音色。');
  assert.equal(repaired.text, '已经切好了，现在是「清糯日常」。');
});
