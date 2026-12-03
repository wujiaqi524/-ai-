// Explicit local preflight: bundled public example + generated fixtures only.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createAsrClient, readAsrSettings, ASR_VERSION } from '../companion/app/asr-client.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--output')) {
  throw new Error('Usage: node scripts/check-asr.mjs [--output report.json]');
}
const output = args[1];
const config = await readAsrSettings();
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nimu-asr-preflight-'));
const client = createAsrClient({ config });
const report = { version: ASR_VERSION, checkedAt: new Date().toISOString(),
  source: 'Bundled model test_wavs/zh.wav and generated fixtures; no private recordings',
  qqInputIntegrated: false, qqMessagesSent: 0, realQQFormatsVerified: false, checks: {} };

function wav(seconds, noisy = false) {
  const rate = 16000, count = rate * seconds;
  const b = Buffer.alloc(44 + count * 2);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(count * 2, 40);
  let seed = 123456;
  if (noisy) for (let i = 0; i < count; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    b.writeInt16LE(Math.round(((seed / 4294967296) * 2 - 1) * 3000), 44 + i * 2);
  }
  return b;
}
async function expectCode(name, file, code, target = client) {
  await assert.rejects(target.transcribe(file), { code });
  report.checks[name] = { passed: true, code };
}
try {
  const sample = path.join(config.toolRoot, 'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/test_wavs/zh.wav');
  for (const name of ['coldPublicSample', 'warmPublicSample']) {
    const result = await client.transcribe(sample);
    assert.equal(result.status, 'transcribed');
    assert.equal(result.hasMoreAudio, false);
    assert.match(result.text, /9/); assert.match(result.text, /5/);
    assert(result.text.includes('\u65f6\u95f4'));
    report.checks[name] = { passed: true, ...result };
  }
  assert.equal(client.status().starts, 1);
  report.loadMs = client.status().loadMs;
  report.checks.warmWorkerReused = { passed: true, starts: 1 };
  for (const [name, seconds, noisy] of [['silence', 1, false], ['noise', 1, true], ['overDuration', 61, false], ['short', 0.1, false]]) {
    const file = path.join(temp, name + '.wav');
    await fs.writeFile(file, wav(seconds, noisy));
    if (name === 'overDuration') await expectCode(name, file, 'audio-too-long');
    else if (name === 'short') await expectCode(name, file, 'audio-too-short');
    else {
      const result = await client.transcribe(file);
      if (name === 'silence') assert.equal(result.status, 'no-speech');
      if (name === 'noise') { assert.equal(result.status, 'unintelligible'); assert.equal(result.text, ''); }
      report.checks[name] = { passed: true, status: result.status, text: result.text,
        duration: result.duration, inputQuality: result.inputQuality,
        note: name === 'noise' ? 'One deterministic generated noise clip rejected by narrow signal-quality guard; not a general VAD or accuracy benchmark' : undefined };
    }
  }
  const invalid = path.join(temp, 'invalid.wav'); await fs.writeFile(invalid, 'invalid audio');
  await expectCode('badFormat', invalid, 'decode-failed');
  const tooLarge = path.join(temp, 'large.wav');
  const handle = await fs.open(tooLarge, 'w'); await handle.truncate(15 * 1024 * 1024 + 1); await handle.close();
  await expectCode('overBytes', tooLarge, 'audio-too-large');
  report.runtime = client.status();
  // A changed pinned artifact must fail before importing/loading the model.
  const manifestPath = path.resolve('companion/app/asr-tool-manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.files['server.py'] = '0'.repeat(64);
  const badManifest = path.join(temp, 'bad-manifest.json');
  await fs.writeFile(badManifest, JSON.stringify(manifest));
  const badClient = createAsrClient({ config, manifestPath: badManifest });
  try { await expectCode('changedToolRejected', sample, 'integrity-mismatch', badClient); }
  finally { await badClient.close(); }
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failureCode = error.code || error.name;
  process.exitCode = 1;
} finally {
  await client.close();
  await fs.rm(temp, { recursive: true, force: true });
  if (output) {
    await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true });
    await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify(report, null, 2));
}
