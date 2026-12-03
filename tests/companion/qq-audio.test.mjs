import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { qqRecords, fetchQqAudio, normalizeQqAudio, createQqAudioInput, audioTurnText } from '../../companion/app/qq-audio.mjs';
import { createTurnBudget } from '../../companion/app/turn-budget.mjs';
import { createQqMessageHistory } from '../../companion/app/qq-message-history.mjs';
import { buildDialogueContext } from '../../companion/app/dialogue-context.mjs';
import { parseOnebotEvent } from '../../companion/dsh-home/profiles/web/node_modules/dsh-self/lib/qq.js';

const account = { id: 'fixture', apiBase: 'http://127.0.0.1:3000', accessToken: 'fixture-token' };
const json = data => new Response(JSON.stringify({ retcode: 0, status: 'ok', data }));
const sample = { status: 'transcribed', text: '周六下午见', duration: 1, segments: [{ text: '周六下午见', start: 0, end: 1, language: 'zh', audioEvent: 'Speech' }], engine: 'fixture' };
const fixtureAsr = run => ({ transcribe: run, status: () => ({ completed: 0 }), close: async () => {} });
const task = extras => ({ records: [{ file: 'fixture.amr' }], account, budget: createTurnBudget(), ...extras });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test('output checks reuse local ASR without creating an incoming attachment or user completion', async () => {
  let calls = 0;
  const input = createQqAudioInput({ enabled: () => true, asr: fixtureAsr(async (file, options) => {
    calls++; assert.equal(file, 'synthetic.wav'); assert.ok(options.signal); return sample;
  }), fetchAudio: () => { throw Error('Output checks must not fetch QQ recordings'); } });
  assert.equal((await input.checkOutput('synthetic.wav')).text, sample.text);
  assert.equal(calls, 1); assert.equal(input.status().completed, 0);
  assert.deepEqual(input.status().outputChecks, { active: 0, completed: 1 });
});
test('output check is counted as active and cannot queue another check ahead of incoming audio', async () => {
  let release, entered; const ready = new Promise(r => { entered = r; });
  const input = createQqAudioInput({ enabled: () => true, asr: fixtureAsr(async () => { entered(); return new Promise(r => { release = r; }); }) });
  const first = input.checkOutput('synthetic.wav'); await ready; assert.equal(input.status().active, 1);
  await assert.rejects(input.checkOutput('another.wav'), { code: 'output-check-unavailable' });
  release(sample); await first; assert.equal(input.status().active, 0);
  assert.equal(input.status().outputChecks.completed, 1);
});
test('disabled or occupied recognition does not start an output check', async () => {
  for (const [enabled, active, waiting] of [[false, false, 0], [true, true, 0], [true, false, 1]]) {
    let calls = 0;
    const input = createQqAudioInput({ enabled: () => enabled, asr: { status: () => ({ active, waiting }), transcribe: async () => { calls++; } } });
    await assert.rejects(input.checkOutput('synthetic.wav'), { code: 'output-check-unavailable' }); assert.equal(calls, 0);
  }
});
test('cancelled and expired output checks cannot turn late recognition into success', async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  const input = createQqAudioInput({ enabled: () => true, asr: fixtureAsr(async () => { calls++; return sample; }) });
  await assert.rejects(input.checkOutput('synthetic.wav', { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls, 0);
  const slow = createQqAudioInput({ enabled: () => true, asr: fixtureAsr(async () => {
    await new Promise(r => setTimeout(r, 40)); return sample;
  }) });
  await assert.rejects(slow.checkOutput('synthetic.wav', { timeoutMs: 10 }), { name: 'TimeoutError' });
  await new Promise(r => setTimeout(r, 60)); assert.equal(slow.status().active, 0);
  assert.equal(slow.status().outputChecks.completed, 0);
});

test('revoked authorization aborts pending recognition and releases preparation before a fresh request', { timeout: 2000 }, async t => {
  const keepAlive = setInterval(() => {}, 1000); t.after(() => clearInterval(keepAlive));
  let allowed = true, ready, activeSignal, requests = 0;
  const started = new Promise(resolve => { ready = resolve; });
  const adapter = createQqAudioInput({ enabled: () => true,
    fetchAudio: async () => Buffer.from('fixture'), normalize: async bytes => ({ bytes, format: 'original' }),
    asr: fixtureAsr(async (_file, { signal }) => {
      if (++requests > 1) return sample;
      activeSignal = signal; ready(); return new Promise(() => {});
    }) });
  t.after(() => adapter.close());
  const pending = adapter.prepare('peer', task({ allowed: () => allowed }));
  await started; allowed = false;
  const parts = await pending;
  assert.equal(parts[0].status, 'cancelled'); assert.equal(activeSignal.aborted, true); assert.equal(adapter.status().active, 0);
  assert.equal((await adapter.prepare('peer', task({ allowed: () => true })))[0].status, 'transcribed');
  assert.equal(requests, 2); assert.equal(adapter.status().active, 0);
});

test('actual parser preserves voice-only events, CQ escapes, invalid records and overflow', () => {
  const event = parseOnebotEvent({ post_type: 'message', message_type: 'private', user_id: 111111, self_id: 222222,
    message_id: 1, message: [{ type: 'record', data: { file: 'fixture.amr', url: 'http://do-not-use', path: 'C:/do-not-use' } }] });
  assert.equal(event.text, ''); assert.deepEqual(event.records, [{ file: 'fixture.amr' }]);
  assert.deepEqual(qqRecords('[CQ:record,file=a&#44;b.amr]'), { records: [{ file: 'a,b.amr' }], overflow: false });
  assert.equal(qqRecords([{ type: 'record' }]).records.length, 1);
  const many = qqRecords(Array.from({ length: 4 }, () => ({ type: 'record', data: { file: 'x' } })));
  assert.equal(many.records.length, 3); assert.equal(many.overflow, true);
});

test('retrieval uses only the bound account and never trusts an event path or URL', async () => {
  const bytes = await fetchQqAudio({ file: 'fixture.amr', url: 'http://hostile', path: 'C:/private' }, account, {
    fetchFn: async (url, options) => {
      assert.equal(url, account.apiBase + '/get_record');
      assert.equal(options.headers.authorization, 'Bearer fixture-token');
      assert.deepEqual(JSON.parse(options.body), { file: 'fixture.amr', out_format: '' });
      assert.equal(options.redirect, 'error');
      return json({ base64: Buffer.from('audio fixture').toString('base64') });
    },
  });
  assert.equal(bytes.toString(), 'audio fixture');
});

test('event-supplied paths, URLs and oversized hints never reach OneBot', async () => {
  for (const record of [{ file: 'https://example.test/a' }, { file: 'C:/private.wav' }, { file: '../a' }, { file: '..' }, { file: 'x', size: 15728641 }]) {
    await assert.rejects(fetchQqAudio(record, account, { fetchFn: () => { throw Error('must not fetch'); } }),
      error => ['audio-source-denied', 'audio-too-large'].includes(error.code));
  }
});

test('trusted API local paths still require configured roots and reject a symlink escape', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nimu-audio-fetch-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'allowed'); await fs.mkdir(root);
  const file = path.join(root, 'voice.wav'); await fs.writeFile(file, 'fixture');
  assert.equal((await fetchQqAudio({ file: 'x' }, account, { roots: [root], fetchFn: async () => json({ file }) })).toString(), 'fixture');
  const outside = path.join(dir, 'other'); await fs.mkdir(outside); const secret = path.join(outside, 'voice.wav'); await fs.writeFile(secret, 'outside');
  await assert.rejects(fetchQqAudio({ file: 'x' }, account, { roots: [root], fetchFn: async () => json({ file: secret }) }), { code: 'audio-source-denied' });
  const linked = path.join(root, 'linked'); await fs.symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(fetchQqAudio({ file: 'x' }, account, { roots: [root], fetchFn: async () => json({ file: path.join(linked, 'voice.wav') }) }), { code: 'audio-source-denied' });
});

