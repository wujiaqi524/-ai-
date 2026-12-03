import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createBackgroundMedia } from '../background-media.mjs';

globalThis.fetch = () => { throw Error('Live transport forbidden'); };
const core = fs.readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
const start = core.indexOf("                if (platform === 'qq' && !plannedTurn && soulUserId && (turn.drawPrompt || turn.portraitChosen)) {");
const end = core.indexOf("                if (platform === 'qq' && soulUserId) {", start + 1);
assert.ok(start > 0 && end > start);
const jobs = createBackgroundMedia();
let finishImage, networkCalls = 0, textQueueReleased = false;
const receipts = [], recorded = [];
const pendingImage = new Promise(resolve => { finishImage = resolve; });
const context = vm.createContext({ platform: 'qq', soulUserId: '111111', histKey: 'qq:111111', text: 'fixture', plannedTurn: null,
  turnGuard: { isCurrent: () => true }, mediaAccount: { id: 'fixture-account' },
  turn: { drawPrompt: 'whale girl', reply: 'fixture', commitReply: (_text, receipt) => receipts.push(receipt) }, qqMediaJobs: jobs,
  requestQqImage: options => { assert.equal(options.recipient, '111111'); assert.equal(options.accountId, 'fixture-account'); networkCalls++; return pendingImage; },
  recordImageDelivery: (uid, record) => { assert.equal(uid, '111111'); recorded.push(record); },
  IMAGE_DELIVERY_TIMEOUT_MS: 480000, console: { log() {} }, releaseTextQueue: () => { textQueueReleased = true; } });
const turn = vm.runInContext('(async () => {' + core.slice(start, end) + '\nreleaseTextQueue();})()', context);
await turn;
assert.equal(textQueueReleased, true, 'text queue must be released while rendering is unresolved');
assert.equal(jobs.pending('qq:111111'), true);
assert.equal(networkCalls, 1);
assert.equal(jobs.start('qq:111111', () => { throw Error('Duplicate image must not start'); }), false);
let friendImageFinished = false;
assert.equal(jobs.start('qq:222222', async () => { friendImageFinished = true; }), true);
for (let i = 0; i < 8; i++) await Promise.resolve();
assert.equal(friendImageFinished, true);
assert.equal(jobs.pending('qq:222222'), false);
assert.equal(jobs.pending('qq:111111'), true);
finishImage({ state: 'sent', jobId: 'fixture-job', messageId: 19, description: 'synthetic image', ts: Date.now() });
for (let i = 0; i < 12; i++) await Promise.resolve();
assert.equal(jobs.pending('qq:111111'), false);
assert.equal(receipts.length, 1); assert.equal(receipts[0].messageId, 19); assert.equal(recorded.length, 1);
context.plannedTurn = { plan: { image: 'none' } };
await vm.runInContext('(async () => {' + core.slice(start, end) + '})()', context);
assert.equal(networkCalls, 1, 'an authoritative plan must not enter the legacy image dispatcher');
context.plannedTurn = null; context.turnGuard = { isCurrent: () => false };
await vm.runInContext('(async () => {' + core.slice(start, end) + '})()', context);
for (let i = 0; i < 8; i++) await Promise.resolve();
assert.equal(networkCalls, 1, 'a superseded legacy job must not request an image');
assert.equal(jobs.pending('qq:111111'), false);
let errors = 0;
jobs.start('qq:111111', async () => { throw Error('fixture failure'); }, () => { errors++; });
for (let i = 0; i < 8; i++) await Promise.resolve();
assert.equal(errors, 1);
assert.equal(jobs.pending('qq:111111'), false, 'failure must not leave recipient stuck');
assert.ok(core.includes('system: baseSystem + mediaPendingNote'));
assert.ok(core.includes("!qqMediaJobs.pending('qq:' + soulUserId)"));
assert.ok(core.includes('+ readMediaPendingNote()'));
console.log('PASS: actual media dispatch block releases text queue before image completion; per-recipient in-flight deduplication/isolation; completion and failure release media state; pending image facts reach reply generation and repair. Mock transport only.');
