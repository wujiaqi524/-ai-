// Same neutral sentence, same saved voice and model, real local inference only.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createVoiceClient } from '../voice-client.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
import { matchesReviewedVoice, readVoiceProfile } from '../voice-profile.mjs';

const directory = path.resolve('docs/review-20261129/voice-latency');
const results = [];
const outputFile = process.argv[2] || 'local-comparison.json';
const cold = createVoiceClient({ resident: false });
const resident = createVoiceClient();
try {
  for (const [label, client] of [['old-one-shot', cold], ['resident-cold', resident], ['resident-warm-1', resident], ['resident-warm-2', resident]]) {
    console.log('Local inference: ' + label);
    const start = Date.now();
    const record = await client.synthesize('好呀，你慢慢说，我听着呢。', { timeoutMs: 120000 });
    const generationMs = Date.now() - start;
    assert.equal(matchesReviewedVoice(record.savedVoice, 'speech', readVoiceProfile()), true);
    const encoded = await encodeVoiceForQq(record);
    results.push({ label, generationMs, totalWithCodecMs: Date.now() - start,
      modelReused: record.modelReused, preparationMs: record.preparationMs,
      processSeconds: record.processSeconds, engineFirstAudioMs: record.engineFirstAudioMs,
      durationMs: encoded.durationMs, seed: record.seed, instruction: record.instruction,
      voiceIdentityVerified: true, wav: path.relative(process.cwd(), record.audio), silk: path.relative(process.cwd(), encoded.file) });
    await fs.writeFile(path.join(directory, outputFile), JSON.stringify({ checkedAt: new Date().toISOString(),
      qqMessagesSent: 0, subjectiveNaturalnessAccepted: false, results }, null, 2) + '\n');
    console.log(JSON.stringify(results.at(-1)));
  }
  assert.equal(results[2].modelReused, true);
  assert.equal(results[3].modelReused, true);
} finally {
  // A resolved request may still be finishing its queue bookkeeping.
  for (let i = 0; resident.status().active && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await resident.close();
  await cold.close();
}
