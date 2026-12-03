import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSpeechText, verifyGeneratedSpeech, VOICE_CONTENT_VERSION } from '../../companion/app/voice-content-check.mjs';
import { deliverManualVoiceReply } from '../../companion/app/reply-voice.mjs';
const transcript = text => ({ status: 'transcribed', inputQuality: 'not-assessed', text });
const expected = '这个办法能用，先把文件保存好，再继续下一步。';
test('matching tolerates punctuation, width, case and a minor final-particle recognition difference', () => {
  for (const [text, spoken] of [[expected, '这个办法能用先把文件保存好再继续下一步'],
    ['好耶，终于弄好了！这次可以放心休息啦。', '好耶，终于弄好啦，这次可以放心休息啦。'],
    ['OK，先保存Ａ。', 'ok先保存a'], ['慢慢说，别着急。', '慢慢说别着急']]) {
    const r = compareSpeechText(text, transcript(spoken)); assert.equal(r.state, 'matched', spoken);
    assert.equal(r.version, VOICE_CONTENT_VERSION); assert.equal('text' in r, false);
  }
});
test('clear prefix-only audio and added phrase repetition cannot pass', () => {
  assert.equal(compareSpeechText(expected, transcript('这个办法能用，先把文件保存好')).reason, 'suspected-tail-loss');
  assert.equal(compareSpeechText(expected, transcript('这个办法能用，先把文件先把文件保存好，再继续下一步')).reason, 'suspected-extra-repetition');
  assert.equal(compareSpeechText('慢慢说，慢慢说，我在听。', transcript('慢慢说慢慢说我在听')).state, 'matched');
});
test('unrelated, failed, noisy, missing-tail and oversized transcripts stay unconfirmed', () => {
  for (const value of [transcript('今天天气很好'), transcript('这个办法能用，先把文件保存好，再继续'),
    { status: 'failed', text: expected }, { ...transcript(expected), inputQuality: 'noise-like' },
    transcript(''), transcript('字'.repeat(16001))]) assert.notEqual(compareSpeechText(expected, value).state, 'matched');
  assert.equal(compareSpeechText('', transcript('')).state, 'unconfirmed');
});
test('verifier reads actual audio and returns only bounded consistency evidence', async () => {
  const r = await verifyGeneratedSpeech({ audio: 'synthetic.wav', text: 'provider metadata is not evidence' }, expected,
    { recognize: async (file, options) => { assert.equal(file, 'synthetic.wav'); assert.ok(options.signal); return transcript(expected); } });
  assert.equal(r.state, 'matched'); assert.doesNotMatch(JSON.stringify(r), /synthetic|provider|这个/u);
});
test('unavailable and timed-out checks cannot report matched or leak provider errors', async () => {
  const r = await verifyGeneratedSpeech({ audio: 'private.wav' }, expected, { recognize: async () => { throw Error('PRIVATE_TOKEN'); } });
  assert.equal(r.state, 'unconfirmed'); assert.doesNotMatch(JSON.stringify(r), /PRIVATE|private/u);
  const late = await verifyGeneratedSpeech({ audio: 'fixture.wav' }, expected,
    { timeoutMs: 10, recognize: async () => { await new Promise(r => setTimeout(r, 35)); return transcript(expected); } });
  assert.equal(late.reason, 'check-timeout');
});
test('cancellation propagates to recognition instead of becoming usable audio', async () => {
  const controller = new AbortController(); let entered, activeSignal; const ready = new Promise(r => { entered = r; });
  const result = verifyGeneratedSpeech({ audio: 'fixture.wav' }, expected, { signal: controller.signal,
    recognize: async (_file, { signal }) => { activeSignal = signal; entered(); return new Promise(() => {}); } });
  await ready; controller.abort(); await assert.rejects(result, { name: 'AbortError' }); assert.equal(activeSignal.aborted, true);
});
const identity = { id: 'fixture', sha256: 'synthetic' };
const profile = { schemaVersion: 1, mode: 'single', switchingEnabled: false, voice: identity, reviews: { speech: { status: 'approved' } } };
const options = extra => ({ requested: true, histKey: 'qq:111111', replyText: expected,
  getSettings: () => ({ enabled: true, maxChars: 120, delivery: 'chat', timeoutMs: 1000 }), getProfile: () => profile,
  synthesize: async () => ({ savedVoice: identity, audio: 'fixture.wav' }), verifySpeech: async () => ({ state: 'matched' }),
  encode: async () => ({}), sendVoice: async () => ({ ok: true, messageId: 1 }), ...extra });
