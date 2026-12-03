// Exercise the actual selected-voice worker and codec, without sending to QQ.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceClient } from '../voice-client.mjs';
import { voiceRuntimeStatus, encodeVoiceForQq } from '../reply-voice.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../voice-profile.mjs';
const results = [];
try {
  for (let i = 0; i < 2; i++) {
    const started = Date.now();
    const record = await voiceClient.synthesize(i ? '好呀，那我们接着聊。' : '我在呢，你想聊点什么呀？', { timeoutMs: 120000 });
    assert.equal(record.savedVoice.id, 'cute-soft-20261130');
    assert.equal(matchesGeneratedVoice(record, 'speech', readVoiceProfile()), true);
    const encoded = await encodeVoiceForQq(record);
    results.push({ voiceId: record.savedVoice.id, selectionRevision: record.selectionRevision,
      identityVerified: true, codecValid: true, modelReused: record.modelReused, elapsedMs: Date.now() - started,
      durationMs: encoded.durationMs, wav: path.relative(process.cwd(), record.audio), silk: path.relative(process.cwd(), encoded.file) });
    console.log(JSON.stringify(results.at(-1)));
  }
  const runtime = voiceRuntimeStatus();
  assert.equal(runtime.speech.authorized, true);
  assert.equal(runtime.speech.reviewed, false);
  assert.equal(runtime.speech.identityVerified, true);
  await fs.writeFile('docs/review-20261129/voice-switch/selected-real-pipeline.json', JSON.stringify({ checkedAt: new Date().toISOString(),
    realQQMessagesSent: 0, selectedVoice: runtime.voiceLabel, userListeningReview: 'pending', results }, null, 2) + '\n');
} finally {
  for (let i = 0; voiceClient.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await voiceClient.close();
}
