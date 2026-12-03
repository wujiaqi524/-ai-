// Small synthetic comparison of the actual reply function. No private history or QQ.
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
import { buildChatSystemPrompt } from '../../dsh-home/profiles/web/node_modules/dsh-self/lib/chat.js';

if (process.argv.length !== 3 || process.argv[2] !== '--run') throw Error('Usage: check-style-intent.mjs --run');
const root = new URL('../../../', import.meta.url), app = new URL('../', import.meta.url);
const read = name => fs.readFileSync(new URL(name, root), 'utf8');
const source = read('companion/patches/dsh-self/lib/index.js');
const dataUrl = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const baselineFlowSource = read('output/style-intent-baseline-flow.mjs');
const baselineFlowUrl = dataUrl(baselineFlowSource.replace(/from '(\.\/[^']+)'/gu, (_, name) => 'from ' + JSON.stringify(new URL(name, app).href)));
const baselineFlow = (await import(baselineFlowUrl)).conversationFlow;
const baselineReview = (await import(dataUrl(read('companion/app/reply-review.mjs').replace(/from '(\.\/[^']+)'/gu,
  (_, name) => 'from ' + JSON.stringify(name === './conversation-flow.mjs' ? baselineFlowUrl : new URL(name, app).href))))).finalizeReply;
const tests = read('tests/companion/turn-budget.test.mjs');
let harness = tests.slice(tests.indexOf('function replyHarness('), tests.indexOf("test('actual main reply shares"));
if (!harness.includes("buildDialogueContext: () => ({ messages: [], note: '' })")) throw Error('Harness contract changed');
harness = harness.replace("buildDialogueContext: () => ({ messages: [], note: '' })", 'buildDialogueContext');
let now = Date.now();
class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
const create = new Function('fs', 'vm', 'source', 'createTurnTiming', 'createTurnBudget', 'boundedStream', 'replyInputText',
  'isolatedQqPromptAgent', 'buildDialogueContext', 'assert', 'Date', harness + '\nreturn replyHarness;')(
  fs, vm, source, createTurnTiming, createTurnBudget, boundedStream, replyInputText, isolatedQqPromptAgent, buildDialogueContext, assert, FixedDate);
const persona = read('companion/app/persona-base.txt');
const cases = [
  { id: 'declined-analysis', user: '不用分析，正常聊就行', history: [{ role: 'user', content: '刚把那个小模型修好了' }, { role: 'assistant', content: '它是做什么的，接下来打算用在哪儿？' }] },
  { id: 'casual-sharing', user: '别解释那么多，我只是随口说说', history: [{ role: 'user', content: '刚下班，今天没加班' }, { role: 'assistant', content: '这说明你今天的工作节奏比较合理，可以留出更多时间调整状态。' }] },
  { id: 'declined-image-analysis', user: '[图片]不用分析这张图，懂我意思就行', history: [{ role: 'user', content: '这个方案又改了一遍' }, { role: 'assistant', content: '改到想翻白眼了。' }] },
  { id: 'actual-task-control', user: '不用分析我的心情，告诉我Python里NameError: name is not defined怎么修', history: [] },
];
const dir = new URL('docs/review-20261203/style-intent/', root); fs.mkdirSync(dir, { recursive: true });
const output = new URL('comparison.json', dir); if (fs.existsSync(output)) throw Error('Preserve previous report');
const report = { syntheticOnly: true, privateHistoryRead: false, qqMessagesSent: 0, settingsChanged: false,
  subjectiveAccepted: false, complete: false, modelCalls: 0, model: 'deepseek-flash', reasoningEffort: 'high', maxTokens: 2048,
  limitations: ['Actual reply function with synthetic role, affect, memory and capability state',
    'requestModel HTTP transport rather than host adapter', 'Image case contains no actual image evidence', 'One sample per variant, no blind listening or quality score'],
  sourceHashes: { baselineFlow: createHash('sha256').update(baselineFlowSource).digest('hex'),
    candidateFlow: createHash('sha256').update(read('companion/app/conversation-flow.mjs')).digest('hex') }, cases: [] };
for (const [index, scenario] of cases.entries()) {
  now = Date.now(); const row = { ...scenario, variants: {} }; report.cases.push(row);
  for (const variant of index % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
    const flow = variant === 'baseline' ? baselineFlow : conversationFlow, review = variant === 'baseline' ? baselineReview : finalizeReply;
    const rows = [...scenario.history, { role: 'user', content: scenario.user }].map((item, i, all) => ({ ...item, replyPolicy: 'fixture', ts: now - (all.length - i) * 1000 }));
    const before = JSON.stringify(rows), calls = []; let draft, reviewed; const started = Date.now();
    const h = create({ budgetMs: 60000, userText: scenario.user, rows, flowFn: flow, persona, soulResult: { uid: '111111', persona }, buildPrompt: buildChatSystemPrompt,
      review: async (value, context, repair) => { draft = value; reviewed = await review(value, context, repair); return reviewed; },
      generate: options => (async function* () {
        assert.ok(report.modelCalls < 16, 'Bounded comparison call allowance'); report.modelCalls++;
        const messages = [{ role: 'system', content: options.system }, ...options.messages.map(item => ({ role: item.role, content: item.content }))];
        let usage; const t = Date.now();
        const text = await requestModel(messages, { model: 'deepseek-flash', reasoningEffort: 'high', maxTokens: options.maxTokens,
          timeout: 25000, signal: options.signal, onUsage: value => { usage = value; } });
        calls.push({ ...usage, elapsedMs: Date.now() - t, requestSha256: createHash('sha256').update(JSON.stringify(messages)).digest('hex') });
        yield { type: 'text-delta', text };
        yield { type: 'finish', reason: { kind: usage?.finishReason === 'stop' ? 'stop' : 'max-tokens' } };
      })() });
    const answer = await h.run(); assert.equal(JSON.stringify(rows), before, 'No history mutations');
    const cue = flow(scenario.user, rows);
    row.variants[variant] = { detailRequested: cue.detailRequested, styleFeedback: cue.styleFeedback, stopQuestions: cue.stopQuestions,
      draft, final: answer.reply, revised: reviewed?.revised, reasons: reviewed?.reasons, elapsedMs: Date.now() - started, calls };
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ id: row.id, variant, ...row.variants[variant] }));
  }
}
report.complete = true; fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
