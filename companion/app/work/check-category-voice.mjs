// DSH must be stopped while this local selected-voice acceptance runs.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { voiceLibrary } from '../voice-library.mjs';
import { createVoiceClient } from '../voice-client.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../voice-profile.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const client = createVoiceClient();
const initial = voiceLibrary.list();
assert.equal(initial.currentId, 'spoken-sweet-v2-20261130');
const results = [];
try {
  const selected = await voiceLibrary.select({ id: 'library-shaoyu-20261130', expectedRevision: initial.revision },
    commit => client.withIdleChange(commit));
  assert.equal(selected.currentId, 'library-shaoyu-20261130');
  const start = Date.now();
  const record = await client.synthesize('好呀，那就这么说定了，等你忙完我们再聊。', { timeoutMs: 120000 });
  const profile = readVoiceProfile(), entry = profile.voices.find(voice => voice.id === profile.voice.id);
  assert.equal(matchesGeneratedVoice(record, 'speech', profile), true);
  assert.equal(record.savedVoice.id, 'library-shaoyu-20261130');
  assert.equal(record.instruction, entry.deliveryInstructions.chat);
  const encoded = await encodeVoiceForQq(record);
  results.push({ voiceId: record.savedVoice.id, selectedIdentityVerified: true, instructionVerified: true,
    codecValid: true, durationMs: encoded.durationMs, elapsedMs: Date.now() - start,
    wav: path.relative(process.cwd(), record.audio) });
} finally {
  for (let i = 0; client.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  const current = voiceLibrary.list();
  if (current.currentId !== initial.currentId)
    await voiceLibrary.select({ id: initial.currentId, expectedRevision: current.revision }, commit => client.withIdleChange(commit));
  await client.close();
}
assert.equal(voiceLibrary.list().currentId, initial.currentId);
await fs.writeFile('docs/review-20261129/voice-categories/actual-selected-pipeline.json', JSON.stringify({
  checkedAt: new Date().toISOString(), results, defaultRestored: true, developerQQMessagesSent: 0,
  newlyAddedVoiceListeningReview: 'pending' }, null, 2) + '\n');
console.log(JSON.stringify({ actualSelectedPipelineVerified: true, defaultRestored: true, results }));
