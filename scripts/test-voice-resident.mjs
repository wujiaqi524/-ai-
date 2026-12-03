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
  const root = await mkdtemp(path.join(tmpdir(), 'voice-resident-test-'));
  const worker = path.join(root, 'worker.py');
  await mkdir(path.join(root, 'breeze'), { recursive: true });
  await writeFile(worker, `import json,sys,time,subprocess
from pathlib import Path
root=Path.cwd()/'breeze'
for line in sys.stdin:
 r=json.loads(line)
 with (root/'events').open('a') as f: f.write(r['text']+'\\n')
 if r['text']=='broken':
  print('not JSON',flush=True)
  continue
 if r['text']=='exit': sys.exit(7)
 if r['text']=='slow':
  child=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)'])
  (root/'descendant').write_text(str(child.pid))
  time.sleep(30)
 out=root/'output'/('app-job-'+r['jobId'])
 out.mkdir(parents=True)
 audio=out/'sample.wav'
 audio.write_bytes(b'fixture audio')
 record={'text':r['text'],'audio':str(audio),'voiceMode':'saved-reference'}
 if r['text']=='mismatch': record['text']='wrong'
 if r['text']=='escape': record['audio']=str(root/'events')
 print(json.dumps({'ok':True,'jobId':r['jobId'],'record':record}),flush=True)
`);
  const client = createVoiceClient({ engineDir: root, python, resident: true, residentWorker: worker,
    cancelGraceMs: 10, idleTimeoutMs: 5000, ...options });
  t.after(async () => {
    for (let i = 0; client.status().active && i < 100; i++) await wait(20);
    await client.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, client };
}
async function started(root, text) {
  for (let i = 0; i < 300; i++) {
    if ((await readFile(path.join(root, 'breeze/events'), 'utf8').catch(() => '')).replaceAll('\r\n', '\n').split('\n').includes(text)) return;
    await wait(10);
  }
  throw Error('Fixture did not start');
}

test('consecutive voice jobs reuse one owned worker and keep literal text', async t => {
  const { client } = await fixture(t);
  const [a, b] = await Promise.all([client.synthesize('literal & $(text)'), client.synthesize('second')]);
  assert.equal(a.text, 'literal & $(text)');
  assert.equal(b.text, 'second');
  assert.equal(client.status().worker.starts, 1);
  assert.equal(client.status().worker.completed, 2);
});

for (const input of ['broken', 'exit', 'mismatch', 'escape']) {
  test(input + ' response fails closed and the next job uses a clean worker', async t => {
    const { client } = await fixture(t);
    await assert.rejects(client.synthesize(input));
    assert.equal((await client.synthesize('recovered')).text, 'recovered');
    assert.equal(client.status().worker.starts, 2);
  });
}

test('active timeout reaps descendants and expired queued jobs never start', async t => {
  const { root, client } = await fixture(t);
  const slow = client.synthesize('slow', { timeoutMs: 1500 });
  const rejected = assert.rejects(slow, { name: 'TimeoutError' });
  await started(root, 'slow');
  await assert.rejects(client.synthesize('expired', { timeoutMs: 20 }), { name: 'TimeoutError' });
  await rejected;
  assert.equal((await client.synthesize('after-timeout')).text, 'after-timeout');
  const pid = Number(await readFile(path.join(root, 'breeze/descendant'), 'utf8'));
  assert.throws(() => process.kill(pid, 0));
  assert.ok(!(await readFile(path.join(root, 'breeze/events'), 'utf8')).includes('expired'));
});

test('cancellation stops active synthesis and queued cancellation stays unstarted', async t => {
  const { root, client } = await fixture(t);
  const a = new AbortController(), b = new AbortController();
  const rejectedA = assert.rejects(client.synthesize('slow', { signal: a.signal }), { name: 'AbortError' });
  const rejectedB = assert.rejects(client.synthesize('cancelled', { signal: b.signal }), { name: 'AbortError' });
  await started(root, 'slow');
  b.abort(); a.abort();
  await Promise.all([rejectedA, rejectedB]);
  assert.equal((await client.synthesize('after-cancel')).text, 'after-cancel');
  assert.ok(!(await readFile(path.join(root, 'breeze/events'), 'utf8')).includes('cancelled'));
});

test('idle release requires fresh startup; preflight refusal starts no process', async t => {
  const { client } = await fixture(t, { idleTimeoutMs: 50 });
  await assert.rejects(client.synthesize('offline', { beforeStart: async () => { throw Error('offline'); } }));
  assert.equal(client.status().worker.starts, 0);
  await client.synthesize('first');
  for (let i = 0; client.status().worker.running && i < 200; i++) await wait(10);
  assert.equal(client.status().worker.running, false);
  assert.equal((await client.synthesize('after-idle')).text, 'after-idle');
  assert.equal(client.status().worker.starts, 2);
});

test('voice change refuses active/queued jobs and blocks new synthesis until committed', async t => {
  const { root, client } = await fixture(t);
  const abort = new AbortController();
  const rejection = assert.rejects(client.synthesize('slow', { signal: abort.signal }), { name: 'AbortError' });
  await started(root, 'slow');
  await assert.rejects(client.withIdleChange(() => {}), /生成或排队/u);
  abort.abort(); await rejection;
  await client.synthesize('after-stop');
  for (let i = 0; client.status().active && i < 100; i++) await wait(10);
  let release;
  const changing = client.withIdleChange(() => new Promise(resolve => { release = resolve; }));
  await assert.rejects(client.synthesize('during-change'), /切换音色/u);
  for (let i = 0; !release && i < 100; i++) await wait(10);
  release(); await changing;
  assert.equal((await client.synthesize('new-choice')).text, 'new-choice');
});
