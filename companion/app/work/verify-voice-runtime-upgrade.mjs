// Explicit local inference and codec acceptance; never contacts a QQ send API.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceClient } from '../voice-client.mjs';
import { encodeVoiceForQq, voiceRuntimeStatus } from '../reply-voice.mjs';
import { readVoiceProfile, matchesReviewedVoice } from '../voice-profile.mjs';

const directory = path.resolve('docs/review-20261129/voice-runtime-upgrade');
const report = { checkedAt: new Date().toISOString(), realQQMessagesSent: 0, privateTextStored: false,
  listeningReviewPending: true, actualQQDeliveryVerified: false };
try {
  const before = JSON.parse(await fs.readFile('companion/app/backup/voice-runtime-upgrade-20261130/sources-before.json', 'utf8'));
  const after = JSON.parse(await fs.readFile('companion/app/voice-engine/breeze/sources.json', 'utf8'));
  assert.deepEqual(after.model, before.model);
  assert.equal(after.runtime.version, 'v0.1.7');
  const status = voiceRuntimeStatus();
  assert.equal(status.speech.identityVerified, true);
  assert.equal(status.speech.engineFiles.ready, true);
  const started = Date.now();
  const voice = await voiceClient.synthesize('嗯，我在呢。', { delivery: 'chat', timeoutMs: 120000 });
  assert.equal(voice.runtimeVersion, 'v0.1.7');
  assert.equal(voice.seed, 42);
  assert.equal(voice.instruction, '');
  assert.equal(matchesReviewedVoice(voice.savedVoice, 'speech', readVoiceProfile()), true);
  const encoded = await encodeVoiceForQq(voice);
  report.speech = { generated: true, codecValid: true, elapsedMs: Date.now() - started,
    durationMs: encoded.durationMs, processSeconds: voice.processSeconds,
    engineFirstAudioMs: voice.engineFirstAudioMs, backend: voice.backend,
    runtimeVersion: voice.runtimeVersion, savedVoiceIdentityVerified: true,
    modelUnchanged: true, seed: voice.seed, instruction: voice.instruction,
    wav: path.relative(process.cwd(), voice.audio), silk: path.relative(process.cwd(), encoded.file) };
} catch (error) {
  report.speech = { generated: false, code: error.code ?? error.name, message: String(error.message).slice(0, 300) };
  process.exitCode = 1;
}
await fs.writeFile(path.join(directory, 'local-speech.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
