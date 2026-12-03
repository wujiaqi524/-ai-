import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createVoiceLibrary } from '../../companion/app/voice-library.mjs';
import { matchesReviewedVoice, matchesGeneratedVoice } from '../../companion/app/voice-profile.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const idle = commit => commit();
function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-library-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['voices', 'output', 'references']) fs.mkdirSync(path.join(root, 'voice-engine/breeze', name), { recursive: true });
  const voices = ['cute', 'original'].map(id => {
    const bytes = Buffer.from('BRZV' + id), wav = Buffer.from('RIFFxxxxWAVEfixture-' + id);
    fs.writeFileSync(path.join(root, 'voice-engine/breeze/voices', id + '.breeze'), bytes);
    const sample = 'voice-engine/breeze/output/' + id + '.wav';
    fs.writeFileSync(path.join(root, sample), wav);
    return { id, sha256: hash(bytes), label: id, description: 'fixture', sample, sampleSha256: hash(wav),
      enabled: true, technicalVerified: true, listeningReview: id === 'original' ? 'approved' : 'pending' };
  });
  const profileFile = path.join(root, 'voice-profile.json');
  const profile = { schemaVersion: 2, mode: 'selectable', switchingEnabled: true, revision: 1,
    voice: { id: voices[0].id, sha256: voices[0].sha256 }, voices, activeAuthorization: { type: 'user-requested-style' } };
  const save = p => fs.writeFileSync(profileFile, JSON.stringify(p));
  save(profile);
  return { root, profile, save, profileFile, library: createVoiceLibrary({ root, ...options }) };
}

test('list and sample do not change selection; pending listening is separate from enabled speech', t => {
  const f = fixture(t), before = fs.readFileSync(f.profileFile, 'utf8');
  const list = f.library.list();
  assert.equal(list.currentId, 'cute');
  assert.equal(list.voices[0].listeningReview, 'pending');
  assert.equal(list.voices[0].available, true);
  assert.ok(f.library.sample('original').subarray(0, 4).equals(Buffer.from('RIFF')));
  assert.equal(fs.readFileSync(f.profileFile, 'utf8'), before);
  assert.equal(matchesReviewedVoice(f.profile.voice, 'speech', f.profile), true);
  assert.equal(matchesReviewedVoice(f.profile.voice, 'singing', f.profile), false);
});

test('switch persists atomically, advances revision, and a fresh reader sees the same choice', async t => {
  const f = fixture(t);
  const result = await f.library.select({ id: 'original', expectedRevision: 1 }, idle);
  assert.equal(result.currentId, 'original'); assert.equal(result.revision, 2);
  assert.equal(createVoiceLibrary({ root: f.root }).list().currentId, 'original');
  await assert.rejects(f.library.select({ id: 'cute', expectedRevision: 1 }, idle), /刷新/u);
  assert.equal(f.library.list().currentId, 'original');
  assert.deepEqual(fs.readdirSync(f.root).sort(), ['voice-engine', 'voice-profile.json']);
});

test('busy selection and write failure leave the original configuration intact', async t => {
  const f = fixture(t);
  const before = fs.readFileSync(f.profileFile, 'utf8');
  await assert.rejects(f.library.select({ id: 'original', expectedRevision: 1 }, () => { throw Error('busy'); }), /busy/u);
  const broken = createVoiceLibrary({ root: f.root, writeJson: () => { throw Error('disk full'); } });
  await assert.rejects(broken.select({ id: 'original', expectedRevision: 1 }, idle), /disk full/u);
  assert.equal(fs.readFileSync(f.profileFile, 'utf8'), before);
});

test('unregistered IDs, modified voice/sample, traversal and invalid profile fail closed', async t => {
  const f = fixture(t);
  for (const id of ['../original', 'a/b', '', 'unknown']) {
    assert.throws(() => f.library.sample(id));
    await assert.rejects(f.library.select({ id, expectedRevision: 1 }, idle));
  }
  fs.writeFileSync(path.join(f.root, 'voice-engine/breeze/voices/original.breeze'), 'BRZVchanged');
  assert.equal(f.library.list().voices[1].available, false);
  await assert.rejects(f.library.select({ id: 'original', expectedRevision: 1 }, idle));
  f.profile.voices[1].sample = '../../voice-profile.json'; f.save(f.profile);
  assert.throws(() => f.library.sample('original'));
  f.profile.voices.push(f.profile.voices[0]); f.save(f.profile);
  assert.throws(() => f.library.list());
});

test('old generated identity cannot deliver after switching away and back', async t => {
  const f = fixture(t);
  const voice = { savedVoice: f.profile.voice, selectionRevision: 1, audio: 'fixture.wav' };
  assert.equal(matchesGeneratedVoice(voice, 'speech', f.profile), true);
  const changed = { ...f.profile, revision: 3 };
  assert.equal(matchesGeneratedVoice(voice, 'speech', changed), false);
  let profile = f.profile, sent = 0;
  const result = await deliverManualVoiceReply({ userText: '发句语音', replyText: '好呀。', histKey: 'qq:111111',
    verifySpeech: async () => ({ state: 'matched' }),
    getSettings: () => ({ enabled: true, maxChars: 120, delivery: 'chat', timeoutMs: 1000 }), getProfile: () => profile,
    synthesize: async () => voice,
    encode: async () => { profile = changed; return { file: 'fixture.silk' }; },
    sendVoice: async () => { sent++; } });
  assert.equal(sent, 0); assert.equal(result.state, 'text');
});

test('legacy approved single voice still works and unapproved legacy cannot become enabled', () => {
  const identity = { id: 'a', sha256: 'legacy' }, profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false,
    voice: identity, reviews: { speech: { status: 'approved' } } };
  assert.equal(matchesReviewedVoice(identity, 'speech', profile), true);
  assert.equal(matchesReviewedVoice(identity, 'speech', { ...profile, switchingEnabled: true }), false);
});
