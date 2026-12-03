// Read-only service checks and sanitized completion evidence. Never submit a media job.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { IMAGE_CAPABILITIES_VERSION, imageCapabilityReply } from '../image-capabilities.mjs';
const dir = 'docs/review-20261129/i-03';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function api(url, post = false) {
  const response = await fetch(url, { ...(post ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
    redirect: 'error', signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok); const data = await response.json(); assert.equal(data.ok, true); return data;
}
const [application, worker, health] = await Promise.all([
  api('http://127.0.0.1:3081/self/api/image-capabilities', true), api('http://127.0.0.1:9528/capabilities'), api('http://127.0.0.1:9528/health')]);
for (const facts of [application.value, worker.capabilities]) {
  assert.equal(facts.version, IMAGE_CAPABILITIES_VERSION);
  assert.equal(facts.state, 'available'); assert.equal(facts.inventory.length, 80); assert.equal(facts.cases.length, 8);
  assert.equal(facts.cases.filter(item => item.canAttempt).length, 5);
  const reading = facts.cases.find(item => item.id === 'reading-gaze');
  assert.equal(reading.dimensions.gaze.state, 'rejected'); assert.equal(reading.canAttempt, false);
  assert.match(imageCapabilityReply(facts, '你会画看书吗'), /缺合格的视线参考/);
  assert.equal(facts.cases.find(item => item.id === 'wave').canAttempt, true);
  assert.equal(facts.cases.find(item => item.id === 'chibi-smile').canAttempt, true);
}
assert.equal(health.imageCapabilities.version, IMAGE_CAPABILITIES_VERSION);
assert.equal(health.taskRecovery.activeJobs, 0);
const runtime = read(`${dir}/runtime-after.json`), guard = read(`${dir}/reload-guard.json`), reload = read(`${dir}/reload-process.json`);
assert.equal(runtime.exitCode, 0); assert.equal(runtime.components.transport.state, 'ready');
assert.ok(guard.storageSafe && guard.schedulerIdle && guard.voiceQueueIdle && guard.recognitionIdle);
assert.ok(reload.StoppedOnlyDshAndImage && reload.ImageJobsIdle && !reload.QqRestarted && !reload.NewBackgroundServices);
const baseline = 'companion/app/backup/i03-review-20261130/companion/app/voice-profile.json';
assert.equal(hashFile('companion/app/voice-profile.json'), hashFile(baseline));
const verification = { checkedAt: new Date().toISOString(), appVersion: application.value.version, imageWorkerVersion: worker.capabilities.version,
  healthVersion: health.imageCapabilities.version, candidates: 5, readingGazeRejected: true, ordinarySmileAndWaveStillCandidates: true,
  runtimeExitCode: 0, qqOnline: true, activeImageJobs: 0, defaultAndFiveVoicesByteIdentical: true, qqSends: 0 };
fs.writeFileSync(`${dir}/runtime-verification.json`, JSON.stringify(verification, null, 2) + '\n');
function checkLog(file) {
  const bytes = fs.readFileSync(`${dir}/${file}`);
  const text = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
  assert.doesNotMatch(text, /ℹ fail [1-9]|✖/u);
  const totals = [...text.matchAll(/ℹ tests (\d+)/gu)].map(match => Number(match[1]));
  assert.ok(totals.length > 0 && totals.every(value => value > 0));
  return { text, totals };
}
const full = checkLog('full-checks.log'), specialty = checkLog('reference-checks.log');
assert.match(full.text, /all offline tests and 5 regression scripts/u);
assert.match(full.text, /Offline image check passed: 9 checks/u);
const ledger = read('companion/app/image-engine/reference-reviews.json');
assert.equal(ledger.assets.length, 11); assert.ok(ledger.assets.every(item => item.status === 'rejected'));
assert.equal(ledger.samples.length, 0);
const audit = read(`${dir}/audit-summary.json`);
assert.equal(audit.registrySha256, hashFile('companion/app/image-engine/reference-reviews.json'));
assert.equal(audit.manifestSha256, hashFile('companion/app/image-engine/references/90_管理/community/community-assets.json'));
let localLinksChecked = 0;
for (const file of [`${dir}/现有素材审阅结论.md`, `${dir}/素材覆盖矩阵.md`]) {
  for (const match of fs.readFileSync(file, 'utf8').matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/gu)) {
    if (/^(?:https?:|\/)/iu.test(match[1])) continue;
    const target = path.resolve(path.dirname(file), match[1]);
    if (target !== path.resolve(`${dir}/completion-summary.json`)) assert.ok(fs.existsSync(target), match[1]);
    localLinksChecked++;
  }
}
const summary = { ...verification, task: 'I-03 first batch: existing asset review and rejected-use enforcement',
  inspectedAssets: audit.inspectedAssets, rejectedUses: 11, newApprovals: 0, newDownloads: 0, generatedImages: 0,
  inspectedIsNotApproved: true, fullCombinationApprovals: 0, samplePasses: 0, i03Complete: false,
  tests: { specialty: specialty.totals, fullGroups: full.totals, chatRegressionScripts: 5, imageIntegrationChecks: 9, countsMayOverlap: true },
  gaps: audit.gaps, localLinksChecked, next: 'Find and visually review complete arms-down and page-directed reading-gaze references; keep candidates separate from formal assets until qualified.' };
fs.writeFileSync(`${dir}/completion-summary.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
