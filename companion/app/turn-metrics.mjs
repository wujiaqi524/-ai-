import { describeFailure } from './failure-diagnostics.mjs';
import { sanitizeReplyReview, summarizeReplyObservations } from './reply-observations.mjs';
export const TURN_METRICS_VERSION = 'turn-metrics-20261203a';
const stageNames = new Set(['intent', 'quote', 'vision', 'audio', 'reply', 'gallery', 'context', 'generation', 'review', 'repair', 'stickers', 'voice', 'delivery']);
const outcomes = new Set(['sent', 'failed', 'timeout', 'unconfirmed', 'superseded', 'queue-expired', 'not-sent']);
const modelOutcomes = new Set(['received', 'empty', 'failed', 'timeout', 'cancelled', 'unknown']);
const ms = value => Number.isFinite(value) && value >= 0 && value <= 86400000 ? Math.round(value) : null;
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const quantile = (values, fraction) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (fraction === .5 && sorted.length % 2 === 0) return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
};

// A bounded in-memory observation window. Only allowlisted timing/result fields
// enter it. Chat text, identities, raw errors and QQ receipt IDs are never stored.
export function createTurnMetrics({ capacity = 200, now = Date.now, reviewObserver = null } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10000) throw RangeError('Invalid metrics capacity');
  const rows = new Map(), startedAt = new Date(now()).toISOString();
  function record(input) {
    if (!input || !/^[a-f0-9-]{36}$/iu.test(input.turnId) || !['qq', 'fs', 'wx'].includes(input.platform)) return false;
    if (rows.has(input.turnId)) return false;
    const stages = (Array.isArray(input.stages) ? input.stages : []).concat(Array.isArray(input.observations) ? input.observations : [])
      .filter(row => stageNames.has(row?.stage) && ms(row.durationMs) != null)
      .slice(-88).map(row => ({ stage: row.stage, durationMs: ms(row.durationMs),
        outcome: ['ok', 'failed', 'timeout', 'cancelled', 'skipped', 'unconfirmed'].includes(row.outcome) ? row.outcome : 'failed' }));
    const outcome = outcomes.has(input.outcome) ? input.outcome : 'not-sent';
    const modelOutcome = modelOutcomes.has(input.modelOutcome) ? input.modelOutcome : 'unknown';
    const failures = (Array.isArray(input.failures) ? input.failures : []).slice(-8)
      .map(row => describeFailure(row?.code, row?.stage)).filter(Boolean).filter(row => row.code !== 'cancelled');
    const voice = stages.some(s => s.stage === 'voice');
    const failedStages = stages.filter(row => ['failed', 'timeout', 'unconfirmed'].includes(row.outcome));
    const failed = failedStages.findLast(row => row.stage !== 'reply') ?? failedStages.at(-1);
    const row = { turnId: input.turnId, platform: input.platform, outcome, modelOutcome,
      receivedAt: timestamp(input.receivedAt), completedAt: new Date(now()).toISOString(),
      elapsedMs: ms(input.elapsedMs), collectionMs: ms(input.collectionMs), queueMs: ms(input.queueMs), processingMs: ms(input.processingMs),
      lastReceivedAt: timestamp(input.lastReceivedAt), inputSpanMs: ms(input.inputSpanMs),
      responseAfterLastInputMs: ms(input.responseAfterLastInputMs), collectionAfterLastInputMs: ms(input.collectionAfterLastInputMs),
      mode: voice ? 'voice' : 'text', stageTimings: stages, failures, failureStage: failures.at(-1)?.stage ?? failed?.stage
        ?? (stageNames.has(input.failureStage) ? input.failureStage : ['empty', 'failed', 'timeout'].includes(modelOutcome) ? 'generation' : outcome === 'queue-expired' ? 'queue' : null) };
    const review = sanitizeReplyReview(input.replyReview);
    if (review) row.replyReview = review;
    rows.set(row.turnId, row);
    if (rows.size > capacity) rows.delete(rows.keys().next().value);
    if (row.platform === 'qq') try { reviewObserver?.record({ outcome: row.outcome, modelOutcome: row.modelOutcome, replyReview: review, repairAttempted: stages.some(stage => stage.stage === 'repair') }); } catch {}
    return true;
  }
  function status() {
    const all = [...rows.values()], qq = all.filter(row => row.platform === 'qq');
    const sample = mode => {
      const sent = qq.filter(row => row.mode === mode && row.outcome === 'sent' && row.modelOutcome === 'received'
        && !row.failures.some(failure => ['generation', 'repair'].includes(failure.stage))
        && (mode !== 'voice' || row.stageTimings.filter(stage => stage.stage === 'voice').every(stage => stage.outcome === 'ok')));
      const elapsed = sent.map(row => row.elapsedMs).filter(n => n != null);
      return { samples: elapsed.length, medianMs: quantile(elapsed, .5), p95Ms: quantile(elapsed, .95),
        sufficientSamples: elapsed.length >= (mode === 'text' ? 20 : 15), includesQqReceipt: true };
    };
    const last = qq.at(-1), lastFailure = qq.findLast(row => row.failures.length || row.failureStage || ['failed', 'timeout', 'unconfirmed', 'queue-expired'].includes(row.outcome));
    const lastModel = qq.findLast(row => row.modelOutcome === 'received');
    const lastSent = qq.findLast(row => row.outcome === 'sent');
    let persistedReview = null;
    try { persistedReview = reviewObserver?.status() ?? null; } catch { persistedReview = { ready: false, persistence: 'observer-unavailable' }; }
    return { version: TURN_METRICS_VERSION, scope: 'current-process-window', startedAt, capacity,
      samples: qq.length, text: sample('text'), voice: sample('voice'),
      results: Object.fromEntries([...outcomes].map(outcome => [outcome, qq.filter(row => row.outcome === outcome).length])),
      lastModelAt: lastModel?.completedAt ?? null, lastConfirmedSendAt: lastSent?.completedAt ?? null,
      modelResponseObserved: !!lastModel, qqDeliveryObserved: !!lastSent,
      realReplyObserved: qq.some(row => row.outcome === 'sent' && row.modelOutcome === 'received'),
      replyReview: summarizeReplyObservations(qq.map(row => ({ outcome: row.outcome, modelOutcome: row.modelOutcome, replyReview: row.replyReview,
        repairAttempted: row.stageTimings.some(stage => stage.stage === 'repair') }))), persistedReview,
      last: last ?? null, lastFailure: lastFailure ?? null };
  }
  return { record, status, setReviewObserver(observer) { reviewObserver = observer; } };
}
export const turnMetrics = createTurnMetrics();
