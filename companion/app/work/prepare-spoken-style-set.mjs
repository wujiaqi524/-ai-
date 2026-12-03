// Replace the visible catalog as requested; keep rejected sets only in backup.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createVoiceLibrary } from '../voice-library.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const directory = 'docs/review-20261129/spoken-style-voices';
const target = 'companion/app/voice-profile.json';
const prepared = directory + '/prepared-profile.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (process.argv.includes('--activate')) {
  const preparation = JSON.parse(fs.readFileSync(directory + '/preparation.json', 'utf8'));
  assert.equal(hash(fs.readFileSync(target)), preparation.previousProfileSha256);
  const library = createVoiceLibrary({ profileFile: prepared }).list();
  assert.equal(library.voices.length, 3);
  assert.ok(library.voices.every(voice => voice.available && voice.previewAvailable));
  const temp = target + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temp, fs.readFileSync(prepared), { flag: 'wx' }); fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  console.log(JSON.stringify({ activated: true, currentId: library.currentId, visibleVoices: 3 }));
} else {
  const bytes = fs.readFileSync(target), previous = JSON.parse(bytes);
  const entries = JSON.parse(fs.readFileSync('companion/app/voice-engine/breeze/output/spoken-style-v2-20261130/entries.json', 'utf8'));
  assert.equal(entries.length, 3);
  assert.ok(entries.every(entry => !previous.voices.some(old => old.id === entry.id || old.sha256 === entry.sha256)));
  const checks = [];
  for (const entry of entries) {
    assert.equal(hash(fs.readFileSync(path.join('companion/app/voice-engine/breeze/voices', entry.id + '.breeze'))), entry.sha256);
    assert.equal(hash(fs.readFileSync(path.join('companion/app', entry.sample))), entry.sampleSha256);
    const encoded = await encodeVoiceForQq({ audio: path.resolve('companion/app', entry.sample) });
    checks.push({ id: entry.id, label: entry.label, fixedVoiceVerified: true, codecValid: true, durationMs: encoded.durationMs });
  }
  const backup = 'companion/app/backup/spoken-style-20261130';
  fs.mkdirSync(backup, { recursive: true });
  const backupFile = backup + '/profile-before.json';
  if (fs.existsSync(backupFile)) assert.equal(hash(fs.readFileSync(backupFile)), hash(bytes), 'Preserve existing backup');
  else fs.writeFileSync(backupFile, bytes, { flag: 'wx' });
  const profile = { ...previous, revision: previous.revision + 1,
    voice: { id: entries[0].id, sha256: entries[0].sha256, label: entries[0].label }, voices: entries,
    activeAuthorization: { type: 'user-requested-style', at: new Date().toISOString(),
      basis: '用户要求前批全部换掉，提供两段说话视频与封面作为风格参考；原创风格设计，主观听感待确认' } };
  fs.writeFileSync(prepared, JSON.stringify(profile, null, 2) + '\n');
  const report = { checkedAt: new Date().toISOString(), previousProfileSha256: hash(bytes),
    retiredCurrentIds: previous.voices.map(voice => voice.id), currentId: profile.voice.id,
    newVoices: checks, referenceUse: 'style-analysis-only', privateVideoCloned: false,
    sourceVideosUploaded: false, subjectiveSimilarityVerified: false, developerQQMessagesSent: 0 };
  fs.writeFileSync(directory + '/preparation.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
