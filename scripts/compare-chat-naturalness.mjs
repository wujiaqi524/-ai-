import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildChatSystemPrompt } from '../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/chat.js';
import { conversationFlow } from '../companion/app/conversation-flow.mjs';
import { naturalChatPrompt, NATURAL_CHAT_PROMPT_VERSION } from '../companion/app/natural-chat-prompt.mjs';
import { shortSocialTurn } from '../companion/app/turn-taking.mjs';
import { requestModel } from '../companion/app/model-request.mjs';
import { reviewReply } from '../companion/app/reply-review.mjs';
import { chatNaturalnessCases } from '../tests/fixtures/chat-naturalness.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, 'docs/review-20261202/chat-naturalness');
const baseline = JSON.parse(fs.readFileSync(path.join(directory, 'baseline-prompt.json'), 'utf8'));
// An explicitly experimental snapshot. Production remains on the original
// expression until a comparison demonstrates a consistent improvement.
const candidate = JSON.parse(fs.readFileSync(path.join(directory, 'candidate-prompt.json'), 'utf8')).expression;
export function syntheticChatPrompt(expression, user, history) {
  const context = { buildChatSystemPrompt, naturalChatPrompt, shortSocialTurn,
    promptAgent: { name: '小鲸鱼', persona: baseline.persona }, stateSnapshot: () => ({}),
    now: Date.now(), agentId: 'synthetic', lifeLines: [], stickerOn: () => false, stickerCats: () => [],
    histKey: 'qq:synthetic', text: user, responseInput: user, hist: history, flow: conversationFlow(user, history),
    voiceRequested: false, voiceCapabilityContext: () => '', soulUserId: null, soul: null,
    replyContext: '', imageEngineStatus: () => ({ available: false }), qzoneFacts: {}, imageState: null, galleryFacts: null };
  return vm.runInNewContext(expression + '\nbaseSystem', context)
    + '\n当前是普通朋友的虚构评测，没有已发送附件或已启动工具，没有私聊记忆；示例不是双方经历。';
}
export const promptVariants = { baseline: baseline.expression, candidate };

async function main(args) {
  if (!args.length) {
    console.log(JSON.stringify({ preview: true, scenarios: chatNaturalnessCases.length, turnsPerScenario: 4,
      maxModelCalls: 96, qqMessagesSent: 0, privateHistoryRead: false, run: '--run' })); return;
  }
  if (![1, 3].includes(args.length) || args[0] !== '--run'
      || args.length === 3 && (args[1] !== '--label' || !/^[a-z0-9-]{1,30}$/u.test(args[2]))) throw Error('Usage: compare-chat-naturalness.mjs --run [--label label]');
  const file = path.join(directory, args.length === 3 ? `multiturn-${args[2]}.json` : 'multiturn-comparison.json');
  if (fs.existsSync(file)) throw Error('Report already exists; preserve the previous comparison');
  const report = { version: NATURAL_CHAT_PROMPT_VERSION, checkedAt: new Date().toISOString(),
    syntheticOnly: true, privateHistoryRead: false, qqMessagesSent: 0, modelCalls: 0, complete: false,
    method: 'Same user script, separately evolving assistant histories. Raw outputs; review flags are diagnostics, not naturalness scores.',
    subjectiveAccepted: false, requestedModel: 'deepseek-flash', parameters: { maxTokens: 350, thinking: 'disabled' },
    moduleHashes: Object.fromEntries(['companion/app/natural-chat-prompt.mjs', 'companion/app/conversation-flow.mjs',
      'companion/app/reply-review.mjs', 'companion/app/model-request.mjs'].map(file => [file,
      createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')])), cases: [] };
  const save = () => fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  for (const scenario of chatNaturalnessCases) {
    const result = { id: scenario.id, title: scenario.title, turns: [], subjectiveScores: null };
    const histories = { baseline: [], candidate: [] }; report.cases.push(result);
    for (const user of scenario.turns) {
      const turn = { user, outputs: {} }; result.turns.push(turn);
      const variants = await Promise.allSettled(Object.entries(promptVariants).map(async ([name, expression]) => {
        const system = syntheticChatPrompt(expression, user, histories[name]);
        const started = Date.now(); report.modelCalls++;
        let usage;
        const text = await requestModel([{ role: 'system', content: system }, ...histories[name], { role: 'user', content: user }],
          { timeout: 20000, maxTokens: 350, onUsage: value => { usage = value; } });
        const checked = reviewReply(text, { user, history: histories[name] });
        turn.outputs[name] = { text, elapsedMs: Date.now() - started, promptChars: system.length, reasons: checked.reasons, usage };
        histories[name].push({ role: 'user', content: user }, { role: 'assistant', content: text });
      }));
      if (variants.some(value => value.status === 'rejected')) {
        result.failed = true; report.failure = 'model-or-harness-error'; save(); throw Error('Comparison interrupted; partial report preserved');
      }
      save();
    }
    console.log(JSON.stringify({ completed: report.cases.length, id: scenario.id, modelCalls: report.modelCalls }));
  }
  report.complete = true; save();
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
