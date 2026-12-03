import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createChatStorage, writeMemoryMirror, shouldRestoreMemoryMirror } from '../chat-storage.mjs';
import { createQqMessageHistory } from '../qq-message-history.mjs';

globalThis.fetch = () => { throw Error('No network allowed'); };
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function fixture(options = {}) {
  const histories = new Map([['qq:fixture', [{ role: 'user', content: 'PRIVATE_TEXT', ts: 1 }]]]);
  const logs = [], writes = [], mirrors = [];
  const storage = createChatStorage({ histories,
    getDomain: () => ({ table: name => { assert.equal(name, 'chat_hist'); return { put: async (key, data) => { assert.equal(key, 'all'); writes.push(data); } }; } }),
    mirrorEnabled: () => false, writeMirror: async data => { mirrors.push(data); },
    log: message => logs.push(message), ...options,
  });
  return { histories, logs, writes, mirrors, storage };
}

test('primary stays saving until asynchronous durable completion, while snapshots stay detached', async () => {
  const gate = deferred(), entered = deferred();
  let captured;
  const f = fixture({ getDomain: () => ({ table: () => ({ put: (key, data) => {
    captured = data; entered.resolve(); return gate.promise;
  } }) }) });
  const saved = f.storage.persist('qq:fixture');
  await entered.promise;
  assert.equal(f.storage.status().primary.state, 'saving');
  assert.equal(f.storage.status().primary.savedRevision, 0);
  f.histories.get('qq:fixture')[0].content = 'NEW_TEXT';
  assert.equal(captured['qq:fixture'][0].content, 'PRIVATE_TEXT');
  gate.resolve();
  const status = await saved;
  assert.equal(status.primary.state, 'saved');
  assert.equal(status.mirror.state, 'disabled');
  assert.equal(status.primary.savedRevision, 1);
  assert.equal(status.warning, '');
});

for (const mode of ['sync', 'async', 'unavailable']) {
  test(`a ${mode} primary failure is observed without losing the live input`, async () => {
    const f = fixture({ getDomain: () => mode === 'unavailable' ? null : ({ table: () => ({ put: () => {
      const error = Object.assign(Error('PRIVATE_TEXT Bearer SECRET_TOKEN'), { code: 'ENOSPC' });
      if (mode === 'sync') throw error;
      return Promise.reject(error);
    } }) }) });
    const ingress = createQqMessageHistory({ histories: f.histories, persist: key => f.storage.persist(key), trimHistory: history => history });
    ingress.receive('qq:fixture', { text: 'new input', messageId: 5 }, 'account');
    const status = await f.storage.persist('qq:fixture');
    assert.equal(status.primary.state, 'failed');
    assert.match(status.warning, /尚未完整保存/);
    assert.equal(f.histories.get('qq:fixture').length, 2);
    assert.equal(status.primary.error.code, mode === 'unavailable' ? 'storage-unavailable' : 'ENOSPC');
    assert.equal(status.primary.failures, 2);
    assert.doesNotMatch(JSON.stringify(status) + f.logs.join(''), /PRIVATE_TEXT|SECRET_TOKEN|Bearer|qq:fixture/);
    assert.match(status.primary.error.conversationRef, /^[a-f0-9]{12}$/);
  });
}

test('retry writes the latest complete history once and clears the failure after durability', async () => {
  let failing = true;
  const writes = [];
  const f = fixture({ getDomain: () => ({ table: () => ({ put: async (_, data) => {
    if (failing) throw Error('failure');
    writes.push(data);
  } }) }) });
  await f.storage.persist('qq:fixture');
  f.histories.get('qq:fixture').push({ role: 'user', content: 'second input' });
  failing = false;
  const status = await f.storage.persist();
  assert.equal(status.primary.state, 'saved');
  assert.equal(status.primary.error, null);
  assert.equal(status.primary.consecutiveFailures, 0);
  assert.equal(status.primary.failures, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0]['qq:fixture'].length, 2);
  assert.equal(f.histories.get('qq:fixture').length, 2);
  assert.equal(status.warning, '');
  assert.match(f.logs.at(-1), /recovered/);
});

test('a successful backup does not hide primary failure, and backup failure does not hide primary success', async () => {
  const primaryFailed = fixture({ mirrorEnabled: () => true, getDomain: () => null });
  const a = await primaryFailed.storage.persist('qq:fixture');
  assert.equal(a.primary.state, 'failed'); assert.equal(a.mirror.state, 'saved');
  assert.match(a.warning, /默认存储保存失败，额外备份已保存/);
  const mirrorFailed = fixture({ mirrorEnabled: () => true, writeMirror: () => ({ ok: false, code: 'EACCES' }) });
  const b = await mirrorFailed.storage.persist('qq:fixture');
  assert.equal(b.primary.state, 'saved'); assert.equal(b.mirror.state, 'failed');
  assert.equal(b.mirror.error.code, 'EACCES');
  assert.match(b.warning, /聊天记录已保存，但额外备份失败/);
});

