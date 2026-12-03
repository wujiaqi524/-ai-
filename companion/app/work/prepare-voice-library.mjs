// Build and verify the migration without activating it or touching chat history.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const root = path.resolve('companion/app');
const old = JSON.parse(fs.readFileSync(path.join(root, 'backup/voice-switch-20261130/voice-profile.json'), 'utf8'));
const entries = JSON.parse(fs.readFileSync(path.join(root, 'voice-engine/breeze/output/cute-voices-20261130/entries.json'), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const original = { ...old.voice, label: '原 A · 温柔成熟', description: '保留原来的声音，温柔成熟',
  sample: old.voice.referenceAudio, sampleSha256: old.voice.referenceSha256,
  source: 'existing-original-saved-reference', enabled: true, technicalVerified: true,
  listeningReview: 'approved', previousReview: old.reviews.speech };
const reports = [];
for (const entry of [...entries, original]) {
  const bytes = fs.readFileSync(path.join(root, 'voice-engine/breeze/voices', entry.id + '.breeze'));
  if (bytes.subarray(0, 4).toString() !== 'BRZV' || hash(bytes) !== entry.sha256) throw Error('Voice identity failed');
  const sample = path.join(root, entry.sample);
  if (hash(fs.readFileSync(sample)) !== entry.sampleSha256) throw Error('Sample identity failed');
  const encoded = await encodeVoiceForQq({ audio: sample });
  reports.push({ id: entry.id, label: entry.label, identityVerified: true, qqCodecValid: true, durationMs: encoded.durationMs,
    sample: entry.sample, listeningReview: entry.listeningReview });
}
const profile = { schemaVersion: 2, mode: 'selectable', switchingEnabled: true, revision: 1,
  voice: { id: entries[0].id, sha256: entries[0].sha256, label: entries[0].label }, voices: [...entries, original],
  activeAuthorization: { type: 'user-requested-style', at: new Date().toISOString(),
    basis: '用户要求优先可爱声音，并开放音色切换；新声音听感仍待用户确认' }, reviews: { singing: old.reviews.singing } };
fs.writeFileSync('docs/review-20261129/voice-switch/prepared-profile.json', JSON.stringify(profile, null, 2) + '\n');
fs.writeFileSync('docs/review-20261129/voice-switch/voice-files.json', JSON.stringify({ checkedAt: new Date().toISOString(),
  realQQMessagesSent: 0, defaultId: profile.voice.id, voices: reports }, null, 2) + '\n');
console.log(JSON.stringify({ prepared: true, voices: reports, activated: false }));
