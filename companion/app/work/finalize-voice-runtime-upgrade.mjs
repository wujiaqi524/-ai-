// Verify and record this local acceptance batch without modifying private data.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = 'docs/review-20261129/voice-runtime-upgrade';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const download = read(dir + '/download.json');
const speech = read(dir + '/local-speech.json');
const defender = read(dir + '/defender-check.json');
const runtime = read(dir + '/runtime-current.json');
assert.equal(download.hashVerified, true);
assert.equal(download.zipCrcVerified, true);
assert.equal(defender.newVersionDetectionCount, 0);
assert.equal(defender.realTimeProtectionEnabled, true);
assert.equal(defender.settingsChanged, false);
assert.equal(speech.speech.generated, true);
assert.equal(speech.speech.codecValid, true);
assert.equal(speech.speech.savedVoiceIdentityVerified, true);
assert.equal(speech.realQQMessagesSent, 0);
assert.equal(runtime.exitCode, 0);
assert.equal(runtime.readiness.speech.canAttempt, true);
assert.equal(runtime.readiness.text.canAttempt, true);
assert.equal(runtime.details.speech.identityVerified, true);
assert.equal(runtime.details.speech.engineFiles.ready, true);
assert.equal(runtime.details.recognition.available, true);
for (const file of [speech.speech.wav, speech.speech.silk]) assert.ok(fs.statSync(file).size > 0);
const readLog = file => {
  const bytes = fs.readFileSync(file);
  return bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
};
const js = readLog(dir + '/js-checks.log');
assert.match(js, /tests 60/u);
assert.match(js, /fail 0/u);
// PowerShell 5 native output redirection preserves logs as UTF-16.
const python = readLog(dir + '/python-checks.log');
assert.match(python, /Ran 13 tests/u);
assert.match(python, /\bOK\b/u);
let links = 0;
for (const file of ['README.md', 'docs/项目完善方案-20261129.md',
  'docs/review-20261129/voice-live-fix/真实语音故障修复记录.md', dir + '/新版语音恢复验收.md']) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  assert.ok(!text.includes('\uFFFD'));
  assert.equal((text.match(/^```/gmu) ?? []).length % 2, 0);
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = match[1].split('#')[0];
    if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), link)), file + ': ' + link);
    links++;
  }
}
const plan = fs.readFileSync('docs/项目完善方案-20261129.md', 'utf8');
const ids = [...plan.matchAll(/^### (?:16\.\d+ )?((?:P[01]|U|V|I|E)-\d{2})：.*$/gmu)].map(m => m[1]);
assert.equal(ids.length, 37);
assert.equal(new Set(ids).size, 37);
const summary = { task: 'Restore original saved voice using official Breeze v0.1.7',
  checkedAt: new Date().toISOString(), status: 'Local speech and QQ codec passed; real playback and naturalness await user acceptance',
  runtimeVersion: 'v0.1.7', originalVoicePreserved: true, modelUnchanged: true,
  defenderSettingsChanged: false, oldQuarantinedFilesRestored: false, realQQMessagesSent: 0,
  verification: { officialDigestMatched: true, installedFilesAndModelVerified: true,
    defenderCustomScanCompleted: true, currentRuntimeDetections: 0, jsTests: 60, pythonTests: 13,
    localSpeechGenerated: true, qqCodecValid: true, runtimeExitCode: runtime.exitCode,
    localLinksChecked: links, planTaskIds: ids.length },
  localSample: speech.speech, servicesRestarted: false,
  runtimeLoading: 'Sources and runtime files are read dynamically; each synthesis starts a fresh Python process',
  pending: ['User playback acceptance', 'Real QQ delivery', 'Continuous conversation naturalness', 'User transcript accuracy confirmation'],
  next: 'Check one normal QQ voice reply and continuous voice; then I-01 image request/history/cancel/receipt loop',
  evidence: ['download.json', 'defender-check.json', 'local-speech.json', 'runtime-current.json', 'js-checks.log', 'python-checks.log', '新版语音恢复验收.md'] };
write(dir + '/completion-summary.json', summary);
const previousFile = 'docs/review-20261129/voice-live-fix/completion-summary.json';
const previous = read(previousFile);
previous.currentResolution = { checkedAt: summary.checkedAt,
  status: summary.status, evidence: '../voice-runtime-upgrade/completion-summary.json' };
write(previousFile, previous);
const validationFile = 'docs/review-20261129/plan-v4-validation.json';
const validation = read(validationFile);
write(validationFile, { ...validation, checkedAt: summary.checkedAt, localLinksChecked: links,
  latestImplementationEvidence: 'voice-runtime-upgrade/completion-summary.json', nextTask: summary.next,
  scope: 'Original A voice restored locally with official v0.1.7; Defender active, local inference and codec passed, live runtime check 0. No QQ test sent; user playback and naturalness remain pending.' });
console.log(JSON.stringify(summary.verification));