test('mirror errors stay independent when the primary write is still pending', async () => {
  const gate = deferred(), mirrorEntered = deferred();
  const f = fixture({ mirrorEnabled: () => true,
    getDomain: () => ({ table: () => ({ put: () => gate.promise }) }),
    writeMirror: () => { mirrorEntered.resolve(); throw Error('mirror failure'); },
  });
  const pending = f.storage.persist();
  await mirrorEntered.promise; await Promise.resolve();
  assert.equal(f.storage.status().primary.state, 'saving');
  assert.equal(f.storage.status().mirror.state, 'failed');
  assert.match(f.storage.status().warning, /默认存储尚未确认/);
  gate.resolve(); await pending;
});

test('rapid saves remain ordered and an older success cannot clear a newer failure', async () => {
  const gate = deferred(), entered = deferred(), writes = [];
  const f = fixture({ now: () => 100, getDomain: () => ({ table: () => ({ put: async (_, data) => {
    writes.push(data);
    if (writes.length === 1) { entered.resolve(); await gate.promise; }
    else throw Error('second write failure');
  } }) }) });
  const a = f.storage.persist(); await entered.promise;
  f.histories.get('qq:fixture').push({ role: 'user', content: 'second' });
  const b = f.storage.persist(); await Promise.resolve();
  assert.equal(writes.length, 1);
  gate.resolve(); await Promise.all([a, b]);
  assert.deepEqual(writes.map(data => data['qq:fixture'].length), [1, 2]);
  assert.ok(writes[1].__chatStorage.capturedAt > writes[0].__chatStorage.capturedAt);
  const status = f.storage.status();
  assert.equal(status.primary.state, 'failed');
  assert.equal(status.primary.savedRevision, 1);
  assert.equal(status.primary.requestedRevision, 2);
});

test('snapshot failure is visible, never escapes a fire-and-forget save, and can recover', async () => {
  const f = fixture();
  f.histories.get('qq:fixture')[0].bad = () => {};
  const status = await f.storage.persist();
  assert.equal(status.primary.error.code, 'snapshot-invalid');
  assert.equal(f.writes.length, 0);
  delete f.histories.get('qq:fixture')[0].bad;
  assert.equal((await f.storage.persist()).primary.state, 'saved');
});

test('a broken logger cannot interrupt saving or recovery', async () => {
  const f = fixture({ getDomain: () => null, log: () => { throw Error('logger failed'); } });
  assert.equal((await f.storage.persist()).primary.state, 'failed');
  const status = f.storage.status(); status.primary.error.code = 'tampered';
  assert.equal(f.storage.status().primary.error.code, 'storage-unavailable');
});

test('atomic mirror replacement preserves the old file on write and rename failures', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-storage-'));
  const target = path.join(root, 'memory.json');
  t.after(() => { if (fs.existsSync(target)) fs.unlinkSync(target); fs.rmdirSync(root); });
  fs.writeFileSync(target, '{"old":true}');
  for (const operation of ['writeFileSync', 'renameSync']) {
    const io = { ...fs, [operation]: () => { throw Object.assign(Error('private path'), { code: 'ENOSPC' }); } };
    assert.deepEqual(writeMemoryMirror(root, { latest: true }, io), { ok: false, code: 'ENOSPC' });
    assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { old: true });
    assert.deepEqual(fs.readdirSync(root), ['memory.json']);
  }
  assert.deepEqual(writeMemoryMirror(root, { latest: true }), { ok: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { latest: true });
  assert.deepEqual(fs.readdirSync(root), ['memory.json']);
});

test('startup never overlays a newer primary with an older backup; legacy backups still restore', () => {
  const primary = { __chatStorage: { capturedAt: 200 } };
  const mirror = at => ({ agents: [], histories: { __chatStorage: { capturedAt: at } } });
  assert.equal(shouldRestoreMemoryMirror(primary, mirror(100)), false);
  assert.equal(shouldRestoreMemoryMirror(primary, mirror(200)), true);
  assert.equal(shouldRestoreMemoryMirror(primary, mirror(300)), true);
  assert.equal(shouldRestoreMemoryMirror({}, { agents: [], histories: {} }), true);
  assert.equal(shouldRestoreMemoryMirror(primary, { agents: [], savedAt: new Date(100).toISOString() }), false);
  assert.equal(shouldRestoreMemoryMirror(primary, null), false);
});

