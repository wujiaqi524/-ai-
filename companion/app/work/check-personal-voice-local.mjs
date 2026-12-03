// Local synthesis only. No transport, incoming history or real member selection.
import fs from 'node:fs/promises';
import { personalVoices, personalVoiceKey } from '../personal-voice.mjs';
import { voiceClient } from '../voice-client.mjs';
import { matchesGeneratedVoice } from '../voice-profile.mjs';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const profileBefore = await fs.readFile('companion/app/voice-profile.json');
const namespace = 'local-voice-proof-' + randomUUID();
const scopes = [{ accountId: namespace, histKey: 'qq:55555' }, { accountId: namespace, histKey: 'qq:66666' }];
const keys = scopes.map(personalVoiceKey), results = [];
try {
  for (const [index, id] of ['library-yujie-20261130', 'spoken-casual-v2-20261130'].entries()) {
    const scope = scopes[index];
    personalVoices.select(scope, id, { expectedRevision: personalVoices.profile(scope).revision });
    const profile = personalVoices.profile(scope);
    const voice = await voiceClient.synthesize('一起聊会儿吧，我在听呢。', { voiceProfile: profile, timeoutMs: 120000 });
    assert.equal(matchesGeneratedVoice(voice, 'speech', personalVoices.profile(scope)), true);
    const audio = await fs.readFile(voice.audio);
    assert.ok(audio.length > 1000 && audio.subarray(0,4).toString() === 'RIFF');
    results.push({ label: profile.voice.label, id, identityMatched: true, audioSha256: digest(audio),
      modelReused: voice.modelReused === true, audio: voice.audio, elapsedMs: voice.workerElapsedMs });
  }
  assert.notEqual(results[0].audioSha256, results[1].audioSha256);
  assert.equal(digest(profileBefore), digest(await fs.readFile('companion/app/voice-profile.json')));
  await fs.writeFile('docs/review-20261129/qq-commands/local-voice-verification.json', JSON.stringify({ checkedAt: new Date().toISOString(),
    realLocalSynthesis: true, personalSelections: results, globalDefaultUnchanged: true, qqSends: 0, subjectiveListeningApproved: false }, null, 2) + '\n');
  console.log(JSON.stringify({ realLocalSynthesis: true, choices: results.map(({label,identityMatched,modelReused,elapsedMs})=>({label,identityMatched,modelReused,elapsedMs})), qqSends: 0 }));
} finally {
  while (voiceClient.status().active) await new Promise(resolve => setTimeout(resolve, 30));
  await voiceClient.close();
  const file = 'companion/app/personal-voices.json';
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  for (const key of keys) delete data.voices[key];
  const temporary = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  await fs.rename(temporary, file);
}