test('QQ CDN download checks destination and never forwards account authorization', async () => {
  let count = 0;
  const bytes = await fetchQqAudio({ file: 'x' }, account, { lookup: async () => [{ address: '1.2.3.4' }],
    fetchFn: async (url, options) => ++count === 1 ? json({ url: 'https://audio.qq.com/fixture' })
      : (assert.equal(options.headers, undefined), assert.equal(options.redirect, 'error'), new Response('fixture')) });
  assert.equal(bytes.toString(), 'fixture'); assert.equal(count, 2);
  for (const url of ['http://audio.qq.com/x', 'https://example.test/x', 'https://audio.qq.com:123/x', 'https://user:pass@audio.qq.com/x']) {
    await assert.rejects(fetchQqAudio({ file: 'x' }, account, { fetchFn: async () => json({ url }) }), { code: 'audio-source-denied' });
  }
  await assert.rejects(fetchQqAudio({ file: 'x' }, account, { lookup: async () => [{ address: '127.0.0.1' }],
    fetchFn: async () => json({ url: 'https://audio.qq.com/fixture' }) }), { code: 'audio-source-denied' });
});

test('download size is bounded even when content length is missing or deceptive', async () => {
  let count = 0;
  await assert.rejects(fetchQqAudio({ file: 'x' }, account, { lookup: async () => [{ address: '1.2.3.4' }],
    fetchFn: async () => ++count === 1 ? json({ url: 'https://audio.qq.com/x' }) : new Response(new ReadableStream({ start(c) {
      c.enqueue(new Uint8Array(10 * 1024 * 1024)); c.enqueue(new Uint8Array(6 * 1024 * 1024)); c.close();
    } }), { headers: { 'content-length': '1' } }) }), { code: 'audio-too-large' });
});

