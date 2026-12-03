// Text-only audition preparation. Never launches a model or sends anything.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { prepareVoiceText, VOICE_TEXT_VERSION } from '../companion/app/voice-text.mjs';
import { voiceRuntimeStatus } from '../companion/app/reply-voice.mjs';

const cases = [
  ['greeting', '嗯，我在呢', true],
  ['comfort', '别着急，不是你的错。你想说的时候，我听着。', true],
  ['nickname', '鱼片，你慢慢说。', true],
  ['time', '明天15:05见，不是15:50。', true],
  ['date', '约在2026-11-30，别记成12月。', true],
  ['money', '总共￥12.50，不是125元。', true],
  ['percentage', '不是涨3.5%，是下降2.05%。', true],
  ['mixed-language', '给Alice发QQ，AI的话题晚点聊。', true],
  ['stage-direction', '（轻笑）被你猜中了。', true],
  ['factual-parentheses', '明天下午（不是今天）再去。', true],
  ['code', '执行`npm run build`。', false],
  ['link', '资料在https://example.test。', false],
  ['long-explanation', '完整说明需要保留所有条件，不适合截断。'.repeat(9), false],
  ['exact-quotation', '2026年11月30日', false, { exact: true }],
];
const samples = cases.map(([id, original, eligible, options]) => {
  const result = prepareVoiceText(original, options);
  assert.equal(result.eligible, eligible, id);
  return { id, ...result, audioGenerated: false, listeningReview: 'pending' };
});
const preview = await fs.readFile(new URL('../companion/app/voice-engine/breeze_preview.py', import.meta.url), 'utf8');
assert.match(preview, /CHAT_INSTRUCTION = ""/u);
assert.match(preview, /DEFAULT_SEED = 42/u);
const runtime = voiceRuntimeStatus();
assert.equal(runtime.speech.identityVerified, true);
const report = { version: VOICE_TEXT_VERSION, checkedAt: new Date().toISOString(), passed: true,
  scope: 'Text-only preparation with synthetic audition sentences; not audio generation or listening acceptance',
  engineParameters: { instruction: '', seed: 42, changed: false }, reviewedVoiceIdentityVerified: runtime.speech.identityVerified,
  modelCalls: 0, qqMessagesSent: 0, audioGenerated: 0, samples };
if (process.argv[2]) {
  await fs.mkdir(path.dirname(path.resolve(process.argv[2])), { recursive: true });
  await fs.writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify(report, null, 2));
