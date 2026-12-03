// Actual local codec -> ASR -> history pipeline; transport is an offline fixture.
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createQqAudioInput } from '../companion/app/qq-audio.mjs';
import { createAsrClient, readAsrSettings } from '../companion/app/asr-client.mjs';
import { createTurnBudget } from '../companion/app/turn-budget.mjs';
import { createQqMessageHistory } from '../companion/app/qq-message-history.mjs';
import { buildDialogueContext } from '../companion/app/dialogue-context.mjs';

const require = createRequire(new URL('../companion/dsh-home/profiles/web/node_modules/dsh-self/package.json', import.meta.url));
const codec = require('silk-wasm');
const config = await readAsrSettings();
const sample = path.join(config.toolRoot, 'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/test_wavs/zh.wav');
const asr = createAsrClient();
const report = { checkedAt: new Date().toISOString(), source: 'Public bundled WAV encoded to Tencent SILK locally',
  transport: 'mock bound-account get_record response; no QQ API calls', actualQQEventVerified: false, qqMessagesSent: 0, checks: {} };
// Create input with the production fetch/parse function and a fixture HTTP layer.
const { fetchQqAudio } = await import('../companion/app/qq-audio.mjs');
let data, calls = 0;
const pipeline = createQqAudioInput({ asr, fetchAudio: (record, account, options) => fetchQqAudio(record, account, {
  ...options, fetchFn: async (url, init) => {
    calls++; assert.equal(url, 'http://fixture.invalid/get_record');
    assert.equal(JSON.parse(init.body).out_format, '');
    return new Response(JSON.stringify({ retcode: 0, status: 'ok', data: { base64: data.toString('base64') } }));
  },
}) });
try {
  const encoded = await codec.encode(await fs.readFile(sample), 0);
  data = Buffer.from(encoded.data);
  if (data[0] !== 2) data = Buffer.concat([Buffer.from([2]), data]);
  assert(codec.isSilk(data));
  const start = Date.now();
  const parts = await pipeline.prepare('qq:fixture', { records: [{ file: 'public-fixture.amr' }],
    account: { id: 'fixture', apiBase: 'http://fixture.invalid' }, budget: createTurnBudget() });
  assert.equal(parts[0].status, 'transcribed'); assert.equal(parts[0].format, 'silk-to-wav');
  assert.match(parts[0].text, /9/); assert.match(parts[0].text, /5/);
  const histories = new Map();
  const history = createQqMessageHistory({ histories, persist: () => {}, trimHistory: x => x });
  const record = history.receive('qq:fixture', { text: '[语音]', records: [{ file: 'public-fixture.amr' }], messageId: 1 }, 'fixture');
  history.updateAudio(record, parts);
  assert(buildDialogueContext(histories.get('qq:fixture')).messages[0].content.includes(parts[0].text));
  assert.equal(record.message.content, '[语音]');
  report.checks.tencentSilkToContext = { passed: true, duration: parts[0].duration, transcript: parts[0].text,
    elapsedMs: Date.now() - start, format: parts[0].format, retrievalCalls: calls, originalInputPreserved: true };
  report.runtime = asr.status(); report.passed = true;
} catch (error) { report.passed = false; report.failureCode = error.code || error.name; process.exitCode = 1; }
finally {
  await pipeline.close();
  const output = process.argv[2];
  if (output) { await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true }); await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n'); }
  console.log(JSON.stringify(report, null, 2));
}
