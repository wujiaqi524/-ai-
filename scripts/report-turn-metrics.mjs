import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TURN_METRICS_VERSION } from '../companion/app/turn-metrics.mjs';
import { withDeadline } from '../companion/app/deadline.mjs';

// Reads the allowlisted telemetry endpoint only, never private histories or raw
// logs. This report neither invokes a model nor submits a QQ message.
export async function readTurnMetrics({ fetchFn = globalThis.fetch, timeoutMs = 6000 } = {}) {
  return withDeadline(async signal => {
    const response = await fetchFn('http://127.0.0.1:3081/self/api/turn-metrics-status', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', redirect: 'error', signal });
    if (!response.ok) throw Error('Turn metrics unavailable; reload the chat service if needed');
    const data = await response.json();
    if (data.ok !== true || data.value?.version !== TURN_METRICS_VERSION) throw Error('Current turn metrics not loaded');
    return data.value;
  }, { timeout: timeoutMs });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--output' || path.extname(args[1]) !== '.json')) throw Error('Usage: report-turn-metrics.mjs [--output report.json]');
    const report = await readTurnMetrics();
    if (args.length) { fs.mkdirSync(path.dirname(path.resolve(args[1])), { recursive: true }); fs.writeFileSync(args[1], JSON.stringify(report, null, 2) + '\n'); }
    console.log(JSON.stringify({ version: report.version, scope: report.scope, samples: report.samples,
      text: report.text, voice: report.voice, modelResponseObserved: report.modelResponseObserved,
      qqDeliveryObserved: report.qqDeliveryObserved, lastFailureStage: report.lastFailure?.failureStage ?? null,
      lastFailure: report.lastFailure?.failures?.at(-1) ?? null,
      ...(args.length ? { report: args[1] } : {}) }, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
