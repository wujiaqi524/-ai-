// User authorized inspecting their failed test. Reuse only their latest voice,
// local ASR and one neutral local TTS sample; never send or persist private text.
import fs from 'node:fs/promises';
import path from 'node:path';
import { userRegistry } from '../user-registry.mjs';
import { fetchQqAudio, normalizeQqAudio } from '../qq-audio.mjs';
import { createAsrClient } from '../asr-client.mjs';
import { voiceClient } from '../voice-client.mjs';
import { encodeVoiceForQq } from '../reply-voice.mjs';

const dir = path.resolve('docs/review-20261129/voice-live-fix');
const report = { checkedAt: new Date().toISOString(), realQQMessagesSent: 0, privateTextStored: false };
const save = async () => fs.writeFile(path.join(dir, 'local-real-pipeline.json'), JSON.stringify(report, null, 2) + '\n');
async function api(route, body = {}) {
  const r = await fetch('http://127.0.0.1:3081/self/api/' + route, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const data = await r.json(); if (!r.ok || !data.ok) throw Error('Local status API unavailable'); return data.value;
}
const owner = userRegistry.read().owner;
const rows = (await api('chat-history', { agentId: 'qq:' + owner })).messages;
const message = rows.findLast(m => m.role === 'user' && m.audio?.sources?.length);
if (!message) throw Error('No authorized recent voice message');
const account = (await api('qq-get')).accounts.find(a => a.id === message.qqAccountId && a.enabled);
if (!account) throw Error('Bound account unavailable');
let temp; const asr = createAsrClient();
try {
  const started = Date.now();
  const bytes = await fetchQqAudio(message.audio.sources[0], account, { signal: AbortSignal.timeout(10000) });
  const normalized = await normalizeQqAudio(bytes);
  temp = await fs.mkdtemp(path.resolve('companion/app/work/live-asr-fix-'));
  const file = path.join(temp, 'input.audio'); await fs.writeFile(file, normalized.bytes);
  const result = await asr.transcribe(file, { timeoutMs: 45000 });
  report.recognition = { fetched: true, decoded: true, status: result.status, recognizedChars: result.text.length,
    durationSeconds: result.duration, elapsedMs: Date.now() - started, accuracyUserReviewPending: true };
  await save(); console.log(JSON.stringify({ recognition: report.recognition }));
} catch (error) {
  report.recognition = { failed: true, code: error.code ?? error.name }; await save(); console.log(JSON.stringify({ recognition: report.recognition }));
} finally {
  await asr.close();
  if (temp) {
    const base = path.resolve('companion/app/work'), relative = path.relative(base, temp);
    if (relative.startsWith('live-asr-fix-') && !relative.includes('..')) await fs.rm(temp, { recursive: true });
  }
}
try {
  console.log('Starting neutral local speech sample; no platform send.');
  const started = Date.now();
  const voice = await voiceClient.synthesize('嗯，我在呢。', { delivery: 'chat', timeoutMs: 120000 });
  const encoded = await encodeVoiceForQq(voice);
  report.speech = { generated: true, codecValid: true, elapsedMs: Date.now() - started, durationMs: encoded.durationMs,
    wav: path.relative(process.cwd(), voice.audio), silk: path.relative(process.cwd(), encoded.file),
    listeningReviewPending: true };
} catch (error) { report.speech = { failed: true, code: error.code ?? error.name, message: String(error.message).slice(0, 250) }; }
await save(); console.log(JSON.stringify({ speech: report.speech }));
process.exitCode = report.recognition?.status === 'transcribed' && report.speech?.codecValid ? 0 : 1;
