import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createVoiceClient } from '../voice-client.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
import { readVoiceProfile, matchesGeneratedVoice } from '../voice-profile.mjs';
const resident = createVoiceClient(), oneShot = createVoiceClient({ resident: false });
const results = [];
try {
  const profile = readVoiceProfile();
  const entry = profile.voices.find(voice => voice.id === profile.voice.id);
  assert.equal(profile.voices.length, 2);
  assert.equal(entry.timbreReview, 'approved');
  for (const [name, client] of [['resident-cold', resident], ['resident-warm', resident], ['one-shot', oneShot]]) {
    const started = Date.now();
    const record = await client.synthesize('好呀，那就这么说定了，等你忙完我们再聊。', { timeoutMs: 120000 });
    assert.equal(record.instruction, entry.deliveryInstructions.chat);
    assert.equal(matchesGeneratedVoice(record, 'speech', readVoiceProfile()), true);
    const encoded = await encodeVoiceForQq(record);
    results.push({ name, selectedVoiceId: record.savedVoice.id, selectedIdentityVerified: true,
      instructionApplied: true, codecValid: true, modelReused: record.modelReused,
      durationMs: encoded.durationMs, elapsedMs: Date.now() - started,
      wav: path.relative(process.cwd(), record.audio) });
    console.log(JSON.stringify(results.at(-1)));
    if (name === 'resident-warm') {
      await new Promise(resolve => setImmediate(resolve));
      await resident.close();
    }
  }
  assert.equal(results[1].modelReused, true);
  await fs.writeFile('docs/review-20261129/natural-delivery/actual-pipeline.json', JSON.stringify({
    checkedAt: new Date().toISOString(), qqMessagesSent: 0, naturalnessUserReview: 'pending', results }, null, 2) + '\n');
} finally {
  for (const client of [resident, oneShot]) {
    for (let i = 0; client.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
    await client.close();
  }
}
