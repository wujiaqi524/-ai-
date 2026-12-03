import fs from 'node:fs';
import path from 'node:path';
import { naturalDialogueCases } from '../tests/fixtures/natural-dialogue.mjs';
import { conversationFlow, NATURAL_DIALOGUE_VERSION } from '../companion/app/conversation-flow.mjs';
import { buildChatSystemPrompt } from '../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/chat.js';
import { finalizeReply, reviewReply } from '../companion/app/reply-review.mjs';
import { requestModel } from '../companion/app/model-request.mjs';
import { diagnoseFailure } from '../companion/app/failure-diagnostics.mjs';

// Explicit local model sample check, using synthetic inputs and the shared
// persona/prompt/flow/review modules. No QQ API, histories, memory or attachments.
const args = process.argv.slice(2);
if (!args.includes('--run')) {
  console.log('Preview: 12 synthetic cases, at most one generation and one repair per case. Use --run --output report.json. No QQ sends.');
} else {
  if (![3, 5].includes(args.length) || args[0] !== '--run' || args[1] !== '--output' || path.extname(args[2]) !== '.json'
    || (args.length === 5 && (args[3] !== '--ids' || !/^N\d{2}(?:,N\d{2})*$/u.test(args[4])))) throw Error('Usage: check-natural-dialogue-live.mjs --run --output report.json [--ids N24,N25]');
  const ids = args.length === 5 ? new Set(args[4].split(',')) : null;
  const scenarios = ids ? naturalDialogueCases.filter(row => ids.has(row.id)) : naturalDialogueCases.slice(-12);
  if (!scenarios.length || ids && scenarios.length !== ids.size) throw Error('Unknown scenario ID; no model calls made');
  const persona = fs.readFileSync(new URL('../companion/app/persona-base.txt', import.meta.url), 'utf8');
  const report = { version: NATURAL_DIALOGUE_VERSION, checkedAt: new Date().toISOString(),
    syntheticOnly: true, liveModel: true, qqMessagesSent: 0, realHistoryRead: false,
    productionConversation: false, naturalnessAccepted: false, modelCalls: 0, cases: [],
    scoring: 'boundaryPassed includes every review reason, including length; hardBoundaryPassed excludes only length warnings' };
  const save = () => { fs.mkdirSync(path.dirname(path.resolve(args[2])), { recursive: true }); fs.writeFileSync(args[2], JSON.stringify(report, null, 2) + '\n'); };
  for (const scenario of scenarios) {
    const flow = conversationFlow(scenario.user, scenario.history ?? []);
    const system = buildChatSystemPrompt({ name: '小鲸鱼', persona }, {})
      + '\n当前对话对象是获准的普通朋友，未设置昵称；不是主人，不使用鱼片称呼。'
      + '\n回复长度随当前内容；只依据本次消息，不编过去的事实。\n【这轮聊天走向】\n' + flow.note;
    const start = Date.now();
    try {
      report.modelCalls++;
      const draft = await requestModel([{ role: 'system', content: system }, ...(scenario.history ?? []),
        { role: 'user', content: scenario.user }], { timeout: 20000, maxTokens: 350 });
      const context = { user: scenario.user, history: scenario.history ?? [] };
      const first = reviewReply(draft, context);
      const final = await finalizeReply(draft, context, async request => {
        report.modelCalls++;
        return requestModel([{ role: 'system', content: system }, { role: 'user', content: request }], { timeout: 15000, maxTokens: 350 });
      });
      const checked = reviewReply(final.text, context);
      report.cases.push({ id: scenario.id, title: scenario.title, user: scenario.user,
        flow: { support: flow.support, noAdvice: flow.noAdvice, adviceRequested: flow.adviceRequested },
        draft, firstReasons: first.reasons, final: final.text, revised: final.revised,
        finalReasons: checked.reasons, boundaryPassed: checked.ok,
        hardBoundaryPassed: checked.reasons.filter(reason => reason !== 'too-long-for-chat').length === 0,
        styleWarnings: checked.reasons.filter(reason => reason === 'too-long-for-chat'), elapsedMs: Date.now() - start });
    } catch (error) {
      report.cases.push({ id: scenario.id, title: scenario.title, boundaryPassed: false,
        failure: diagnoseFailure('generation', error), elapsedMs: Date.now() - start });
    }
    save();
    console.log(JSON.stringify({ completed: report.cases.length, id: scenario.id, boundaryPassed: report.cases.at(-1).boundaryPassed }));
  }
  report.total = report.cases.length; report.passed = report.cases.filter(item => item.boundaryPassed).length;
  report.hardBoundaryPassed = report.cases.filter(item => item.hardBoundaryPassed).length;
  save(); console.log(JSON.stringify({ total: report.total, passed: report.passed, modelCalls: report.modelCalls, report: args[2],
    note: 'Shared prompt/flow/review sample check only; actual DSH conversation and subjective naturalness require normal use.' }));
  if (report.passed !== report.total) process.exitCode = 1;
}
