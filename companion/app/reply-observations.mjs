import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';

export const REPLY_OBSERVATIONS_VERSION = 'reply-observations-20261203a';
const groups = {
  length: ['too-long-for-chat', 'ignored-brief-request', 'length-only-kept'],
  question: ['topic-should-stop', 'topic-switch-turned-into-question'],
  grounding: ['unverified-first-person-experience', 'unsupported-user-preference', 'unsupported-mind-reading', 'turning-joke-into-fact', 'invented-judgment', 'invented-continuity'],
  tone: ['unsolicited-care', 'unwanted-comfort', 'unsolicited-emotional-advice', 'blaming-user', 'demeaning-user', 'dismissive-affection', 'conditional-response', 'needling-neutral-question', 'repeated-reassurance', 'repeated-reply', 'repeated-role-topic', 'scolding-user-change', 'stale-comfort-refusal', 'stale-advice-refusal', 'explaining-style-handling', 'unrequested-style-advice'],
  image: ['explaining-reaction-image', 'current-visual-evidence-answer', 'image-capability-facts-answer', 'gallery-inventory-answer', 'gallery-facts-correction', 'ignoring-confirmed-image', 'image-task-not-running', 'ignoring-confirmed-publication', 'unsupported-delivery'],
  voice: ['invented-voice-call-requirement'],
  empty: ['empty', 'empty-reply-fallback'],
  repairFailure: ['repair-rejected', 'repair-unavailable'],
  other: [],
};
const reasonGroups = new Map(Object.entries(groups).flatMap(([group, reasons]) => reasons.map(reason => [reason, group])));
const directReasons = new Set(['current-visual-evidence-answer', 'image-capability-facts-answer', 'gallery-inventory-answer', 'gallery-facts-correction']);
const countKeys = ['turns', 'sent', 'modelReceived', 'reviewed', 'revised', 'repairAttempts', 'repairFailures', 'directAnswers', 'lengthSamples', 'initialChars', 'finalChars'];
const limit = 1_000_000_000;
const integer = value => Number.isSafeInteger(value) && value >= 0 && value <= limit;
const blank = () => ({ ...Object.fromEntries(countKeys.map(key => [key, 0])), categories: Object.fromEntries(Object.keys(groups).map(key => [key, 0])) });

export function sanitizeReplyReview(value) {
  if (!value || typeof value.revised !== 'boolean' || !Array.isArray(value.reasons)) return null;
  const supplied = value.reasons.slice(0, 64);
  const reasons = [...new Set(supplied.filter(reason => typeof reason === 'string' && reasonGroups.has(reason)))].slice(0, 16);
  const unclassifiedReasons = Math.max(supplied.filter(reason => typeof reason !== 'string' || !reasonGroups.has(reason)).length,
    Number.isSafeInteger(value.unclassifiedReasons) && value.unclassifiedReasons >= 0 ? value.unclassifiedReasons : 0);
  const chars = n => Number.isSafeInteger(n) && n >= 0 && n <= 64000 ? n : null;
  return { revised: value.revised, reasons, unclassifiedReasons: Math.min(64, unclassifiedReasons), initialChars: chars(value.initialChars), finalChars: chars(value.finalChars) };
}
function countsOf(input) {
  const counts = blank(), review = sanitizeReplyReview(input?.replyReview);
  counts.turns = 1; counts.sent = input?.outcome === 'sent' ? 1 : 0;
  counts.modelReceived = input?.modelOutcome === 'received' ? 1 : 0;
  counts.repairAttempts = input?.repairAttempted === true ? 1 : 0;
  if (!review) return counts;
  counts.reviewed = 1; counts.revised = review.revised ? 1 : 0;
  counts.repairFailures = review.reasons.some(reason => groups.repairFailure.includes(reason)) ? 1 : 0;
  counts.directAnswers = review.reasons.some(reason => directReasons.has(reason)) ? 1 : 0;
  for (const category of new Set(review.reasons.map(reason => reasonGroups.get(reason)))) counts.categories[category] = 1;
  if (review.unclassifiedReasons) counts.categories.other = 1;
  if (review.initialChars !== null && review.finalChars !== null) {
    counts.lengthSamples = 1; counts.initialChars = review.initialChars; counts.finalChars = review.finalChars;
  }
  return counts;
}
function add(target, source) {
  for (const key of countKeys) target[key] = Math.min(limit, target[key] + source[key]);
  for (const key of Object.keys(groups)) target.categories[key] = Math.min(limit, target.categories[key] + source.categories[key]);
  return target;
}
function summarized(counts) {
  return { ...counts, averageInitialChars: counts.lengthSamples ? Math.round(counts.initialChars / counts.lengthSamples) : null,
    averageFinalChars: counts.lengthSamples ? Math.round(counts.finalChars / counts.lengthSamples) : null,
    naturalnessVerified: false };
}
export function summarizeReplyObservations(rows) {
  return summarized(rows.reduce((sum, row) => add(sum, countsOf(row)), blank()));
}
export function replyObservationBuild() {
  const hash = createHash('sha256');
  for (const relative of ['./reply-review.mjs', './conversation-flow.mjs', './reply-observations.mjs', '../patches/dsh-self/lib/index.js']) hash.update(fs.readFileSync(new URL(relative, import.meta.url)));
  return hash.digest('hex').slice(0, 16);
}

