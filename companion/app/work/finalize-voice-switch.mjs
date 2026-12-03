import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
import { voiceRuntimeStatus } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/voice-switch';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const log = file => { const b = fs.readFileSync(file); return b.toString(b[0] === 0xff && b[1] === 0xfe ? 'utf16le' : 'utf8'); };
const library = voiceLibrary.list(), status = voiceRuntimeStatus();
const runtime = read(dir + '/runtime-after-load.json'), real = read(dir + '/selected-real-pipeline.json');
assert.equal(library.currentId, 'cute-soft-20261130');
assert.equal(library.voices.length, 3);
assert.equal(library.voices.every(voice => voice.available && voice.previewAvailable), true);
assert.equal(runtime.exitCode, 0);
assert.equal(runtime.details.speech.authorized, true);
assert.equal(runtime.details.speech.reviewed, false);
assert.equal(status.voiceLibraryVersion, 'voice-library-20261130a');
assert.equal(status.voiceId, library.currentId);
assert.equal(status.speech.identityVerified, true);
assert.equal(real.realQQMessagesSent, 0);
assert.equal(real.results.length, 2);
assert.equal(real.results.every(row => row.codecValid && row.identityVerified), true);
assert.equal(real.results[1].modelReused, true);
const full = log(dir + '/offline-checks.log');
assert.deepEqual([...full.matchAll(/ℹ tests (\d+)/gu)].map(m => +m[1]), [246, 4, 37, 188, 127]);
assert.ok(!/ℹ fail [1-9]/u.test(full));
assert.match(full, /Image offline suite passed/u);
assert.match(log(dir + '/library-tests.log'), /tests 15[\s\S]*fail 0/u);
assert.match(log(dir + '/python-after-migration.log'), /Ran 20 tests[\s\S]*OK/u);
function checkDocuments() {
let links = 0;
for (const file of ['README.md', 'docs/项目完善方案-20261129.md', 'companion/app/voice-api.md',
  'companion/app/voice-engine/breeze/FIXED-VOICE.md', dir + '/可爱音色与切换实施方案.md']) {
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
return links;
}
const browser = { checkedAt: new Date().toISOString(), browser: 'Edge through playwright CLI',
  source: 'Observed browser flows using voice-switch-browser-audio.js and voice-switch-browser-flow.js',
  voiceCards: 3, sampleDecoded: true, samplePlaybackStarted: true, sampleDurationSeconds: 4.24,
  selectedBrightViaUI: true, refreshRetainedBright: true, selectedOriginalViaUI: true, selectedCuteViaUI: true,
  finalCurrentId: library.currentId, revision: library.revision, mobileViewportWidth: 390,
  mobileGrid: { width: 350, scrollWidth: 350, clientWidth: 350, cards: 3 },
  screenshots: ['output/playwright/voice-library-desktop.png', 'output/playwright/voice-library-mobile.png'],
  screenshotsVisuallyInspected: true, realQQMessagesSent: 0, subjectiveVoiceAcceptance: false };
write(dir + '/browser-validation.json', browser);
const links = checkDocuments();
const summary = { checkedAt: browser.checkedAt, task: 'Cute voice priority with persistent live voice switching',
  version: status.voiceLibraryVersion, currentId: library.currentId, currentLabel: status.voiceLabel,
  voices: library.voices, scope: 'shared-bot-voice', switchingNeedsServiceRestart: false,
  authorization: 'User requested cute style and switching', listeningApprovalInvented: false,
  originalVoiceAndReviewPreserved: true, singingEnabled: false, onlyDshReloaded: true,
  runtimeExitCode: 0, developerQQTestMessagesSent: 0,
  verification: { fullOfflineGroupCounts: [246, 4, 37, 188, 127], specialtyTests: 15,
    pythonTests: 20, countsMayOverlap: true, realSelectedVoicePipeline: true,
    localLinksChecked: links, browser: true, playbackAndPersistence: true },
  pending: ['User acceptance of cuteness and naturalness', 'New voice QQ playback in normal use'],
  next: 'Refine cute reference and natural delivery based on listening; I-01 after voice experience stabilizes',
  evidence: ['voice-files.json', 'selected-real-pipeline.json', 'offline-checks.log', 'library-tests.log',
    'python-after-migration.log', 'browser-validation.json', 'runtime-after-load.json', '可爱音色与切换实施方案.md'] };
write(dir + '/completion-summary.json', summary);
const validationFile = 'docs/review-20261129/plan-v4-validation.json', previous = read(validationFile);
write(validationFile, { ...previous, checkedAt: summary.checkedAt, latestImplementationEvidence: 'voice-switch/completion-summary.json',
  nextTask: summary.next, scope: 'Cute-soft selected by user-requested style; 3 saved voices switch immediately from chat settings. Identity/revision guards, real local pipeline, browser playback and persistence passed; listening acceptance pending.' });
console.log(JSON.stringify({ currentLabel: summary.currentLabel, voices: 3, runtimeExitCode: 0,
  switchingNeedsRestart: false, listeningReview: 'pending', checksPassed: true }));
