import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createAsrClient } from '../../companion/app/asr-client.mjs';

const fixture = fileURLToPath(new URL('./fixtures/asr-worker.mjs', import.meta.url));
async function until(check, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (!await check()) {
    assert(Date.now() < deadline, 'condition did not settle');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function setup(t, { mode = '', ...overrides } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nimu-asr-test-'));
  let spawns = 0;
  const config = { schemaVersion: 1, enabled: true, toolRoot: dir, maxSeconds: 60, maxBytes: 1024,
    startupTimeoutMs: 2000, requestTimeoutMs: 3000, idleTimeoutMs: 10000, maxWaiting: 4, ...overrides };
  const client = createAsrClient({ config, spawnProcess: (_exe, _args, options) => {
    spawns++;
    return spawn(process.execPath, [fixture], { ...options, env: { ...options.env, ASR_FIXTURE_MODE: mode } });
  } });
  t.after(async () => { await client.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const file = async (name = 'speech') => { const target = path.join(dir, name + '.wav'); await fs.writeFile(target, 'fixture'); return target; };
  return { client, file, dir, spawns: () => spawns };
}

test('cold and warm recognition share one worker and expose only allowed result fields', async t => {
  const { client, file, spawns } = await setup(t);
  const input = await file();
  for (let i = 0; i < 2; i++) {
    const result = await client.transcribe(input);
    assert.equal(result.text, 'fixture speech');
    assert.equal(result.hasMoreAudio, false);
    assert.equal(result.audioUploaded, false);
    assert.equal(result.emotion, undefined);
    assert.equal(result.file, undefined);
  }
  assert.equal(spawns(), 1);
  assert.equal(client.status().completed, 2);
  assert(!JSON.stringify(client.status()).includes(input));
});

test('relative/remote/missing/oversized files are refused before spawning', async t => {
  const { client, file, spawns, dir } = await setup(t);
  for (const input of ['relative.wav', 'https://example.test/audio.wav', '\\\\server\\share\\x.wav']) {
    await assert.rejects(client.transcribe(input), { code: 'invalid-path' });
  }
  await assert.rejects(client.transcribe(path.join(dir, 'missing')), { code: 'file-missing' });
  const input = await file(); await fs.writeFile(input, Buffer.alloc(1025));
  await assert.rejects(client.transcribe(input), { code: 'audio-too-large' });
  assert.equal(spawns(), 0);
});

test('disabled and invalid configuration cannot start a worker', async t => {
  const { client, file, spawns } = await setup(t, { enabled: false });
  await assert.rejects(client.transcribe(await file()), { code: 'disabled' });
  assert.equal(spawns(), 0);
  const invalid = createAsrClient({ config: { schemaVersion: 1 } });
  await assert.rejects(invalid.transcribe('/unused'), { code: 'invalid-settings' });
  await invalid.close();
});

test('caller cancellation before admission never starts Python', async t => {
  const { client, file, spawns } = await setup(t);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(client.transcribe(await file(), { signal: controller.signal }), { code: 'cancelled' });
  assert.equal(spawns(), 0);
});

test('active cancellation reaps the child; next request starts a clean worker', async t => {
  const { client, file, spawns } = await setup(t);
  await client.transcribe(await file());
  const controller = new AbortController();
  const pending = client.transcribe(await file('hang'), { signal: controller.signal });
  const rejected = assert.rejects(pending, { code: 'cancelled' });
  setTimeout(() => controller.abort(), 80);
  await rejected;
  assert.equal(client.status().loaded, false);
  assert.equal((await client.transcribe(await file())).text, 'fixture speech');
  assert.equal(spawns(), 2);
});

test('hung inference times out with no retry and no late result', async t => {
  const { client, file, spawns } = await setup(t);
  await client.transcribe(await file());
  await assert.rejects(client.transcribe(await file('hang'), { timeoutMs: 80 }), { code: 'timeout' });
  assert.equal(spawns(), 1);
  assert.equal(client.status().loaded, false);
  assert.equal(client.status().completed, 1);
});

test('cancelling a worker also terminates its decoder-like descendant', async t => {
  const { client, file } = await setup(t);
  const input = await file('nested'), controller = new AbortController();
  const pending = assert.rejects(client.transcribe(input, { signal: controller.signal }), { code: 'cancelled' });
  let pid;
  await until(async () => { try { pid = Number(await fs.readFile(input + '.pid', 'utf8')); return Boolean(pid); } catch { return false; } });
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  controller.abort();
  await pending;
  await until(() => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } });
});

test('idle workers release memory and later requests start a fresh worker', async t => {
  const { client, file, spawns } = await setup(t, { idleTimeoutMs: 50 });
  const input = await file();
  await client.transcribe(input);
  await until(() => !client.status().loaded);
  await client.transcribe(input);
  assert.equal(spawns(), 2);
});

test('queue wait shares the request deadline; cancelled and expired work is never sent', async t => {
  const { client, file } = await setup(t);
  await client.transcribe(await file());
  const slow = client.transcribe(await file('slow'));
  const controller = new AbortController();
  const cancel = assert.rejects(client.transcribe(await file('hang'), { signal: controller.signal }), { code: 'cancelled' });
  controller.abort();
  const expire = assert.rejects(client.transcribe(await file('hang'), { timeoutMs: 40 }), { code: 'timeout' });
  await Promise.all([slow, cancel, expire]);
  assert.equal(client.status().completed, 2);
  assert.equal(client.status().starts, 1);
  assert.equal(client.status().waiting, 0);
});

test('bounded queue rejects excess work without interrupting accepted requests', async t => {
  const { client, file } = await setup(t, { maxWaiting: 1 });
  await client.transcribe(await file());
  const slow = client.transcribe(await file('slow'));
  const queued = client.transcribe(await file());
  await assert.rejects(client.transcribe(await file()), { code: 'queue-full' });
  await Promise.all([slow, queued]);
  assert.equal(client.status().completed, 3);
});

test('decode rejection preserves the warm worker and does not become empty success', async t => {
  const { client, file, spawns } = await setup(t);
  await assert.rejects(client.transcribe(await file('decode')), { code: 'decode-failed' });
  await client.transcribe(await file());
  assert.equal(spawns(), 1);
});

for (const [name, code] of [['partial', 'invalid-response'], ['broken', 'invalid-response'], ['crash', 'worker-exited']]) {
  test(name + ' worker output cannot become a valid transcript', async t => {
    const { client, file } = await setup(t, { startupTimeoutMs: 5000, requestTimeoutMs: 6000 });
    await assert.rejects(client.transcribe(await file(name)), { code });
    assert.equal(client.status().completed, 0);
    assert.equal(client.status().loaded, false);
  });
}

for (const [mode, code] of [['startup-hang', 'timeout'], ['bad-ready', 'invalid-response'], ['fatal', 'integrity-mismatch']]) {
  test(mode + ' fails startup and reaps the worker', async t => {
    const { client, file, spawns } = await setup(t, { mode, startupTimeoutMs: mode === 'startup-hang' ? 80 : 2000 });
    await assert.rejects(client.transcribe(await file()), { code });
    assert.equal(client.status().loaded, false);
    assert.equal(spawns(), 1);
  });
}

test('close cancels active and queued work and permanently rejects new work', async t => {
  const { client, file } = await setup(t);
  await client.transcribe(await file());
  const active = assert.rejects(client.transcribe(await file('hang')), { code: 'cancelled' });
  const queued = assert.rejects(client.transcribe(await file()), { code: 'client-closed' });
  await client.close();
  await Promise.all([active, queued]);
  await assert.rejects(client.transcribe(await file()), { code: 'client-closed' });
});