// Persist only bounded per-build/day aggregates, never individual turns or text.
export function createReplyObservations({ file = new URL('./reply-observations.json', import.meta.url), build = replyObservationBuild(), io = fs, now = Date.now } = {}) {
  if (!/^[a-f0-9]{16}$/u.test(build)) throw Error('Invalid observation build');
  let buckets = [], readable = true, persistence = 'not-yet-written';
  const day = ts => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  const prune = () => { const before = buckets.length; buckets = buckets.filter(row => row.day >= day(now() - 13 * 86400000) && row.day <= day(now())).slice(-16); return before !== buckets.length; };
  try {
    if (io.statSync(file).size > 65536) throw Error('Observation file too large');
    const data = JSON.parse(io.readFileSync(file, 'utf8'));
    if (data?.schemaVersion !== 1 || Object.keys(data).some(key => !['schemaVersion', 'buckets'].includes(key)) || !Array.isArray(data.buckets) || data.buckets.length > 16) throw Error('Invalid observations');
    const seen = new Set();
    buckets = data.buckets.map(row => {
      if (!row || !/^[a-f0-9]{16}$/u.test(row.build) || !/^\d{4}-\d{2}-\d{2}$/u.test(row.day)
          || !Number.isFinite(Date.parse(row.day + 'T00:00:00Z')) || new Date(row.day + 'T00:00:00Z').toISOString().slice(0, 10) !== row.day
          || seen.has(row.build + row.day) || Object.keys(row).some(key => !['build', 'day', 'categories', ...countKeys].includes(key))) throw Error('Invalid observation bucket');
      seen.add(row.build + row.day);
      if (!row.categories || Object.keys(row.categories).length !== Object.keys(groups).length || Object.keys(row.categories).some(key => !Object.hasOwn(groups, key))
          || countKeys.some(key => !integer(row[key])) || Object.values(row.categories).some(value => !integer(value) || value > row.reviewed)
          || ['sent', 'modelReceived', 'reviewed', 'repairAttempts'].some(key => row[key] > row.turns)
          || ['revised', 'repairFailures', 'directAnswers', 'lengthSamples'].some(key => row[key] > row.reviewed)
          || row.initialChars > row.lengthSamples * 64000 || row.finalChars > row.lengthSamples * 64000) throw Error('Invalid observation counts');
      return { build: row.build, day: row.day, ...Object.fromEntries(countKeys.map(key => [key, row[key]])), categories: { ...row.categories } };
    });
    const trimmed = prune(); persistence = 'loaded'; if (trimmed) save();
  } catch (error) {
    buckets = [];
    if (error.code !== 'ENOENT') { readable = false; persistence = 'unreadable-original-preserved'; }
  }
  function save() {
    if (!readable) return;
    const temporary = file instanceof URL ? new URL(file.href + '.' + randomUUID() + '.tmp') : file + '.' + randomUUID() + '.tmp';
    try {
      io.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, buckets }, null, 2) + '\n', { flag: 'wx' });
      io.renameSync(temporary, file); persistence = 'saved';
    } catch { persistence = 'write-failed'; }
    finally { try { io.unlinkSync(temporary); } catch {} }
  }
  return {
    record(input) {
      prune(); const today = day(now());
      const index = buckets.findIndex(row => row.build === build && row.day === today);
      const row = index >= 0 ? buckets.splice(index, 1)[0] : { build, day: today, ...blank() };
      add(row, countsOf(input)); buckets.push(row); prune(); save();
    },
    status() {
      if (prune()) save();
      return { version: REPLY_OBSERVATIONS_VERSION, build, retentionDays: 14, capacity: 16, ready: readable, persistence,
        currentBuild: summarized(buckets.filter(row => row.build === build).reduce((sum, row) => add(sum, row), blank())),
        builds: [...new Set(buckets.map(row => row.build))].map(id => ({ build: id,
          ...summarized(buckets.filter(row => row.build === id).reduce((sum, row) => add(sum, row), blank())) })),
        storesChatText: false, storesIdentities: false, naturalnessVerified: false };
    },
  };
}

export function attachReplyObservations(metrics, create = createReplyObservations) {
  if (typeof metrics?.setReviewObserver !== 'function') return;
  try { metrics.setReviewObserver(create()); }
  catch { metrics.setReviewObserver({ record() {}, status: () => ({ ready: false, persistence: 'observer-unavailable' }) }); }
}
