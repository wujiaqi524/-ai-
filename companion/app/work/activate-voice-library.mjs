// Run only after idle guard and DSH stop; preserves the old single-voice profile.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createVoiceLibrary } from '../voice-library.mjs';
const prepared = 'docs/review-20261129/voice-switch/prepared-profile.json';
const target = 'companion/app/voice-profile.json';
const before = JSON.parse(fs.readFileSync(target, 'utf8'));
assert.equal(before.schemaVersion, 1, 'Migration is already applied or profile changed');
const library = createVoiceLibrary({ profileFile: prepared }).list();
assert.equal(library.currentId, 'cute-soft-20261130');
assert.equal(library.voices.length, 3);
assert.equal(library.voices.every(voice => voice.available && voice.previewAvailable), true);
const temp = target + '.' + randomUUID() + '.tmp';
try {
  fs.writeFileSync(temp, fs.readFileSync(prepared), { flag: 'wx' });
  fs.renameSync(temp, target);
} finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
assert.equal(createVoiceLibrary().list().currentId, 'cute-soft-20261130');
console.log(JSON.stringify({ migrated: true, voices: 3, currentId: library.currentId, auditionAccepted: false }));
