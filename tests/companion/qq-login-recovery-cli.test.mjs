import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const url = new URL('../../scripts/recover-qq-login.mjs', import.meta.url);
const source = fs.readFileSync(url, 'utf8').replace(/^import .*;\r?\n/gmu, '')
  .replaceAll('import.meta.url', JSON.stringify(url.href));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
async function run({ args = ['--recover'], accounts = [{ id: 'bot', enabled: true }], fetchFails = false,
  corruptConfig = false, state = 'requested', attempted = true, retryable = false } = {}) {
  const reports = [], recoveries = [], requests = [];
  const process = { argv: ['node', 'script', ...args] };
  await new AsyncFunction('fs', 'process', 'fetch', 'console', 'recoverConfiguredQqLogin', source)(
    { readFileSync: () => { if (corruptConfig) throw Error('private-path-secret'); return JSON.stringify({ accounts: { bot: { selfId: '12345' } } }); } },
    process, async (url, request) => {
      requests.push({ url, request }); if (fetchFails) throw Error('private-token');
      return { ok: true, json: async () => ({ ok: true, value: { accounts } }) };
    }, { log: line => reports.push(JSON.parse(line)) }, async options => {
      recoveries.push(options); return { state, attempted, retryable, settingsChanged: false, sendsMessages: false };
    });
  assert.equal(reports.length, 1); assert.doesNotMatch(JSON.stringify(reports), /private/u);
  return { report: reports[0], recoveries, requests, code: process.exitCode };
}
test('CLI explicitly selects check or recovery and emits one sanitized result', async () => {
  for (const [mode, apply] of [['--recover', true], ['--check', false]]) {
    const r = await run({ args: [mode] });
    assert.equal(r.recoveries[0].apply, apply); assert.equal(r.recoveries[0].binding.selfId, '12345');
    assert.equal(r.code, 3); assert.equal(r.requests.length, 1);
  }
});
test('invalid arguments stop before config, network or recovery', async () => {
  for (const args of [[], ['--recover', '--check'], ['--unknown']]) {
    const r = await run({ args }); assert.equal(r.code, 1);
    assert.equal(r.requests.length, 0); assert.equal(r.recoveries.length, 0);
  }
});
test('unavailable startup service is retryable but ambiguous accounts or damaged config are blocked', async () => {
  const unavailable = await run({ fetchFails: true });
  assert.equal(unavailable.report.retryable, true); assert.equal(unavailable.recoveries.length, 0);
  for (const opts of [{ accounts: [] }, { accounts: [{ enabled: true }, { enabled: true }] }, { corruptConfig: true }]) {
    const r = await run(opts); assert.equal(r.report.state, 'blocked');
    assert.equal(r.report.retryable, false); assert.equal(r.recoveries.length, 0); assert.equal(r.code, 1);
  }
});
test('CLI exit codes distinguish ready, manual, pending and blocked results', async () => {
  for (const [state, code, retryable] of [['ready', 0, false], ['recoverable', 0, false], ['manual', 2, false],
    ['pending', 3, true], ['blocked', 1, false]]) {
    const r = await run({ state, attempted: false, retryable }); assert.equal(r.code, code);
  }
});
