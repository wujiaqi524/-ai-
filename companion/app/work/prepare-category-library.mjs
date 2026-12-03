import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createVoiceLibrary } from '../voice-library.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/voice-categories';
const target = 'companion/app/voice-profile.json', prepared = dir + '/prepared-profile.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
if (process.argv.includes('--activate')) {
  const preparation = read(dir + '/preparation.json');
  assert.equal(hash(fs.readFileSync(target)), preparation.beforeProfileSha256, 'Live selection changed; prepare again');
  const staged = createVoiceLibrary({ profileFile: prepared }).list();
  assert.equal(staged.voices.length, 6);
  assert.equal(staged.currentId, preparation.defaultId);
  assert.ok(staged.voices.every(voice => voice.available && voice.previewAvailable));
  const temp = target + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temp, fs.readFileSync(prepared), { flag: 'wx' }); fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  console.log(JSON.stringify({ activated: true, voices: 6, defaultPreserved: true }));
} else {
  const bytes = fs.readFileSync(target), profile = JSON.parse(bytes);
  assert.equal(profile.voice.id, 'spoken-sweet-v2-20261130');
  const original = profile.voices.find(voice => voice.id === profile.voice.id);
  const entries = read('companion/app/voice-engine/breeze/output/voice-categories-20261130/entries.json');
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map(entry => entry.category), ['御姐', '少御', '萝莉感', '少女']);
  assert.ok(entries.every(entry => !profile.voices.some(previous => previous.id === entry.id || previous.sha256 === entry.sha256)));
  const voices = profile.voices.map(voice => voice.id === profile.voice.id ? { ...voice,
    listeningReview: 'approved', listeningReviewBasis: '用户明确反馈“1的语气还可以”，认可本轮固定音色与随口聊天语气',
    description: '已认可的细软音色与自然接话语气' } : voice);
  const checks = [];
  for (const entry of entries) {
    assert.equal(hash(fs.readFileSync(path.join('companion/app/voice-engine/breeze/voices', entry.id + '.breeze'))), entry.sha256);
    assert.equal(hash(fs.readFileSync(path.join('companion/app', entry.sample))), entry.sampleSha256);
    assert.equal(entry.deliveryInstructions.chat, original.deliveryInstructions.chat);
    const encoded = await encodeVoiceForQq({ audio: path.resolve('companion/app', entry.sample) });
    checks.push({ id: entry.id, label: entry.label, category: entry.category,
      identityVerified: true, codecValid: true, durationMs: encoded.durationMs, listeningReview: 'pending' });
  }
  const next = { ...profile, revision: profile.revision + 1, voices: [...voices, ...entries] };
  assert.deepEqual(next.voice, profile.voice);
  const current = next.voices.find(voice => voice.id === next.voice.id);
  for (const key of ['id', 'sha256', 'sample', 'sampleSha256', 'deliveryInstructions', 'referenceAudio'])
    assert.deepEqual(current[key], original[key], 'Accepted default must be unchanged: ' + key);
  const backup = 'companion/app/backup/voice-categories-20261130';
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(backup + '/profile-before.json', bytes, { flag: 'wx' });
  fs.writeFileSync(prepared, JSON.stringify(next, null, 2) + '\n');
  const preparation = { checkedAt: new Date().toISOString(), beforeProfileSha256: hash(bytes),
    defaultId: next.voice.id, defaultVoiceUnchanged: true, defaultInstructionUnchanged: true,
    defaultSampleUnchanged: true, defaultListeningReview: 'approved', newVoices: checks,
    voiceCount: next.voices.length, developerQQMessagesSent: 0 };
  fs.writeFileSync(dir + '/preparation.json', JSON.stringify(preparation, null, 2) + '\n');
  console.log(JSON.stringify(preparation));
}
