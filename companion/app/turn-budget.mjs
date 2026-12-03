import { randomUUID } from 'node:crypto';
import { withDeadline } from './deadline.mjs';
import { turnMetrics } from './turn-metrics.mjs';
import { diagnoseFailure } from './failure-diagnostics.mjs';
import { sanitizeReplyReview } from './reply-observations.mjs';

export const TURN_BUDGET_VERSION = 'turn-budget-20261130a';
const STAGES = new Set(['intent', 'quote', 'vision', 'audio', 'reply', 'gallery', 'context', 'generation', 'review', 'repair', 'stickers']);
const timeout = () => Object.assign(new DOMException('Reply processing budget exhausted', 'TimeoutError'), { codeName: 'turn-budget-exhausted' });
// Count the union of active processing intervals. Collection, queueing and an independent
// image task consume their own wall time, not the text model's 45-second allowance.
export function createTurnBudget({ limitMs = 45000, now = () => performance.now() } = {}) {
  if (!Number.isFinite(limitMs) || limitMs <= 0) throw RangeError('Invalid turn budget');
  let spent = 0, active = 0, started = 0;
  const stages = [];
  const usedMs = () => spent + (active ? Math.max(0, now() - started) : 0);
  const remainingMs = () => Math.max(0, limitMs - usedMs());
  function enter(stage) {
    if (!STAGES.has(stage)) throw Error('Unknown timing stage');
    if (!active++) started = now();
    const began = now(); let ended = false;
    return (outcome = 'ok') => {
      if (ended) return; ended = true;
      stages.push({ stage, durationMs: Math.round(Math.max(0, now() - began)), outcome: ['ok', 'failed', 'timeout', 'cancelled', 'skipped'].includes(outcome) ? outcome : 'failed' });
      if (!--active) spent += Math.max(0, now() - started);
    };
  }
  async function run(stage, fn, { capMs = Infinity, signal } = {}) {
    signal?.throwIfAborted();
    const available = Math.min(remainingMs(), capMs);
    if (available <= 0) throw timeout();
    const end = enter(stage);
    try {
      const result = await withDeadline(fn, { timeout: available, signal, message: 'Reply processing budget exhausted' });
      // Providers may ignore abort, but an expired result must not be used by later stages.
      if (remainingMs() <= 0) throw timeout();
      signal?.throwIfAborted(); end(); return result;
    } catch (error) { end(signal?.aborted ? 'cancelled' : error?.name === 'TimeoutError' ? 'timeout' : 'failed'); throw error; }
  }
  function charge(other) {
    if (active) throw Error('Cannot merge a running budget');
    const snapshot = other.snapshot();
    spent += snapshot.processingMs;
    for (const row of snapshot.stages) if (stages.length < 80) stages.push({ ...row });
  }
  return { run, enter, charge, remainingMs, snapshot: () => ({ limitMs, processingMs: Math.round(usedMs()), remainingMs: Math.round(remainingMs()), stages: stages.slice(-80) }) };
}

export function createTurnTiming({ now = Date.now, budget = createTurnBudget(), record = row => turnMetrics.record(row) } = {}) {
  const receivedAt = now(), turnId = randomUUID();
  let firstReceivedAt = receivedAt, lastReceivedAt = receivedAt, collectedAt = null, queueEnteredAt = null, startedAt = null;
  const observations = [], failures = [];
  let modelOutcome = 'unknown', finished = false, replyReview = null;
  return {
    budget,
    failure(stage, error) {
      const failure = diagnoseFailure(stage, error);
      failures.push({ code: failure.code, stage: failure.stage });
      if (failures.length > 8) failures.shift();
      return failure;
    },
    modelResult(outcome) { modelOutcome = ['received', 'empty', 'failed', 'timeout', 'cancelled'].includes(outcome) ? outcome : 'unknown'; },
    reviewResult(result) { replyReview = sanitizeReplyReview(result); },
    finish({ platform, outcome, failureStage } = {}) {
      if (finished) return;
      finished = true;
      // Metrics must never break delivery, queue release or history persistence.
      try { record({ ...this.snapshot(), platform, outcome, failureStage }); } catch { }
    },
    collected() { collectedAt = now(); },
    queued() { queueEnteredAt ??= now(); },
    started() { startedAt = now(); },
    isQueueExpired(maxMs = 60000) { return queueEnteredAt != null && now() - queueEnteredAt > maxMs; },
    observe(stage) {
      if (!['voice', 'delivery'].includes(stage)) throw Error('Unknown observation');
      const start = now(); let ended = false;
      return (outcome = 'ok') => { if (ended) return; ended = true; observations.push({ stage, durationMs: Math.max(0, now() - start), outcome: ['ok', 'failed', 'cancelled', 'unconfirmed'].includes(outcome) ? outcome : 'failed' }); };
    },
    absorb(other) {
      if (!other || other === this) return;
      const previous = other.snapshot(); firstReceivedAt = Math.min(firstReceivedAt, Date.parse(previous.receivedAt));
      lastReceivedAt = Math.max(lastReceivedAt, Date.parse(previous.lastReceivedAt ?? previous.receivedAt));
      for (const failure of previous.failures ?? []) if (!failures.some(row => row.code === failure.code && row.stage === failure.stage)) {
        failures.push({ code: failure.code, stage: failure.stage });
      }
      if (failures.length > 8) failures.splice(0, failures.length - 8);
      // Completed preparations from all merged inputs consume the shared processing allowance.
      if (other.budget !== budget) budget.charge(other.budget);
    },
    snapshot() {
      return { version: TURN_BUDGET_VERSION, turnId, receivedAt: new Date(firstReceivedAt).toISOString(),
        lastReceivedAt: new Date(lastReceivedAt).toISOString(),
        inputSpanMs: Math.max(0, lastReceivedAt - firstReceivedAt),
        responseAfterLastInputMs: Math.max(0, now() - lastReceivedAt),
        collectionAfterLastInputMs: collectedAt == null ? null : Math.max(0, collectedAt - lastReceivedAt),
        collectedAt: collectedAt == null ? null : new Date(collectedAt).toISOString(),
        queueEnteredAt: queueEnteredAt == null ? null : new Date(queueEnteredAt).toISOString(),
        startedAt: startedAt == null ? null : new Date(startedAt).toISOString(),
        collectionMs: collectedAt == null ? null : Math.max(0, collectedAt - firstReceivedAt),
        queueMs: startedAt == null || queueEnteredAt == null ? null : Math.max(0, startedAt - queueEnteredAt),
        elapsedMs: Math.max(0, now() - firstReceivedAt), modelOutcome, ...budget.snapshot(),
        observations: observations.slice(-8), failures: failures.map(row => ({ ...row })),
        ...(replyReview ? { replyReview: { ...replyReview, reasons: [...replyReview.reasons] } } : {}) };
    },
  };
}
