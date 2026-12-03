import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { naturalDialogueCases } from '../tests/fixtures/natural-dialogue.mjs';
import { conversationFlow, NATURAL_DIALOGUE_VERSION } from '../companion/app/conversation-flow.mjs';
import { reviewReply } from '../companion/app/reply-review.mjs';

export function checkNaturalDialogue() {
  const scenarios = naturalDialogueCases.map(item => {
    const context = { user: item.user, history: item.history ?? [] };
    const flow = conversationFlow(item.user, context.history), failures = [];
    if (item.kind && flow.kind !== item.kind) failures.push('flow-kind');
    if (item.forbiddenKinds?.includes(flow.kind)) failures.push('flow-false-positive');
    if (item.support && flow.support !== item.support) failures.push('support-boundary');
    if (item.stopQuestions !== undefined && flow.stopQuestions !== item.stopQuestions) failures.push('question-boundary');
    const accepted = item.accepted.map(text => ({ text, ...reviewReply(text, context) }));
    if (accepted.some(value => !value.ok)) failures.push('valid-reply-rejected');
    const rejected = (item.rejected ?? []).map(({ text, reason }) => ({ expected: reason, ...reviewReply(text, context) }));
    if (rejected.some(value => !value.reasons.includes(value.expected))) failures.push('explicit-failure-missed');
    return { id: item.id, title: item.title, passed: failures.length === 0, failures,
      flow: { kind: flow.kind, support: flow.support ?? null, stopQuestions: flow.stopQuestions === true }, accepted, rejected };
  });
  return { checkedAt: new Date().toISOString(), version: NATURAL_DIALOGUE_VERSION, syntheticOnly: true, modelCalls: 0, messagesSent: 0,
    naturalnessAccepted: false, note: 'Handwritten response variants test deterministic boundaries; live model behavior and subjective naturalness remain unverified.',
    total: scenarios.length, passed: scenarios.filter(item => item.passed).length, scenarios };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = checkNaturalDialogue();
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ total: report.total, passed: report.passed, failures: report.scenarios.filter(item => !item.passed).map(item => ({ id: item.id, failures: item.failures })) }));
  process.exitCode = report.total === report.passed ? 0 : 1;
}
