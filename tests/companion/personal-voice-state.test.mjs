import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPersonalVoices, readPersonalVoiceProfile } from '../../companion/app/personal-voice.mjs';
import { voiceRuntimeStatus, voiceCapabilityContext, deliverManualVoiceReply, VOICE_EXPRESSION_POLICY } from '../../companion/app/reply-voice.mjs';
import { buildRuntimeContext } from '../../companion/app/runtime-context.mjs';
import { createQqCommands } from '../../companion/app/qq-commands.mjs';

const owner = { accountId: 'fixture-bot', histKey: 'qq:111111' };
const friend = { accountId: 'fixture-bot', histKey: 'qq:222222' };
const settings = { enabled: true, delivery: 'chat', maxChars: 120, timeoutMs: 1000 };

// Exercise the actual personal-selection store without creating, deleting or
// changing any file. Only this in-memory filesystem is passed to the store.
function fixture() {
  const files = new Map(), bytes = new Map(['voice-a', 'voice-b'].map(id => [id, Buffer.from('BRZVfixture-' + id)]));
  const voices = [...bytes].map(([id, data]) => ({ id, label: id === 'voice-a' ? '少女' : '清糯',
    sha256: createHash('sha256').update(data).digest('hex'), enabled: true, technicalVerified: true }));
  const global = { schemaVersion: 2, mode: 'selectable', switchingEnabled: true, revision: 12,
    activeAuthorization: { type: 'user-requested-style' }, voice: { ...voices[0] }, voices };
  const absent = () => Object.assign(Error('Fixture file absent'), { code: 'ENOENT' });
  const io = {
    readFileSync(file) { if (!files.has(file)) throw absent(); return files.get(file); },
    writeFileSync(file, value, options) { assert.equal(options.flag, 'wx'); assert(!files.has(file)); files.set(file, value); },
    renameSync(from, to) { assert(files.has(from)); files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(file) { assert(!files.has(file), 'successful atomic writes leave no temporary entry'); throw absent(); },
  };
  const personal = createPersonalVoices({ file: 'memory-selection', io, getProfile: () => structuredClone(global) });
  const select = (scope, id) => personal.select(scope, id, { expectedRevision: personal.profile(scope).revision });
  const status = profile => voiceRuntimeStatus({ profile, settings, recognition: { available: true },
    engineFiles: { ready: true }, readVoiceBytes: id => bytes.get(id) });
  return { global, personal, select, status, bytes };
}

function delivery(f, overrides = {}) {
  return deliverManualVoiceReply({ histKey: owner.histKey, userText: '发语音', replyText: '我在呢。', requested: true,
    getSettings: () => settings, getProfile: () => f.personal.profile(owner),
    synthesize: async (_text, options) => {
      await options.beforeStart(options.signal);
      return { savedVoice: { ...options.voiceProfile.voice }, selectionRevision: options.voiceProfile.revision,
        jobId: 'fixture-job', audio: 'not-opened.wav' };
    }, verifySpeech: async () => ({ state: 'matched' }),
    encode: async () => ({ file: 'not-created.silk', durationMs: 1000 }),
    sendVoice: async () => ({ ok: true, state: 'sent', messageId: 123 }), ...overrides });
}

test('personal readback errors and invalid scopes cannot fall back to a global voice', () => {
  let calls = 0;
  const unavailable = () => { calls++; throw Error('Settings unavailable'); };
  assert.equal(readPersonalVoiceProfile(owner, unavailable), null); assert.equal(calls, 1);
  assert.equal(readPersonalVoiceProfile({ accountId: {}, histKey: owner.histKey }, unavailable), null);
  assert.equal(calls, 1);
});

test('explicitly pinning the default survives global changes without affecting a friend or another bot', () => {
  const f = fixture(); f.select(owner, 'voice-a');
  f.global.voice = { ...f.global.voices[1] }; f.global.revision++;
  assert.equal(f.personal.profile(owner).voice.id, 'voice-a');
  assert.equal(f.personal.profile(friend).voice.id, 'voice-b');
  assert.equal(f.personal.profile({ ...owner, accountId: 'other-bot' }).voice.id, 'voice-b');
});

test('personal capability uses the selected file even when the global default is unavailable', () => {
  const f = fixture(); f.select(owner, 'voice-b'); f.global.voices[0].technicalVerified = false;
  const profile = readPersonalVoiceProfile(owner, f.personal.profile), status = f.status(profile);
  assert.equal(status.voiceId, 'voice-b'); assert.equal(status.voiceLabel, '清糯');
  assert.equal(status.speech.identityVerified, true); assert.equal(status.speech.canAttempt, true);
  assert.equal(f.status(f.global).speech.canAttempt, false);
  const context = voiceCapabilityContext(owner.histKey, '发语音', { profile, settings,
    engineReady: status.speech.engineFiles.ready, identityVerified: status.speech.identityVerified, recognitionAvailable: true });
  assert(context.includes(VOICE_EXPRESSION_POLICY)); assert(!context.includes('当前不能发送QQ语音'));
});

test('a corrupt selected file or missing personal profile is not reported as usable', () => {
  const f = fixture(); f.select(owner, 'voice-b'); f.bytes.set('voice-b', Buffer.from('bad file'));
  const profile = f.personal.profile(owner), status = f.status(profile);
  assert.equal(status.speech.identityVerified, false); assert.equal(status.speech.canAttempt, false);
  const context = voiceCapabilityContext(owner.histKey, '发语音', { profile, settings,
    engineReady: true, identityVerified: false, recognitionAvailable: true });
  assert(context.includes('当前不能发送QQ语音')); assert(!context.includes(VOICE_EXPRESSION_POLICY));
  const missing = f.status(null);
  assert.equal(missing.voiceId, null); assert.equal(missing.voiceLabel, null); assert.equal(missing.speech.canAttempt, false);
});

test('confirmed receipt keeps actual synthesis identity even if selection changes while the send completes', async () => {
  const f = fixture(); f.select(owner, 'voice-a'); const selected = f.personal.profile(owner);
  const result = await delivery(f, { sendVoice: async () => {
    f.select(owner, 'voice-b'); return { ok: true, state: 'sent', messageId: 123 };
  } });
  assert.equal(result.state, 'sent'); assert.equal(result.receipt.voice.id, 'voice-a');
  assert.equal(result.receipt.voice.sha256, selected.voice.sha256); assert.equal(result.receipt.voice.revision, selected.revision);
  assert.equal(result.receipt.voice.label, '少女'); assert(Object.isFrozen(result.receipt.voice));
  const state = buildRuntimeContext({ scope: owner, voiceProfile: { scope: owner, value: f.personal.profile(owner) },
    deliveries: [{ scope: owner, value: result.receipt }] });
  assert.equal(state.voice.id, 'voice-b'); assert.equal(state.lastDelivery.voice.id, 'voice-a');
  assert.equal(state.lastDelivery.playback, 'unknown');
});

test('a different friend selecting a voice while queued does not cancel this user selection', async () => {
  const f = fixture(); f.select(owner, 'voice-a');
  const result = await delivery(f, { synthesize: async (_text, options) => {
    f.select(friend, 'voice-b'); await options.beforeStart(options.signal);
    return { savedVoice: options.voiceProfile.voice, selectionRevision: options.voiceProfile.revision, jobId: 'fixture-job' };
  } });
  assert.equal(result.state, 'sent'); assert.equal(result.receipt.voice.id, 'voice-a');
});

test('own selection changing while queued prevents sending stale audio', async () => {
  const f = fixture(); let sends = 0;
  const result = await delivery(f, { synthesize: async (_text, options) => {
    f.select(owner, 'voice-b'); await options.beforeStart(options.signal); throw Error('Must not generate');
  }, sendVoice: async () => { sends++; } });
  assert.equal(result.state, 'text'); assert.equal(sends, 0); assert.equal(result.receipt, undefined);
});

test('changing voice during task persistence is checked again immediately before sending', async () => {
  const f = fixture(); let sends = 0;
  const result = await delivery(f, { onSending: async () => { f.select(owner, 'voice-b'); },
    sendVoice: async () => { sends++; } });
  assert.equal(result.state, 'text'); assert.equal(result.reason, 'voice-awaiting-review');
  assert.equal(sends, 0); assert.equal(result.receipt, undefined);
});

test('disabling voice during task persistence prevents sending', async () => {
  const f = fixture(); let enabled = true, sends = 0;
  const result = await delivery(f, { getSettings: () => ({ ...settings, enabled }),
    onSending: async () => { enabled = false; }, sendVoice: async () => { sends++; } });
  assert.equal(result.reason, 'disabled'); assert.equal(sends, 0);
});

test('a different generated identity cannot pass merely because it became the current selection', async () => {
  const f = fixture(); let sends = 0;
  const result = await delivery(f, { synthesize: async () => {
    f.select(owner, 'voice-b'); const changed = f.personal.profile(owner);
    return { savedVoice: changed.voice, selectionRevision: changed.revision };
  }, sendVoice: async () => { sends++; } });
  assert.equal(result.state, 'text'); assert.equal(sends, 0);
});

test('failed or unknown sends do not acquire a fabricated confirmed voice receipt', async () => {
  for (const response of [{ ok: false, state: 'failed' }, { ok: false, state: 'unconfirmed' }, { ok: true }]) {
    const f = fixture(); const result = await delivery(f, { sendVoice: async () => response });
    assert.notEqual(result.state, 'sent'); assert.equal(result.receipt, undefined);
  }
});

test('unreadable selection fails safely without starting synthesis', async () => {
  const f = fixture(); let started = false;
  const result = await delivery(f, { getProfile: () => { throw Error('Unreadable'); },
    synthesize: async () => { started = true; } });
  assert.equal(result.state, 'text'); assert.equal(result.reason, 'voice-profile-unavailable'); assert.equal(started, false);
});

test('content-check rejection retains a finite diagnostic reason and never sends unverified audio', async () => {
  const f = fixture(); let sent = false;
  const result = await delivery(f, { verifySpeech: async () => ({ state: 'rejected', reason: 'suspected-tail-loss', text: 'PRIVATE_CANARY' }),
    sendVoice: async () => { sent = true; } });
  assert.equal(result.state, 'text'); assert.equal(result.failure.code, 'voice-content-unconfirmed');
  assert.deepEqual(result.contentCheck, { state: 'rejected', reason: 'suspected-tail-loss' });
  assert.equal(sent, false); assert(!JSON.stringify(result).includes('PRIVATE_CANARY'));
});

test('QQ status command asks about the personal voice instead of the global default', async () => {
  const f = fixture(); f.select(owner, 'voice-b'); let checked;
  const commands = createQqCommands({ personalVoices: f.personal,
    library: { list: () => ({ voices: f.global.voices.map(voice => ({ ...voice, available: true })) }) },
    modes: { get: () => ({ ready: true, mode: 'voice' }) }, runtimeStatus: options => {
      checked = options.profile.voice.id; return { enabled: true, speech: { identityVerified: true, engineFiles: { ready: true } }, queue: {} };
    } });
  const result = await commands.run({ kind: 'status' }, { scope: owner, allowed: () => true });
  assert.equal(checked, 'voice-b'); assert.match(result.text, /当前音色：清糯/); assert.match(result.text, /语音输出：可尝试/);
});
