// Local ASR consistency evidence, not proof of pronunciation or listening quality.
import { qqAudioInput } from './qq-audio.mjs';
import { withDeadline } from './deadline.mjs';
export const VOICE_CONTENT_VERSION = 'voice-content-20261203a';
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function distance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const current = [i + 1];
    for (let j = 0; j < b.length; j++) current.push(Math.min(current[j] + 1, previous[j + 1] + 1, previous[j] + Number(a[i] !== b[j])));
    previous = current;
  }
  return previous[b.length];
}
export function compareSpeechText(expectedText, transcript) {
  const result = (state, reason, expectedChars = 0, observedChars = 0) => ({ version: VOICE_CONTENT_VERSION, state, reason, expectedChars, observedChars });
  if (typeof expectedText !== 'string' || expectedText.length > 600 || !expectedText.trim()) return result('unconfirmed', 'invalid-expected-text');
  const expected = [...normalize(expectedText)], n = expected.length;
  if (!n || transcript?.status !== 'transcribed' || transcript.inputQuality !== 'not-assessed'
      || typeof transcript.text !== 'string' || transcript.text.length > 16000) return result('unconfirmed', 'recognition-unconfirmed', n);
  const observedString = normalize(transcript.text), observed = [...observedString], m = observed.length;
  if (!m || m > n * 3 + 40) return result('unconfirmed', 'text-differs', n, m);
  const expectedString = expected.join('');
  // Reject an added adjacent phrase repetition; never delete it from the audio.
  // Repetitions explicitly present in the original sentence remain valid.
  for (const match of observedString.matchAll(/([\p{L}\p{N}]{2,12})\1/gu)) {
    if (expectedString.includes(match[1]) && !expectedString.includes(match[0]) && m >= n + 2)
      return result('rejected', 'suspected-extra-repetition', n, m);
  }
  if (n >= 12 && m >= 4 && n - m >= 3 && distance(expected.slice(0, m), observed) <= Math.floor(m * .1))
    return result('rejected', 'suspected-tail-loss', n, m);
  const budget = Math.max(1, Math.floor(n * .12));
  const tail = Math.min(6, n, m), tailBudget = Math.floor(tail * .25);
  if (distance(expected, observed) > budget || distance(expected.slice(-tail), observed.slice(-tail)) > tailBudget)
    return result('unconfirmed', 'text-differs', n, m);
  return result('matched', 'local-transcript-consistent', n, m);
}

export async function verifyGeneratedSpeech(record, expectedText, { signal, timeoutMs = 15000,
  recognize = (file, options) => qqAudioInput.checkOutput(file, options) } = {}) {
  const started = Date.now();
  try {
    if (typeof record?.audio !== 'string' || !record.audio) throw Error('Audio unavailable');
    return await withDeadline(async checkSignal => {
      const transcript = await recognize(record.audio, { signal: checkSignal, timeoutMs });
      checkSignal.throwIfAborted();
      return { ...compareSpeechText(expectedText, transcript), elapsedMs: Date.now() - started };
    }, { signal, timeout: timeoutMs, message: 'Voice content check timed out' });
  } catch (error) {
    // Cancellation remains cancellation. Provider text/errors are never returned.
    signal?.throwIfAborted();
    return { version: VOICE_CONTENT_VERSION, state: 'unconfirmed',
      reason: error?.name === 'TimeoutError' ? 'check-timeout' : 'recognition-unavailable', elapsedMs: Date.now() - started };
  }
}
