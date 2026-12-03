import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createReplyObservations, sanitizeReplyReview, attachReplyObservations } from '../../companion/app/reply-observations.mjs';
import { createTurnMetrics } from '../../companion/app/turn-metrics.mjs';
import { createTurnTiming } from '../../companion/app/turn-budget.mjs';
const a = 'a'.repeat(16), b = 'b'.repeat(16);
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reply-observations-'));
  const resolved = fs.realpathSync(root), parent = fs.realpathSync(os.tmpdir());
  t.after(() => {
    const relative = path.relative(parent, fs.realpathSync(root));
    assert.equal(fs.realpathSync(root), resolved); assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.ok(path.basename(root).startsWith('reply-observations-')); fs.rmSync(root, { recursive: true, force: true });
  });
  let clock = Date.parse('2026-12-02T16:30:00Z');
  const file = path.join(root, 'observations.json');
  return { root, file, setTime: value => { clock = value; }, create: options => createReplyObservations({ file, build: a, now: () => clock, ...options }) };
}
const review = overrides => ({ revised: true, reasons: ['unverified-first-person-experience', 'unsupported-mind-reading'], initialChars: 80, finalChars: 20, ...overrides });

test('bounded daily/build aggregates survive reopening without storing individual turns, text, IDs or unknown reasons', t => {
  const f = fixture(t), observer = f.create();
  assert.equal(fs.existsSync(f.file), false); assert.equal(observer.status().currentBuild.turns, 0);
  observer.record({ outcome: 'sent', repairAttempted: true, replyReview: review({ reasons: ['unverified-first-person-experience', 'unsupported-mind-reading', 'PRIVATE_REASON'] }),
    turnId: 'PRIVATE_TURN', userId: 'PRIVATE_USER', content: 'PRIVATE_CONTENT', apiKey: 'PRIVATE_SECRET' });
  const first = observer.status().currentBuild, reopened = f.create().status();
  assert.deepEqual(reopened.currentBuild, first);
  assert.equal(first.reviewed, 1); assert.equal(first.repairAttempts, 1); assert.equal(first.categories.grounding, 1);
  assert.equal(first.categories.other, 1);
  assert.equal(first.averageInitialChars, 80); assert.equal(first.averageFinalChars, 20);
  const raw = fs.readFileSync(f.file, 'utf8'); assert.doesNotMatch(raw, /PRIVATE_|turnId|userId|apiKey|content/);
  assert.equal(JSON.parse(raw).buckets[0].day, '2026-12-03');
  assert.equal(first.naturalnessVerified, false);
});
test('different builds retain distinct counts instead of merging quality or latency claims', t => {
  const f = fixture(t); f.create().record({ replyReview: review() });
  f.create({ build: b }).record({ replyReview: review({ reasons: ['topic-should-stop'] }) });
  const status = f.create({ build: b }).status();
  assert.equal(status.currentBuild.turns, 1); assert.equal(status.currentBuild.categories.question, 1);
  assert.equal(status.currentBuild.categories.grounding, 0); assert.equal(status.builds.length, 2);
});
test('expired counts are pruned from memory and disk, and storage keeps at most sixteen buckets', t => {
  const f = fixture(t);
  for (let i = 0; i < 18; i++) f.create({ build: i.toString(16).padStart(16, '0') }).record({ replyReview: review() });
  assert.equal(JSON.parse(fs.readFileSync(f.file)).buckets.length, 16);
  const current = f.create({ build: '0000000000000011' });
  f.setTime(Date.parse('2026-12-17T00:00:00Z'));
  assert.equal(current.status().builds.length, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file)).buckets, []);
});
test('corrupt or foreign records remain untouched and cannot leak into status', t => {
  const f = fixture(t);
  for (const raw of ['{', '{"schemaVersion":2,"buckets":[]}', '{"schemaVersion":1,"buckets":[],"private":"PRIVATE_DATA"}']) {
    fs.writeFileSync(f.file, raw); const observer = f.create();
    observer.record({ replyReview: review() });
    assert.equal(observer.status().ready, false); assert.equal(observer.status().persistence, 'unreadable-original-preserved');
    assert.equal(fs.readFileSync(f.file, 'utf8'), raw); assert.doesNotMatch(JSON.stringify(observer.status()), /PRIVATE_DATA/);
  }
});
test('write failure cleans only its temporary file and never breaks observation or delivery', t => {
  const f = fixture(t), observer = f.create({ io: { ...fs, renameSync() { throw Error('PRIVATE_ERROR'); } } });
  assert.doesNotThrow(() => observer.record({ replyReview: review() }));
  assert.equal(observer.status().persistence, 'write-failed'); assert.deepEqual(fs.readdirSync(f.root), []);
  assert.doesNotMatch(JSON.stringify(observer.status()), /PRIVATE_ERROR/);
});
test('current process and persisted observations are separate; duplicate finalization cannot increment storage twice', t => {
  const f = fixture(t), observer = f.create(); const metrics = createTurnMetrics({ reviewObserver: observer });
  const timing = createTurnTiming({ record: metrics.record }); timing.reviewResult(review());
  timing.modelResult('received'); timing.finish({ platform: 'qq', outcome: 'sent' }); timing.finish({ platform: 'qq', outcome: 'sent' });
  assert.equal(metrics.status().replyReview.reviewed, 1); assert.equal(observer.status().currentBuild.turns, 1);
  assert.equal(observer.status().currentBuild.modelReceived, 1); assert.equal(observer.status().currentBuild.sent, 1);
  const fresh = createTurnMetrics({ reviewObserver: f.create() }).status();
  assert.equal(fresh.samples, 0); assert.equal(fresh.replyReview.reviewed, 0); assert.equal(fresh.persistedReview.currentBuild.reviewed, 1);
  metrics.record({ turnId: randomUUID(), platform: 'fs', outcome: 'sent', replyReview: review() });
  assert.equal(observer.status().currentBuild.turns, 1);
});
test('direct evidence answers are not counted as model repair attempts; failures and unknown lengths stay explicit', t => {
  const f = fixture(t), metrics = createTurnMetrics({ reviewObserver: f.create() });
  metrics.record({ turnId: randomUUID(), platform: 'qq', outcome: 'sent', modelOutcome: 'received', replyReview: review({ reasons: ['current-visual-evidence-answer'], initialChars: 'PRIVATE_LENGTH' }) });
  const result = metrics.status();
  assert.equal(result.replyReview.directAnswers, 1); assert.equal(result.replyReview.repairAttempts, 0);
  assert.equal(result.replyReview.lengthSamples, 0); assert.equal(result.replyReview.averageFinalChars, null);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_LENGTH/);
  assert.doesNotThrow(() => metrics.setReviewObserver({ record() { throw Error(); }, status() { throw Error(); } }));
  assert.equal(metrics.record({ turnId: randomUUID(), platform: 'qq', outcome: 'failed' }), true);
  assert.equal(metrics.status().persistedReview.persistence, 'observer-unavailable');
});
test('review sanitizer never promotes arbitrary properties or unknown code strings into observations', () => {
  assert.equal(sanitizeReplyReview({ content: 'PRIVATE' }), null);
  assert.deepEqual(sanitizeReplyReview(review({ reasons: ['topic-should-stop', 'topic-should-stop', 'PRIVATE_CODE'], initialChars: Infinity })),
    { revised: true, reasons: ['topic-should-stop'], unclassifiedReasons: 1, initialChars: null, finalChars: 20 });
  const once = sanitizeReplyReview(review({ reasons: ['PRIVATE_CODE'] }));
  assert.equal(sanitizeReplyReview(once).unclassifiedReasons, 1);
});
test('observer initialization failure leaves chat metrics and completion usable', () => {
  const metrics = createTurnMetrics();
  assert.doesNotThrow(() => attachReplyObservations(metrics, () => { throw Error('PRIVATE_INIT_ERROR'); }));
  assert.equal(metrics.record({ turnId: randomUUID(), platform: 'qq', outcome: 'sent' }), true);
  assert.equal(metrics.status().persistedReview.persistence, 'observer-unavailable');
  assert.doesNotMatch(JSON.stringify(metrics.status()), /PRIVATE_INIT_ERROR/);
});
