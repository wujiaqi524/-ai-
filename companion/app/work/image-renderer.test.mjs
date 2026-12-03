import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { runImageRenderer, RENDERER_KILL_GRACE_MS } from '../image-renderer.mjs';
import { IMAGE_STAGE_TIMEOUT_MS, IMAGE_DELIVERY_TIMEOUT_MS } from '../image-timeouts.mjs';
import { IMAGE_REQUEST_TIMEOUT_MS } from '../image-client.mjs';
import { IMAGE_GENERATION_TIMEOUT_MS, IMAGE_DELIVERY_TIMEOUT_MS as engineTimeout } from '../image-engine.mjs';

function renderer(t, { signal, exists = true, onOutput } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  const kills = [];
  child.kill = name => { kills.push(name); return true; };
  let settled = false;
  const task = runImageRenderer({ exe: 'offline-renderer', args: [], file: 'offline.png', timeoutMs: 100, signal, onOutput }, {
    spawnFn: (_exe, _args, options) => { assert.equal(options.windowsHide, true); return child; },
    existsFn: () => exists,
  });
  task.then(() => { settled = true; }, () => { settled = true; });
  return { child, task, kills, settled: () => settled };
}

test('cancellation waits for close even after exit, and kills no later process', async t => {
  const controller = new AbortController();
  const run = renderer(t, { signal: controller.signal });
  const rejected = assert.rejects(run.task, { name: 'AbortError' });
  controller.abort();
  await Promise.resolve();
  assert.deepEqual(run.kills, ['SIGTERM']);
  assert.equal(run.settled(), false, 'kill is not proof of process termination');
  run.child.emit('exit', null, 'SIGTERM');
  await Promise.resolve();
  assert.equal(run.settled(), false, 'streams may still be open after exit');
  run.child.emit('close', null, 'SIGTERM');
  await rejected;
  t.mock.timers.tick(RENDERER_KILL_GRACE_MS + 1000);
  assert.deepEqual(run.kills, ['SIGTERM'], 'cleanup cancels the force-kill timer');
});

test('render timeout waits for termination, escalates once, and preserves timeout diagnosis', async t => {
  const run = renderer(t);
  const rejected = assert.rejects(run.task, error => error.code === 'image_render_timeout' && /render diagnostic/u.test(error.message));
  run.child.stderr.emit('data', Buffer.from('render diagnostic'));
  t.mock.timers.tick(100);
  await Promise.resolve();
  assert.equal(run.settled(), false);
  assert.deepEqual(run.kills, ['SIGTERM']);
  t.mock.timers.tick(RENDERER_KILL_GRACE_MS);
  assert.deepEqual(run.kills, ['SIGTERM', 'SIGKILL']);
  assert.equal(run.settled(), false);
  run.child.emit('close', null, 'SIGKILL');
  await rejected;
});

test('already cancelled requests never launch a renderer', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runImageRenderer({ signal: controller.signal }, {
    spawnFn: () => { throw Error('must not spawn'); },
  }), { name: 'AbortError' });
});

test('generation and repair share occupancy until the old process closes', async t => {
  const controller = new AbortController();
  const run = renderer(t, { signal: controller.signal });
  const rejected = assert.rejects(run.task, { name: 'AbortError' });
  controller.abort();
  await assert.rejects(runImageRenderer({}, { spawnFn: () => { throw Error('must not overlap'); } }), { code: 'image_busy' });
  run.child.emit('close', null);
  await rejected;
  await assert.rejects(runImageRenderer({}, { spawnFn: () => { throw Error('new launch allowed'); } }), /new launch allowed/u);
});

test('cancellation during spawn is observed before returning to caller', async t => {
  const controller = new AbortController();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = new EventEmitter();
  const kills = [];
  child.kill = signal => kills.push(signal);
  const task = runImageRenderer({ signal: controller.signal }, {
    spawnFn: () => { controller.abort(); return child; },
  });
  const rejected = assert.rejects(task, { name: 'AbortError' });
  assert.deepEqual(kills, ['SIGTERM']);
  child.emit('close', 0);
  await rejected;
});

test('successful renderer clears timers and abort listener', async t => {
  const controller = new AbortController();
  const run = renderer(t, { signal: controller.signal });
  run.child.emit('close', 0);
  await run.task;
  controller.abort();
  t.mock.timers.tick(10_000);
  assert.deepEqual(run.kills, []);
});

test('spawn errors stay pending until close confirms cleanup', async t => {
  const run = renderer(t);
  const error = Object.assign(Error('renderer could not start'), { code: 'ENOENT' });
  const rejected = assert.rejects(run.task, { code: 'ENOENT' });
  run.child.emit('error', error);
  await Promise.resolve();
  assert.equal(run.settled(), false);
  run.child.emit('close', -1);
  await rejected;
});