test('SILK conversion runs outside the main thread; cancellation starts no worker', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(normalizeQqAudio(Buffer.from('x'), { signal: controller.signal }), { name: 'AbortError' });
  const value = await normalizeQqAudio(Buffer.from('not SILK'));
  assert.equal(value.format, 'original'); assert.equal(value.bytes.toString(), 'not SILK');
});

test('successful preparation deletes its temporary audio and returns only attachment fields', async () => {
  let file;
  const input = createQqAudioInput({ asr: fixtureAsr(async value => { file = value; assert.equal((await fs.readFile(file)).toString(), 'fixture'); return sample; }),
    fetchAudio: async () => Buffer.from('fixture'), normalize: async bytes => ({ bytes, format: 'original' }) });
  const result = await input.prepare('qq:111111', task());
  assert.equal(result[0].text, sample.text); await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  assert(!JSON.stringify(result).includes(file)); assert.equal(input.status().active, 0);
});

test('explicit cancellation affects only that conversation and suppresses late success', async () => {
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const input = createQqAudioInput({ asr: fixtureAsr(() => { entered(); return new Promise(resolve => { release = resolve; }); }),
    fetchAudio: async () => Buffer.from('x'), normalize: async bytes => ({ bytes }) });
  const pending = input.prepare('qq:111111', task());
  await started; input.cancel('qq:other'); assert.equal(input.status().active, 1);
  input.cancel('qq:111111'); const result = await pending;
  assert.equal(result[0].status, 'cancelled');
  release(sample); await settle(); assert.equal(result[0].text, undefined);
});

test('expired shared budget cannot publish late preparation or start ASR', async () => {
  let release, calls = 0;
  const input = createQqAudioInput({ asr: fixtureAsr(async () => { calls++; return sample; }),
    fetchAudio: () => new Promise(resolve => { release = resolve; }) });
  const result = await input.prepare('qq:111111', task({ budget: createTurnBudget({ limitMs: 20 }) }));
  assert.equal(result[0].code, 'timeout'); release(Buffer.from('x')); await settle(); assert.equal(calls, 0);
});

test('permission loss after retrieval prevents recognition and text attachment', async () => {
  let allowed = true, calls = 0;
  const input = createQqAudioInput({ asr: fixtureAsr(async () => { calls++; return sample; }),
    fetchAudio: async () => { allowed = false; return Buffer.from('x'); } });
  const result = await input.prepare('qq:111111', task({ allowed: () => allowed }));
  assert.equal(result[0].code, 'permission-changed'); assert.equal(calls, 0);
});

test('disabling input before work or during retrieval prevents decoding and transcription', async () => {
  let enabled = false, calls = 0;
  const input = createQqAudioInput({ enabled: () => enabled, asr: fixtureAsr(async () => { throw Error('must not transcribe'); }),
    fetchAudio: async () => { calls++; enabled = false; return Buffer.from('x'); } });
  assert.equal((await input.prepare('qq:111111', task()))[0].code, 'disabled'); assert.equal(calls, 0);
  enabled = true;
  assert.equal((await input.prepare('qq:111111', task()))[0].code, 'disabled'); assert.equal(calls, 1);
});

test('voice is stored before work; context renders attachment without mutating or duplicating original', () => {
  const histories = new Map(), saved = [];
  const history = createQqMessageHistory({ histories, persist: key => saved.push(structuredClone(histories.get(key))), trimHistory: x => x });
  const handle = history.receive('qq:111111', { text: '[语音]', messageId: 1, records: [{ file: 'private' }] }, 'fixture');
  assert.equal(saved[0][0].audio.parts[0].status, 'pending');
  history.updateAudio(handle, [sample]);
  history.receive('qq:111111', { text: '不对，是周日下午', messageId: 2 }, 'fixture');
  const rendered = buildDialogueContext(histories.get('qq:111111'));
  assert.match(rendered.messages[0].content, /周六下午见/); assert.match(rendered.messages[1].content, /周日下午/);
  assert.equal(histories.get('qq:111111')[0].content, '[语音]');
  assert(!JSON.stringify(buildDialogueContext(histories.get('qq:222222') ?? [])).includes(sample.text));
  assert.equal(audioTurnText('[语音]', [sample]), sample.text);
  assert.equal(audioTurnText('是周日', [sample]), sample.text + '\n是周日');
});
