import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceClient } from '../voice-client.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../voice-profile.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
try {
  const profile = readVoiceProfile(), entry = profile.voices.find(voice => voice.id === profile.voice.id);
  const before = JSON.parse(await fs.readFile('companion/app/backup/everyday-phrasing-20261130/profile-before.json', 'utf8'));
  const accepted = before.voices.find(voice => voice.id === 'library-shaonv-20261130');
  assert.equal(profile.voice.id, accepted.id);
  assert.equal(profile.voices.length, 5);
  assert.equal(entry.listeningReview, 'approved');
  const start = Date.now();
  const record = await voiceClient.synthesize('好呀，那就这么说定了，等你忙完我们再聊。', { timeoutMs: 120000 });
  assert.equal(matchesGeneratedVoice(record, 'speech', readVoiceProfile()), true);
  assert.equal(record.savedVoice.id, accepted.id);
  assert.equal(record.savedVoice.sha256, accepted.sha256);
  assert.equal(record.instruction, accepted.deliveryInstructions.chat);
  const encoded = await encodeVoiceForQq(record);
  const result = { checkedAt: new Date().toISOString(), defaultId: record.savedVoice.id,
    defaultIdentityAndInstructionUnchanged: true, codecValid: true, durationMs: encoded.durationMs,
    elapsedMs: Date.now() - start, selectionRevision: record.selectionRevision,
    wav: path.relative(process.cwd(), record.audio), developerQQMessagesSent: 0 };
  await fs.writeFile('docs/review-20261129/everyday-phrasing/actual-default-pipeline.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  for (let i = 0; voiceClient.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await voiceClient.close();
}
