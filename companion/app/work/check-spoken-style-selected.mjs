import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceClient } from '../voice-client.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../voice-profile.mjs';
const results = [];
try {
  for (const text of ['欸，你来啦，我刚好忙完呢。', '好呀，那我们接着聊。']) {
    const start = Date.now();
    const record = await voiceClient.synthesize(text, { timeoutMs: 120000 });
    assert.equal(record.savedVoice.id, 'spoken-sweet-v2-20261130');
    assert.equal(matchesGeneratedVoice(record, 'speech', readVoiceProfile()), true);
    const encoded = await encodeVoiceForQq(record);
    results.push({ voiceId: record.savedVoice.id, selectionRevision: record.selectionRevision,
      identityVerified: true, codecValid: true, durationMs: encoded.durationMs,
      elapsedMs: Date.now() - start, modelReused: record.modelReused,
      wav: path.relative(process.cwd(), record.audio) });
    console.log(JSON.stringify(results.at(-1)));
  }
  assert.equal(results[1].modelReused, true);
  await fs.writeFile('docs/review-20261129/spoken-style-voices/selected-pipeline.json',
    JSON.stringify({ checkedAt: new Date().toISOString(), developerQQMessagesSent: 0,
      subjectiveSimilarityVerified: false, results }, null, 2) + '\n');
} finally {
  for (let i = 0; voiceClient.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await voiceClient.close();
}
