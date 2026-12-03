// Synthetic execution of the actual reply function; no QQ, private memory or writes.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createTurnTiming, createTurnBudget } from '../turn-budget.mjs';
import { boundedStream } from '../reply-lifecycle.mjs';
import { replyInputText } from '../conversation-input.mjs';
import { isolatedQqPromptAgent } from '../peer-isolation.mjs';
import { buildDialogueContext } from '../dialogue-context.mjs';
import { conversationFlow } from '../conversation-flow.mjs';
import { finalizeReply } from '../reply-review.mjs';
import { requestModel } from '../model-request.mjs';
import { buildChatSystemPrompt as baseline } from '../../dsh-home/profiles/web/node_modules/dsh-self/lib/chat.js';

const compareModels = process.argv[2] === '--compare-models';
const compareReasoning = process.argv[2] === '--compare-reasoning';
const matchedComparison = compareModels || compareReasoning;
if (!['--run', '--compare-models', '--compare-reasoning'].includes(process.argv[2]) || process.argv.length > 4 || (process.argv[3] && !/^[a-z0-9-]+\.json$/u.test(process.argv[3]))) throw Error('Usage: check-grounded-chat.mjs --run|--compare-models|--compare-reasoning [report-name.json]');
const root = new URL('../../../', import.meta.url);
const read = name => fs.readFileSync(new URL(name, root), 'utf8');
const source = read('companion/patches/dsh-self/lib/index.js');
const tests = read('tests/companion/turn-budget.test.mjs');
let harness = tests.slice(tests.indexOf('function replyHarness('), tests.indexOf("test('actual main reply shares"));
if (!harness.includes("buildDialogueContext: () => ({ messages: [], note: '' })")) throw Error('Harness contract changed');
harness = harness.replace("buildDialogueContext: () => ({ messages: [], note: '' })", 'buildDialogueContext');
let syntheticNow = Date.now();
class SyntheticDate extends Date { constructor(...args) { super(...(args.length ? args : [syntheticNow])); } static now() { return syntheticNow; } }
const factory = new Function('fs', 'vm', 'source', 'createTurnTiming', 'createTurnBudget', 'boundedStream', 'replyInputText', 'isolatedQqPromptAgent', 'buildDialogueContext', 'assert', 'Date',
  harness + '\nreturn replyHarness;');
const create = factory(fs, vm, source, createTurnTiming, createTurnBudget, boundedStream, replyInputText, isolatedQqPromptAgent, buildDialogueContext, assert, SyntheticDate);
const sticker = new URL('companion/dsh-home/profiles/web/node_modules/dsh-self/lib/sticker.js', root).href;
const candidateSource = read('companion/patches/dsh-self/lib/chat.js').replace("'./sticker.js'", JSON.stringify(sticker));
const { buildChatSystemPrompt: candidate } = await import('data:text/javascript;base64,' + Buffer.from(candidateSource).toString('base64'));
const persona = read('companion/app/persona-base.txt');
const scenarios = [
  { id: 'single-event', user: '刚下班，今天没加班' },
  { id: 'unknown-purpose', user: '刚把那个小模型修好了', history: [{ role: 'assistant', content: '今天忙什么呢？' }, { role: 'user', content: '改方案' }, { role: 'assistant', content: '哪一块，接下来打算做什么？' }] },
  { id: 'explicit-habit', user: '我平时经常加班，今天难得准点下班' },
  { id: 'explicit-purpose', user: '刚把那个小模型修好了，它是用来批量整理文件的，以后能省掉手动分类的步骤' },
];
if (compareModels) scenarios.push(
  { id: 'style-feedback', user: '正常聊就行，不用每句都逗我', history: [{ role: 'user', content: '想给读书群起名字' }, { role: 'assistant', content: '晚点翻书、书页角落、读到哪算哪，这三个都可以。' }] },
  { id: 'reaction-image', user: '[图片]\n【本条图片理解辅助】猫的表情呆滞，配文“我已失去灵魂”。', history: [{ role: 'user', content: '今天方案改了五遍' }, { role: 'assistant', content: '改到第五遍，确实折腾。' }] },
);
const report = { syntheticOnly: true, privateHistoryRead: false, qqMessagesSent: 0, subjectiveAccepted: false, complete: false,
  method: 'Actual runChatTurn and dialogue/flow/review; synthetic persona, affect and capability state; requestModel transport rather than host LLM adapter.', modelCalls: 0, cases: [] };
report.modelComparison = compareModels;
report.reasoningComparison = compareReasoning;
const directory = compareReasoning ? 'docs/review-20261203/model-parity/' : 'docs/review-20261203/background-grounding/';
fs.mkdirSync(new URL(directory, root), { recursive: true });
const output = new URL(directory + (process.argv[3] ?? (compareReasoning ? 'reasoning-comparison.json' : compareModels ? 'model-comparison.json' : 'actual-reply.json')), root);
if (fs.existsSync(output)) throw Error('Preserve previous report');
for (const [index, scenario] of scenarios.entries()) {
  const result = { ...scenario, variants: {} }; report.cases.push(result);
  const variants = compareReasoning ? ['off', 'high'] : compareModels ? ['flash', 'pro'] : ['baseline', 'candidate'];
  syntheticNow = Date.now(); let cachedPrompt;
  for (const name of index % 2 ? variants.toReversed() : variants) {
    const now = syntheticNow;
    const rows = [...(scenario.history ?? []), { role: 'user', content: scenario.user }].map((row, i, all) => ({ ...row, ts: now - (all.length - i) * 1000, replyPolicy: 'fixture' }));
    const records = []; let draft, reviewed; const started = Date.now();
    const h = create({ budgetMs: 60000, userText: scenario.user, rows, flowFn: conversationFlow, persona,
      soulResult: { uid: '111111', persona }, buildPrompt: matchedComparison ? (...args) => cachedPrompt ??= baseline(...args) : name === 'candidate' ? candidate : baseline,
      review: async (value, context, repair) => { draft = value; reviewed = await finalizeReply(value, context, repair); return reviewed; },
      generate: options => (async function* () {
        let usage; report.modelCalls++;
        const model = name === 'pro' ? 'deepseek-v4-pro' : 'deepseek-flash';
        const reasoningEffort = name === 'high' ? 'high' : 'off';
        const messages = [{ role: 'system', content: options.system }, ...options.messages.map(row => ({ role: row.role, content: row.content }))];
        const callStarted = Date.now();
        const text = await requestModel(messages,
          { model, reasoningEffort, maxTokens: options.maxTokens, timeout: 25000, signal: options.signal, onUsage: value => { usage = value; } });
        records.push({ requestedModel: model, reasoningEffort, ...usage, elapsedMs: Date.now() - callStarted, promptChars: options.system.length,
          requestSha256: createHash('sha256').update(JSON.stringify(messages)).digest('hex') });
        yield { type: 'text-delta', text };
        yield { type: 'finish', reason: { kind: usage.finishReason === 'stop' ? 'stop' : 'max-tokens' } };
      })(),
    });
    const answer = await h.run();
    result.variants[name] = { draft, final: answer.reply, revised: reviewed?.revised, reasons: reviewed?.reasons, elapsedMs: Date.now() - started, records };
    fs.writeFileSync(output, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ id: scenario.id, variant: name, ...result.variants[name] }));
  }
  if (matchedComparison && result.variants[variants[0]].records[0]?.requestSha256 !== result.variants[variants[1]].records[0]?.requestSha256) throw Error('Comparison inputs differ; do not score this pair');
}
report.complete = true;
fs.writeFileSync(output, JSON.stringify(report, null, 2));
