import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceClient } from '../voice-client.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../voice-profile.mjs';
try {
  const started = Date.now();
  const record = await voiceClient.synthesize('嗯，好呀，我们接着聊。', { timeoutMs: 120000 });
  assert.equal(record.savedVoice.id, 'girl-clear-20261130');
  assert.equal(matchesGeneratedVoice(record, 'speech', readVoiceProfile()), true);
  const encoded = await encodeVoiceForQq(record);
  const result = { checkedAt: new Date().toISOString(), voiceId: record.savedVoice.id,
    identityVerified: true, codecValid: true, elapsedMs: Date.now() - started,
    selectionRevision: record.selectionRevision, durationMs: encoded.durationMs, qqMessagesSent: 0,
    listeningReview: 'pending', wav: path.relative(process.cwd(), record.audio) };
  await fs.writeFile('docs/review-20261129/girlish-voices/selected-pipeline.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  for (let i = 0; voiceClient.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await voiceClient.close();
}