test('a failed termination attempt does not release a process that may still be alive', async t => {
  const controller = new AbortController();
  const run = renderer(t, { signal: controller.signal });
  let attempts = 0;
  run.child.kill = () => { attempts++; throw Error('termination refused'); };
  const rejected = assert.rejects(run.task, { name: 'AbortError' });
  controller.abort();
  run.child.emit('error', Error('process still running'));
  await Promise.resolve();
  assert.equal(run.settled(), false);
  t.mock.timers.tick(RENDERER_KILL_GRACE_MS);
  assert.equal(attempts, 2);
  assert.equal(run.settled(), false);
  run.child.emit('close', null);
  await rejected;
});

test('failed or missing output is never accepted as a rendered image', async t => {
  const run = renderer(t, { exists: false });
  const rejected = assert.rejects(run.task, /Image renderer failed/u);
  run.child.emit('close', 0);
  await rejected;
});

test('failure diagnostics include bounded stdout progress and stderr errors', async t => {
  const run = renderer(t);
  const rejected = assert.rejects(run.task, error => {
    assert.match(error.message, /renderer stdout: .*loading model step 2/u);
    assert.match(error.message, /renderer stderr: allocation failed/u);
    assert.ok(!error.message.includes('discarded-old-output'));
    return true;
  });
  run.child.stdout.emit('data', Buffer.from('discarded-old-output' + '.'.repeat(3000)));
  run.child.stdout.emit('data', Buffer.from('loading model step 2'));
  run.child.stderr.emit('data', Buffer.from('allocation failed'));
  run.child.emit('close', 1);
  await rejected;
});

test('live diagnostics preserve stream chunks and cannot interrupt process cleanup', async t => {
  const output = [];
  const run = renderer(t, { onOutput: item => {
    output.push(item);
    if (item.stream === 'stderr') throw Error('local logger unavailable');
  } });
  run.child.stdout.emit('data', Buffer.from('loading model'));
  run.child.stdout.emit('data', Buffer.from(' completed\n'));
  run.child.stderr.emit('data', Buffer.from('warning'));
  assert.deepEqual(output, [
    { stream: 'stdout', text: 'loading model' },
    { stream: 'stdout', text: ' completed\n' },
    { stream: 'stderr', text: 'warning' },
  ]);
  run.child.emit('close', 0);
  await run.task;
});

test('request budget covers every stage plus cleanup time and stays shared with chat integration', () => {
  const { overhead, ...stages } = IMAGE_STAGE_TIMEOUT_MS;
  const totalStages = Object.values(stages).reduce((sum, ms) => sum + ms, 0);
  assert.ok(IMAGE_REQUEST_TIMEOUT_MS >= totalStages + RENDERER_KILL_GRACE_MS);
  assert.ok(overhead >= RENDERER_KILL_GRACE_MS);
  assert.equal(IMAGE_GENERATION_TIMEOUT_MS, stages.rendering);
  assert.equal(IMAGE_DELIVERY_TIMEOUT_MS, IMAGE_REQUEST_TIMEOUT_MS);
  assert.equal(engineTimeout, IMAGE_REQUEST_TIMEOUT_MS);
});

test('real local child is closed before cancellation finishes (no renderer or network)', async () => {
  const controller = new AbortController();
  let child;
  let closed = false;
  let markReady, failReady;
  const ready = new Promise((resolve, reject) => { markReady = resolve; failReady = reject; });
  const task = runImageRenderer({
    exe: process.execPath,
    args: ['-e', 'setInterval(() => {}, 1000); process.stderr.write("ready");'],
    file: 'unused-offline.png', signal: controller.signal, timeoutMs: 3000,
  }, {
    spawnFn: (...args) => {
      child = spawn(...args);
      child.stderr.once('data', markReady);
      child.once('error', failReady);
      child.once('close', () => { closed = true; failReady(Error('child closed before ready')); });
      return child;
    },
  });
  const rejected = assert.rejects(task, { name: 'AbortError' });
  try {
    await ready;
    assert.ok(child.pid);
    controller.abort();
    await rejected;
    assert.equal(closed, true, 'the real child must be closed before the caller can release the generator');
  } finally {
    controller.abort();
    await task.catch(() => {});
  }
});

test('real spawn failure returns promptly without a leftover renderer', async () => {
  await assert.rejects(runImageRenderer({
    exe: 'Z:/missing-offline-renderer/no-such-renderer.exe', args: [], file: 'unused-offline.png', timeoutMs: 3000,
  }), error => error.code === 'ENOENT');
});
