import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { readVoiceChatSettings, saveVoiceChatSettings } from '../companion/app/voice-chat-settings.mjs';
import { voiceRuntimeStatus } from '../companion/app/reply-voice.mjs';
import { checkVoiceReadiness } from '../companion/app/voice-readiness.mjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'nimuq-voice-settings-'));
  t.after(() => {
    const relative = path.relative(path.resolve(tmpdir()), path.resolve(root));
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.ok(path.basename(root).startsWith('nimuq-voice-settings-'));
    rmSync(root, { recursive: true, force: true });
  });
  return path.join(root, 'settings.json');
}

test('settings persist across reads and partial updates preserve other fields', t => {
  const file = fixture(t);
  assert.equal(readVoiceChatSettings(file).enabled, false);
  saveVoiceChatSettings({ enabled: true, delivery: 'caring', maxChars: 80, timeoutMs: 45000 }, file);
  const result = saveVoiceChatSettings({ enabled: false }, file);
  assert.deepEqual(result, { enabled: false, delivery: 'caring', maxChars: 80, timeoutMs: 45000 });
  assert.deepEqual(readVoiceChatSettings(file), result);
  assert.deepEqual(readdirSync(path.dirname(file)), ['settings.json']);
});

test('invalid requests cannot change saved settings or the locked voice identity', t => {
  const file = fixture(t);
  saveVoiceChatSettings({ enabled: true }, file);
  const original = readFileSync(file, 'utf8');
  for (const patch of [null, [], { enabled: 'true' }, { delivery: 'unknown' }, { maxChars: 0 },
    { maxChars: 121 }, { maxChars: 1.5 }, { timeoutMs: 999 }, { timeoutMs: 180001 },
    { voiceId: 'other' }, { apiKey: 'secret' }, JSON.parse('{"__proto__":{}}')]) {
    assert.throws(() => saveVoiceChatSettings(patch, file));
    assert.equal(readFileSync(file, 'utf8'), original);
  }
});

test('broken files disable voice safely; failed writes never report success', t => {
  const file = fixture(t);
  for (const bytes of ['{', 'null', '[]']) {
    writeFileSync(file, bytes);
    assert.equal(readVoiceChatSettings(file).enabled, false);
  }
  assert.throws(() => saveVoiceChatSettings({ enabled: true }, path.join(file, 'unwritable.json')));
});

test('runtime reports the configuration actually used by replies, without text or credentials', () => {
  const runtime = voiceRuntimeStatus();
  assert.equal(runtime.enabled, readVoiceChatSettings().enabled);
  assert.deepEqual(runtime.settings, readVoiceChatSettings());
  assert.equal(runtime.engine, 'breeze-local');
  const { worker, ...queue } = runtime.queue;
  assert.deepEqual(queue, { active: false, waiting: 0, capacity: 3 });
  if (worker) {
    assert.equal(worker.version, 'voice-resident-20261130a');
    assert.equal(worker.running, false);
    assert.equal(worker.starts, 0);
  }
  assert.equal(runtime.recognitionAvailable, runtime.recognition.available);
  assert.equal(runtime.recognition.integrated, true);
  assert.equal(runtime.recognition.realQQInputVerified, false);
  assert.ok(!JSON.stringify(runtime).includes('apiKey'));
});

test('readiness can use the current runtime and accounts without a loopback HTTP request', async () => {
  const calls = [];
  const result = await checkVoiceReadiness({
    getRuntime: () => ({ loadedAt: 'fixture', enabled: true, speech: { reviewed: true, identityVerified: true } }),
    getAccounts: () => [{ enabled: true, apiBase: 'http://qq.invalid', accessToken: 'private-token' }],
    fetchFn: async url => { calls.push(url); return { ok: true, json: async () => ({ retcode: 0, data: { user_id: 1 } }) }; },
  });
  assert.equal(result.ready, true);
  assert.deepEqual(calls, ['http://qq.invalid/get_login_info']);
  assert.ok(!JSON.stringify(result).includes('private-token'));
});

test('maintained settings routes return actual saved values and reject malformed requests', async t => {
  const file = fixture(t);
  const source = readFileSync(new URL('../companion/patches/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const start = source.indexOf("                                    case 'voice-settings-get':");
  const end = source.indexOf("                                    case 'qq-save':", start);
  assert.ok(start > 0 && end > start);
  const handler = vm.runInNewContext('(async function(route, body) { switch(route) {' + source.slice(start, end) + '} })', {
    req: {}, res: {}, readBody: async () => request,
    readVoiceChatSettings: () => readVoiceChatSettings(file),
    saveVoiceChatSettings: patch => saveVoiceChatSettings(patch, file),
    voiceRuntimeStatus: () => ({ enabled: readVoiceChatSettings(file).enabled }),
    TypeError, RangeError,
    json: (_res, status, body) => { response = { status, body }; },
    bad: message => { response = { status: 400, message }; },
  });
  let request, response;
  request = { enabled: true, maxChars: 60 };
  await handler('voice-settings-set');
  assert.equal(response.status, 200);
  assert.equal(response.body.value.runtime.enabled, true);
  await handler('voice-settings-get');
  assert.equal(response.body.value.settings.maxChars, 60);
  request = { maxChars: 121 };
  await handler('voice-settings-set');
  assert.equal(response.status, 400);
  assert.equal(readVoiceChatSettings(file).maxChars, 60);
});
