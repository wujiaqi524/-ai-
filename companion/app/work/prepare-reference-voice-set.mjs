// A complete replacement of the visible library; old voices retained in backup.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createVoiceLibrary } from '../voice-library.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';
const dir = 'docs/review-20261129/reference-voice-set';
const target = 'companion/app/voice-profile.json';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (process.argv.includes('--activate')) {
  const report = read(dir + '/preparation.json');
  assert.equal(hash(fs.readFileSync(target)), report.previousProfileSha256, 'Live choice changed; prepare again');
  const prepared = dir + '/prepared-profile.json';
  const library = createVoiceLibrary({ profileFile: prepared }).list();
  assert.equal(library.voices.length, 3);
  assert.ok(library.voices.every(voice => voice.available && voice.previewAvailable));
  const temp = target + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temp, fs.readFileSync(prepared), { flag: 'wx' }); fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  console.log(JSON.stringify({ activated: true, currentId: library.currentId, retiredVoiceCount: report.retiredVoiceCount }));
} else {
  const previousBytes = fs.readFileSync(target), previous = JSON.parse(previousBytes.toString());
  assert.equal(previous.schemaVersion, 2);
  const entries = read('companion/app/voice-engine/breeze/output/new-girls-20261130/entries.json');
  assert.equal(entries.length, 3);
  const selected = entries.find(entry => entry.id === 'new-soft-20261130');
  assert.ok(selected);
  assert.ok(entries.every(entry => !previous.voices.some(old => old.id === entry.id || old.sha256 === entry.sha256)));
  const checks = [];
  for (const entry of entries) {
    const voiceFile = path.join('companion/app/voice-engine/breeze/voices', entry.id + '.breeze');
    assert.equal(hash(fs.readFileSync(voiceFile)), entry.sha256);
    assert.equal(hash(fs.readFileSync(path.join('companion/app', entry.sample))), entry.sampleSha256);
    const encoded = await encodeVoiceForQq({ audio: path.resolve('companion/app', entry.sample) });
    checks.push({ id: entry.id, label: entry.label, identityVerified: true, codecValid: true, durationMs: encoded.durationMs });
  }
  const backup = 'companion/app/backup/reference-voice-set-20261130';
  fs.mkdirSync(backup, { recursive: true });
  fs.writeFileSync(backup + '/profile-before.json', previousBytes, { flag: 'wx' });
  const profile = { ...previous, revision: previous.revision + 1, voices: entries,
    voice: { id: selected.id, sha256: selected.sha256, label: selected.label },
    activeAuthorization: { type: 'user-requested-style', at: new Date().toISOString(),
      basis: '用户要求全部换掉，并提供视频作为风格参考；新套组与分离人声做粗声学对照，听感待确认' } };
  fs.writeFileSync(dir + '/prepared-profile.json', JSON.stringify(profile, null, 2) + '\n');
  const report = { checkedAt: new Date().toISOString(), previousProfileSha256: hash(previousBytes),
    currentId: selected.id, previousCurrentId: previous.voice.id, retiredVoiceCount: previous.voices.length,
    retiredIds: previous.voices.map(voice => voice.id), newVoices: checks,
    sameOldVoicesReused: false, referenceCloned: false, listeningReview: 'pending', qqMessagesSent: 0 };
  fs.writeFileSync(dir + '/preparation.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