test('unconfirmed or rejected checks prevent encoding and sending without regeneration', async () => {
  for (const state of ['rejected', 'unconfirmed', undefined]) {
    let encoded = 0, sends = 0, generations = 0;
    const r = await deliverManualVoiceReply(options({ synthesize: async () => { generations++; return { savedVoice: identity, audio: 'fixture.wav' }; },
      verifySpeech: async () => ({ state }), encode: async () => { encoded++; }, sendVoice: async () => { sends++; } }));
    assert.equal(r.state, 'text'); assert.equal(r.failure.code, 'voice-content-unconfirmed');
    assert.equal(generations, 1); assert.equal(encoded, 0); assert.equal(sends, 0);
  }
});
test('matched check preserves ordering, sanitized receipt and one attempt on unknown delivery', async () => {
  const calls = [];
  const r = await deliverManualVoiceReply(options({ verifySpeech: async (_voice, text) => { calls.push('verify'); assert.equal(text, expected); return { state: 'matched', PRIVATE: 'secret' }; },
    encode: async () => { calls.push('encode'); return { durationMs: 1000 }; }, sendVoice: async () => { calls.push('send'); return { ok: true, messageId: 7 }; } }));
  assert.deepEqual(calls, ['verify', 'encode', 'send']); assert.equal(r.receipt.contentCheck.state, 'matched');
  assert.equal(r.receipt.contentCheck.listeningQualityVerified, false); assert.equal(r.receipt.spokenText, expected);
  assert.ok(Number.isFinite(r.receipt.latency.verificationMs)); assert.doesNotMatch(JSON.stringify(r), /secret|PRIVATE/u);
  let sends = 0; const unknown = await deliverManualVoiceReply(options({ sendVoice: async () => { sends++; return { state: 'unconfirmed' }; } }));
  assert.equal(unknown.state, 'unconfirmed'); assert.equal(sends, 1);
});
test('mode change, voice change and disable during checking prevent encoding and delivery', async () => {
  for (const change of ['mode', 'voice', 'disabled']) {
    let current = true, selected = profile, enabled = true, encoded = 0;
    const r = await deliverManualVoiceReply(options({ isModeCurrent: () => current, getProfile: () => selected,
      getSettings: () => ({ enabled, maxChars: 120, delivery: 'chat', timeoutMs: 1000 }),
      verifySpeech: async () => { if (change === 'mode') current = false; if (change === 'voice') selected = { ...profile, voice: { ...identity, id: 'other' } }; if (change === 'disabled') enabled = false; return { state: 'matched' }; },
      encode: async () => { encoded++; }, sendVoice: async () => { throw Error('must not send'); } }));
    assert.equal(r.state, change === 'mode' ? 'superseded' : 'text'); assert.equal(encoded, 0);
  }
});
test('expired total voice deadline rejects a late matched check without encoding it', async () => {
  let encoded = 0;
  const r = await deliverManualVoiceReply(options({ getSettings: () => ({ enabled: true, maxChars: 120, delivery: 'chat', timeoutMs: 10 }),
    verifySpeech: async () => { await new Promise(r => setTimeout(r, 40)); return { state: 'matched' }; }, encode: async () => { encoded++; } }));
  assert.equal(r.state, 'text'); await new Promise(r => setTimeout(r, 60)); assert.equal(encoded, 0);
});