test('restored save timestamps remain ordered across restart even when the clock moves backwards', async () => {
  const f = fixture({ now: () => 100 });
  f.storage.restoreWatermark({ __chatStorage: { capturedAt: 500 } });
  await f.storage.persist();
  assert.equal(f.writes[0].__chatStorage.capturedAt, 501);
  assert.equal(shouldRestoreMemoryMirror(f.writes[0], { agents: [], histories: { __chatStorage: { capturedAt: 500 } } }), false);
});

test('installed persistence and retry/status API use the monitor without invoking model or transport', async () => {
  const source = fs.readFileSync(new URL('../../dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', import.meta.url), 'utf8');
  const f = fixture();
  const start = source.indexOf('    const chatStorage = createChatStorage(');
  const end = source.indexOf('    const persistChatSettings', start);
  const context = vm.createContext({ createChatStorage, chatHists: f.histories,
    domain: { table: () => ({ put: async (_, data) => f.writes.push(data) }) },
    storageCfg: { memoryDir: '' }, mirrorMemory: () => { throw Error('disabled mirror'); }, console: { log() {} },
  });
  vm.runInContext(source.slice(start, end) + '\nglobalThis.save = persistChatHist; globalThis.health = chatStorage;', context);
  assert.equal((await context.save('qq:fixture')).primary.state, 'saved');
  const apiStart = source.indexOf("                                    case 'chat-storage-status':");
  const apiEnd = source.indexOf("                                    case 'state':", apiStart);
  assert.ok(start > 0 && end > start && apiStart > 0 && apiEnd > apiStart);
  const api = new Function('method', 'readBody', 'req', 'res', 'json', 'chatStorage', 'return (async () => { switch(method) {' + source.slice(apiStart, apiEnd) + '} })();');
  let response;
  const json = (res, code, body) => { assert.equal(code, 200); response = body; };
  await api('chat-storage-status', async () => ({}), {}, {}, json, context.health);
  assert.equal(response.value.primary.state, 'saved'); assert.equal(f.writes.length, 1);
  await api('chat-storage-retry', async () => ({}), {}, {}, json, context.health);
  assert.equal(response.value.primary.state, 'saved'); assert.equal(f.writes.length, 2);
  assert.equal(f.histories.get('qq:fixture').length, 1);
});

test('the actual chat panel shows storage failures and its retry button only retries persistence', async () => {
  const source = fs.readFileSync(new URL('../../dsh-home/profiles/web/node_modules/dsh-self/lib/client.js', import.meta.url), 'utf8');
  const f = fixture({ getDomain: () => null });
  const failed = await f.storage.persist();
  const nodes = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children ?? []).flat(Infinity).flatMap(nodes)];
  for (const health of [failed, { ...failed, warning: '' }, { ...failed, primary: { ...failed.primary, pending: 1 } }]) {
    let panel;
    const calls = [], updated = deferred();
    const react = {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: initial => [initial, value => { if (initial === health) updated.resolve(value); }],
      useRef: initial => ({ current: initial }), useEffect() {},
    };
    const context = vm.createContext({ initialHealth: health, URL,
      document: { baseURI: 'http://offline.invalid/', querySelector: () => true },
      fetch: async (url, options) => {
        calls.push({ path: new URL(url).pathname, body: JSON.parse(options.body) });
        return { ok: true, json: async () => ({ ok: true, value: { ...health, warning: '' } }) };
      },
      window: { __ModuleLoader__: { load: definition => definition.factory(() => react).apply({
        effect: fn => fn(), slots: { inject: (name, register) => register(), register: (options, component) => { if (options.name === 'main') panel = component; } },
      }) } },
    });
    vm.runInContext(source.replace('const [chatStorage, setChatStorage] = react.useState(null);', 'const [chatStorage, setChatStorage] = react.useState(initialHealth);'), context);
    const alerts = nodes(panel()).filter(node => node.props?.role === 'alert');
    assert.equal(alerts.length, health.warning ? 1 : 0);
    if (!health.warning) continue;
    const button = nodes(alerts[0]).find(node => node.type === 'button');
    assert.equal(button.props.disabled, health.primary.pending > 0);
    if (button.props.disabled) continue;
    button.props.onClick();
    assert.equal((await updated.promise).warning, '');
    assert.deepEqual(calls, [{ path: '/self/api/chat-storage-retry', body: {} }]);
  }
});
