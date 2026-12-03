import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVoiceClient } from '../companion/app/voice-client.mjs';

const python = fileURLToPath(new URL('../companion/app/voice-engine/env/python.exe', import.meta.url));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'voice-client-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const worker = path.join(root, 'worker.py');
  await writeFile(worker, `import json,sys,time,subprocess
from pathlib import Path
r=json.load(sys.stdin)
root=Path.cwd()/'breeze'
job=root/'jobs'/r['jobId']
with (root/'events').open('a',encoding='utf-8') as f: f.write('start:'+r['text']+'\\n')
if r['text']=='fail': sys.exit(7)
if r['text']=='ignore': time.sleep(20)
if r['text']=='slow':
    for i in range(100):
        if (job/'cancel').exists(): sys.exit(2)
        time.sleep(.02)
out=root/'output'/('app-job-'+r['jobId'])
out.mkdir(parents=True)
audio=out/'sample.wav'
audio.write_bytes(b'test fixture')
record={'audio':str(audio),'voiceMode':'saved-reference','text':r['text'],'delivery':r['delivery']}
if r['text']=='mismatched-result': record['text']='different spoken content'
(job/'result.json').write_text(json.dumps({'ok':True,'jobId':r['jobId'],'record':record}),encoding='utf-8')
with (root/'events').open('a',encoding='utf-8') as f: f.write('end:'+r['text']+'\\n')
`, 'utf8');
  await mkdir(path.join(root, 'breeze'), { recursive: true });
  return { root, client: createVoiceClient({ engineDir: root, python, worker, cancelGraceMs: 100, ...options }) };
}

async function started(root, text) {
  for (let i = 0; i < 200; i++) {
    if ((await readFile(path.join(root, 'breeze', 'events'), 'utf8').catch(() => '')).includes('start:' + text)) return;
    await wait(10);
  }
  throw new Error('Fixture did not start');
}

test('serializes requests and preserves literal Chinese text', async t => {
  const { root, client } = await fixture(t);
  const text = '你好 & $(literal)';
  const [first, second] = await Promise.all([client.synthesize(text), client.synthesize('second', { delivery: 'caring' })]);
  assert.equal(first.text, text);
  assert.equal(second.delivery, 'caring');
  assert.equal((await readFile(path.join(root, 'breeze', 'events'), 'utf8')).replaceAll('\r\n', '\n'), `start:${text}\nend:${text}\nstart:second\nend:second\n`);
});

test('a mismatched worker text is refused and the next voice request still runs', async t => {
  const { client } = await fixture(t);
  await assert.rejects(client.synthesize('mismatched-result'), /different spoken text/);
  assert.equal((await client.synthesize('correct-content')).text, 'correct-content');
});

test('queued cancellation never starts; active cancellation releases queue', async t => {
  const { root, client } = await fixture(t);
  const active = new AbortController(), queued = new AbortController();
  const a = client.synthesize('slow', { signal: active.signal });
  const aRejected = assert.rejects(a, { name: 'AbortError' });
  const b = client.synthesize('cancelled-before-start', { signal: queued.signal });
  const bRejected = assert.rejects(b, { name: 'AbortError' });
  await started(root, 'slow');
  queued.abort();
  active.abort();
  await Promise.all([aRejected, bRejected]);
  const result = await client.synthesize('after-cancel');
  assert.equal(result.text, 'after-cancel');
  const events = await readFile(path.join(root, 'breeze', 'events'), 'utf8');
  assert.ok(!events.includes('cancelled-before-start'));
  assert.ok(!events.includes('end:slow'));
});

test('queue wait counts toward timeout; stuck worker is stopped before next job', async t => {
  const { root, client } = await fixture(t);
  const a = client.synthesize('ignore', { timeoutMs: 1000 });
  const stopped = assert.rejects(a, { name: 'TimeoutError' });
  await started(root, 'ignore');
  const b = client.synthesize('expired-in-queue', { timeoutMs: 20 });
  await assert.rejects(b, { name: 'TimeoutError' });
  await stopped;
  assert.equal((await client.synthesize('after-timeout')).text, 'after-timeout');
  const events = await readFile(path.join(root, 'breeze', 'events'), 'utf8');
  assert.ok(!events.includes('expired-in-queue'));
  assert.ok(!events.includes('end:ignore'));
});

test('invalid input, overload and failed worker do not poison queue', async t => {
  const { root, client } = await fixture(t, { maxPending: 1 });
  await assert.rejects(client.synthesize(' '), TypeError);
  await assert.rejects(client.synthesize('hello', { delivery: 'unknown' }), TypeError);
  const controller = new AbortController();
  const running = client.synthesize('slow', { signal: controller.signal });
  const rejected = assert.rejects(running, { name: 'AbortError' });
  await started(root, 'slow');
  await assert.rejects(client.synthesize('full'), /queue is full/);
  controller.abort();
  await rejected;
  // Cancellation rejects immediately; the slot remains occupied until the process exits.
  let failed = false;
  for (let i = 0; i < 200; i++) {
    try { await client.synthesize('fail'); assert.fail('Worker failure must reject'); }
    catch (error) {
      if (error.message.includes('queue is full')) { await wait(10); continue; }
      assert.match(error.message, /exited with 7/);
      failed = true;
      break;
    }
  }
  assert.ok(failed, 'Failed job must run after the cancelled worker stops');
  assert.equal((await client.synthesize('recovered')).text, 'recovered');
});

test('queued transport check runs at actual start and can refuse work without launching the worker', async t => {
  const { root, client } = await fixture(t);
  let release, entered;
  const checking = new Promise(resolve => { entered = resolve; });
  const first = client.synthesize('first', { beforeStart: async () => {
    entered(); await new Promise(resolve => { release = resolve; });
  } });
  await checking;
  let online = true, checks = 0;
  const second = client.synthesize('blocked-before-model', { beforeStart: async () => {
    checks++; if (!online) throw Object.assign(Error('offline'), { code: 'transport-unavailable' });
  } });
  const rejected = assert.rejects(second, { code: 'transport-unavailable' });
  online = false; release();
  await first; await rejected;
  assert.equal(checks, 1);
  const events = await readFile(path.join(root, 'breeze', 'events'), 'utf8');
  assert.ok(!events.includes('blocked-before-model'));
  assert.equal((await client.synthesize('new-request-after-recovery')).text, 'new-request-after-recovery');
});

test('a hanging pre-start check is bounded and cannot launch a late worker or hold the queue forever', async t => {
  const { root, client } = await fixture(t);
  let release;
  await assert.rejects(client.synthesize('late-preflight', { timeoutMs: 30,
    beforeStart: () => new Promise(resolve => { release = resolve; }) }), { name: 'TimeoutError' });
  const next = await client.synthesize('after-preflight-timeout');
  assert.equal(next.text, 'after-preflight-timeout');
  release(); await wait(10);
  const events = await readFile(path.join(root, 'breeze', 'events'), 'utf8');
  assert.ok(!events.includes('late-preflight'));
});
