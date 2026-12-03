// Inspect only synthetic samples explicitly placed in a diagnostic directory.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createAsrClient } from '../companion/app/asr-client.mjs';
import { encodeVoiceSample } from '../companion/app/reply-voice.mjs';
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const directory = path.resolve(process.argv[2] ?? 'docs/review-20261202/voice-integrity-matrix');
if (!directory.startsWith(root + path.sep)) throw Error('Diagnostic directory outside workspace');
const codec = createRequire(new URL('../companion/dsh-home/profiles/web/node_modules/dsh-self/package.json', import.meta.url))('silk-wasm');
const normalize = value => value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
function wavFromPcm(pcm, rate) {
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(pcm.length + 36, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
const asr = createAsrClient(), results = [];
try {
  const folders = fs.readdirSync(directory, { withFileTypes: true }).filter(row => row.isDirectory()).map(row => path.join(directory, row.name));
  for (const folder of folders) {
    const metadata = path.join(folder, 'sample.json');
    if (!fs.existsSync(metadata)) continue;
    const record = JSON.parse(fs.readFileSync(metadata, 'utf8'));
    if (record.diagnosticOnly !== true || record.qqSent !== false || path.resolve(record.audio) !== path.join(folder, 'sample.wav')) throw Error('Only isolated synthetic diagnostic samples are allowed');
    const encoded = await encodeVoiceSample(fs.readFileSync(record.audio));
    fs.writeFileSync(path.join(folder, 'encoded.silk'), encoded.silk);
    const decoded = await codec.decode(encoded.silk, 24000);
    const decodedFile = path.join(folder, 'decoded.wav');
    fs.writeFileSync(decodedFile, wavFromPcm(Buffer.from(decoded.data), 24000));
    const original = await asr.transcribe(record.audio, { timeoutMs: 45000 });
    const transported = await asr.transcribe(decodedFile, { timeoutMs: 45000 });
    const expected = normalize(record.text), heard = normalize(original.text), received = normalize(transported.text);
    const result = { voice: record.savedVoice.id, text: record.text, recognizedOriginal: original.text,
      recognizedDecoded: transported.text, expectedChars: expected.length, seconds: record.durationSeconds,
      sourceDurationMs: encoded.sourceDurationMs, encodedDurationMs: encoded.durationMs, decodedDurationMs: decoded.duration,
      originalExactMatch: expected === heard, decodedExactMatch: expected === received,
      sourceMatchesDecoded: heard === received, originalTailMatches: heard.endsWith(expected.slice(-8)),
      decodedTailMatches: received.endsWith(expected.slice(-8)), subjectiveAccepted: false, qqSent: false };
    results.push(result);
    console.log(JSON.stringify({ voice: result.voice, seconds: result.seconds, originalExactMatch: result.originalExactMatch,
      decodedExactMatch: result.decodedExactMatch, originalTailMatches: result.originalTailMatches, decodedTailMatches: result.decodedTailMatches }));
  }
} finally {
  await asr.close();
  fs.writeFileSync(path.join(directory, 'audio-report.json'), JSON.stringify({ results, subjectiveAccepted: false, qqSent: false }, null, 2) + '\n');
}
