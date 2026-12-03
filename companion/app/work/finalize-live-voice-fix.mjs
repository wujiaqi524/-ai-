import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = 'docs/review-20261129/voice-live-fix';
const read = name => JSON.parse(fs.readFileSync(dir + '/' + name, 'utf8'));
const write = (name, value) => fs.writeFileSync(dir + '/' + name, JSON.stringify(value, null, 2) + '\n');
const runtime = read('runtime-after-load.json'), files = read('runtime-files.json'), real = read('local-real-pipeline.json');
assert.equal(runtime.exitCode, 2, 'Speech is intentionally degraded until quarantined runtime is resolved');
assert.equal(runtime.readiness.text.canAttempt, true);
assert.equal(runtime.readiness.speech.canAttempt, false);
assert.equal(runtime.components.speech.reason, 'voice-runtime-files-unavailable');
assert.equal(runtime.details.recognition.available, true);
assert.equal(files.version, 'voice-live-fix-20261130a');
assert.equal(files.engineFiles.ready, false);
assert.equal(real.recognition.status, 'transcribed'); assert.equal(real.realQQMessagesSent, 0);
const log = fs.readFileSync(dir + '/offline-checks.log', 'utf8');
assert.deepEqual([...log.matchAll(/^ℹ tests (\d+)/gmu)].map(m => +m[1]), [240, 4, 28, 188, 127]);
assert.ok(!/^ℹ fail [1-9]/mu.test(log)); assert.match(log, /Image offline suite passed/u);
write('runtime-validation.json', { checkedAt: new Date().toISOString(), version: files.version,
  textReady: true, recognitionIntegrated: true, realUserRecordingTranscribedLocally: true,
  speechReady: false, speechBlocker: 'Windows Defender quarantined Breeze runtime/release archive',
  threatName: 'Trojan:Win32/Malgent', falsePositiveDetermined: false, defenderSettingsChanged: false,
  userChoice: 'Inspect Windows Security protection history and report result',
  runtimeExitCode: 2, onlyDshReloaded: true, qqMessagesSent: 0, realTtsSampleSucceeded: false,
  realTranscriptAccuracyAccepted: false, userHistoryRewritten: false });
write('runtime-download.json', { source: 'https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases/download/v0.1.6/breeze-tts-2-v0.1.6-windows-x64-vulkan.zip',
  transferReportedBytes: 74074894, expectedPinnedSha256: 'bd0ac723092407da85d124204fa95a909c3bb41272af1a5c9155ae6e1044dcc2',
  hashVerified: false, blockedBeforeRead: true, installed: false, originalDirectoryPreserved: true,
  reason: 'Downloaded archive was quarantined by Defender before verification; no bypass or exclusion attempted' });
write('completion-summary.json', { task: 'Real voice failure repair', completedAt: new Date().toISOString(), version: files.version,
  status: 'Recognition and routing/dialogue/readiness fixes loaded; voice output still blocked by Defender and awaits user protection-history review',
  rootCauses: ['Actual QQ Ptt files stored under verified F-drive Tencent Files root outside the former allowed roots',
    'Natural continuous-voice invitation not recognized',
    'Breeze executables and downloaded archive quarantined by Windows Defender',
    'Model invented a real-time call prerequisite', 'Length-only review replaced coherent dialogue with generic failure'],
  verification: { specialtyTests: 240, chatTests: 220, chatRegressionScripts: 5, imageTests: 127, imageIntegrationChecks: 9,
    pythonTests: 13, finalRelatedTests: 72, countsMayOverlap: true,
    realRecording: { fetched: true, decoded: true, status: real.recognition.status,
      durationSeconds: real.recognition.durationSeconds, recognizedChars: real.recognition.recognizedChars, elapsedMs: real.recognition.elapsedMs },
    privateTranscriptSaved: false, qqTestMessagesSent: 0, realTtsSampleSucceeded: false },
  currentBlocker: 'User is inspecting Defender protection history. Keep A voice and original engine; do not restore isolated files, change Defender settings or silently switch voices.',
  next: 'Review user security-history result, verify any restored runtime identity, then local generation/codec and user playback acceptance; image work remains deferred',
  evidence: ['local-real-pipeline.json', 'offline-checks.log', 'python-tests.log', 'runtime-before-load.json',
    'runtime-after-load.json', 'runtime-files.json', 'runtime-validation.json', 'runtime-download.json'],
});
const filesToCheck = ['docs/项目完善方案-20261129.md', 'README.md', dir + '/真实语音故障修复记录.md'];
let links = 0;
for (const file of filesToCheck) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  assert.ok(!text.includes('\uFFFD')); assert.equal((text.match(/^```/gmu) ?? []).length % 2, 0);
  for (const m of text.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/gu)) {
    const link = m[1].split('#')[0]; if (!link || /^(?:https?:|\/)/iu.test(link)) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), link)), file + ': ' + link); links++;
  }
}
const plan = fs.readFileSync(filesToCheck[0], 'utf8');
const ids = [...plan.matchAll(/^### (?:16\.\d+ )?((?:P[01]|U|V|I|E)-\d{2})：.*$/gmu)].map(m => m[1]);
assert.equal(ids.length, 37); assert.equal(new Set(ids).size, 37);
const validationFile = 'docs/review-20261129/plan-v4-validation.json';
const previous = JSON.parse(fs.readFileSync(validationFile, 'utf8'));
fs.writeFileSync(validationFile, JSON.stringify({ ...previous, checkedAt: new Date().toISOString(), localLinksChecked: links,
  nextTask: 'Resolve actual voice-output quarantine with user; keep A voice, no security-setting changes',
  latestImplementationEvidence: 'voice-live-fix/completion-summary.json',
  scope: 'Real user voice input retrieval/transcription fixed and locally exercised; dialogue/routing and file-aware readiness regression passed and loaded. Voice output remains unavailable due to Defender quarantine, user is inspecting protection history.' }, null, 2) + '\n');
console.log(JSON.stringify({ recognitionLocallyPassed: true, speechReady: false, blocker: 'Defender quarantine',
  testsPassed: true, runtimeLoaded: true, localLinksChecked: links }));
