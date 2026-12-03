// Synthetic review fixtures only. Does not read real conversations or user memory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { conversationGuidance } from '../companion/app/conversation-guidance.mjs';
import { buildDialogueContext } from '../companion/app/dialogue-context.mjs';
import { CONTEXT_SOURCE_VERSION } from '../companion/app/conversation-input.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nimu-context-review-'));
const now = Date.now();
const report = { version: CONTEXT_SOURCE_VERSION, checkedAt: new Date(now).toISOString(),
  source: 'Synthetic offline fixtures only', modelCalls: 0, qqMessagesSent: 0, realUserMemoryTouched: false,
  providerTokensMeasured: null, note: 'Character limits are not token measurements; actual usage awaits normal model traffic.', examples: [] };
try {
  const guide = (text, extra = {}) => conversationGuidance('111111', text, root, { now, ...extra });
  guide('以后叫我“小鱼”，回复简短点');
  const temporary = guide('这次详细点');
  assert(temporary.includes('叫我')); assert(!temporary.includes('回复简短点'));
  report.examples.push({ scenario: 'Temporary length override keeps permanent nickname', promptGuidance: temporary,
    followingTurnRestoresOriginalLength: guide('你好').includes('回复简短点') });
  const history = [
    { role: 'user', content: '[语音]', ts: now - 500, audio: { parts: [{ status: 'transcribed', text: '周六见', duration: 1 }] } },
    { role: 'user', content: '不对，是周日下午', ts: now },
  ];
  const context = buildDialogueContext(history, now);
  assert(context.note.includes('automatic-transcript')); assert(context.note.includes('不对，是周日下午'));
  report.examples.push({ scenario: 'Latest typed correction above automatic transcript', messages: context.messages,
    note: context.note, characterAccounting: context.sources });
  const scoped = [
    { role: 'user', content: '我喜欢蓝色', ts: now - 3000 },
    { role: 'user', content: '换个话题，聊摄影', ts: now - 2000 },
    { role: 'assistant', content: '可以聊逆光', ts: now - 1000, replyPolicy: 'fixture' },
    { role: 'user', content: '逆光怎么拍', ts: now },
  ];
  assert(!buildDialogueContext(scoped, now, 60, 'fixture').note.includes('我喜欢蓝色'));
  assert(buildDialogueContext([...scoped, { role: 'user', content: '之前我说喜欢蓝色吗', ts: now + 1 }], now + 1, 60, 'fixture').note.includes('我喜欢蓝色'));
  report.examples.push({ scenario: 'Related archive recall without injecting unrelated interests',
    unrelatedInterestOmitted: true, originalFactRecallableWhenAsked: true, originalHistoryPreserved: true });
  report.passed = true;
} finally {
  assert(path.basename(root).startsWith('nimu-context-review-'));
  fs.rmSync(root, { recursive: true, force: true });
}
if (process.argv[2]) {
  fs.mkdirSync(path.dirname(path.resolve(process.argv[2])), { recursive: true });
  fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify({ version: report.version, passed: report.passed, examples: report.examples.length, modelCalls: 0, realUserMemoryTouched: false }));
