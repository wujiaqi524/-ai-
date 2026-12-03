import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createVoiceLibrary } from '../voice-library.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/natural-delivery';
const target = 'companion/app/voice-profile.json';
const prepared = dir + '/prepared-profile.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
if (process.argv.includes('--activate')) {
  const preparation = json(dir + '/preparation.json');
  assert.equal(hash(fs.readFileSync(target)), preparation.beforeSha256);
  const library = createVoiceLibrary({ profileFile: prepared }).list();
  assert.equal(library.voices.length, 2);
  assert.equal(library.currentId, 'spoken-sweet-v2-20261130');
  assert.ok(library.voices.every(voice => voice.available && voice.previewAvailable));
  const temp = target + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temp, fs.readFileSync(prepared), { flag: 'wx' }); fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  console.log(JSON.stringify({ activated: true, currentId: library.currentId, voices: 2, voiceFilesChanged: false }));
} else {
  const bytes = fs.readFileSync(target), profile = JSON.parse(bytes);
  const suite = json('companion/app/voice-engine/breeze/output/natural-delivery-20261130/summary.json');
  assert.equal(suite.complete, true);
  const keep = ['spoken-sweet-v2-20261130', 'spoken-casual-v2-20261130'];
  const voices = [];
  const checks = [];
  for (const id of keep) {
    const old = profile.voices.find(voice => voice.id === id);
    const natural = suite.runs.find(run => run.variant === 'natural' && run.savedVoice.id === id);
    const before = suite.runs.find(run => run.variant === 'before' && run.savedVoice.id === id);
    assert.ok(old && natural && before);
    assert.equal(natural.savedVoice.sha256, old.sha256);
    assert.equal(before.savedVoice.sha256, old.sha256);
    assert.equal(hash(fs.readFileSync(path.join('companion/app/voice-engine/breeze/voices', id + '.breeze'))), old.sha256);
    const encoded = await encodeVoiceForQq(natural);
    voices.push({ ...old, timbreReview: 'approved', listeningReview: 'pending',
      listeningReviewBasis: '用户确认第1和第3个音色可以，但语气不自然；本批仅调整语气，仍待试听',
      description: id.includes('sweet') ? '已认可的细软音色，随口接话语气' : '已认可的清软音色，日常聊天语气',
      sample: path.relative(path.resolve('companion/app'), natural.audio).split(path.sep).join('/'),
      sampleSha256: hash(fs.readFileSync(natural.audio)), durationSeconds: natural.durationSeconds,
      deliveryInstructions: { ...(old.deliveryInstructions ?? {}), chat: natural.instruction },
      deliveryRevision: 'natural-delivery-20261130a' });
    checks.push({ id, voiceFileUnchanged: true, codecValid: true, durationMs: encoded.durationMs,
      before: path.relative(process.cwd(), before.audio), natural: path.relative(process.cwd(), natural.audio) });
  }
  const next = { ...profile, revision: profile.revision + 1, voices,
    voice: { id: voices[0].id, sha256: voices[0].sha256, label: voices[0].label },
    activeAuthorization: { type: 'owner-selection', at: new Date().toISOString(),
      basis: '用户认可第1和第3个音色，否定第2个，并要求继续改善语气' } };
  fs.writeFileSync(prepared, JSON.stringify(next, null, 2) + '\n');
  fs.writeFileSync(dir + '/preparation.json', JSON.stringify({ checkedAt: new Date().toISOString(),
    beforeSha256: hash(bytes), rejectedId: 'spoken-playful-v2-20261130', checks,
    timbreAcceptedByUser: true, newDeliveryAcceptedByUser: false, qqMessagesSent: 0 }, null, 2) + '\n');
  console.log(JSON.stringify({ prepared: true, retainedVoices: 2, rejectedRemoved: true, voiceFilesUnchanged: true }));
}
