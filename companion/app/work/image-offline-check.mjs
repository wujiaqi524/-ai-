// Offline-only image integration check. Every HTTP call is handled by mockFetch;
// global fetch is blocked so this script cannot contact image service or NapCat.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cancelImageJob, getImageJobStatus, requestImage } from '../image-client.mjs';

const recipient = '123456789';
const wrongRecipient = '987654321';
const jobId = '11111111-1111-4111-8111-111111111111';
const source = readFileSync('E:/NimuQDock-dsh/companion/dsh-home/profiles/web/node_modules/dsh-self/lib/index.js', 'utf8');
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`); };
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function mockFetch(mode, calls = []) {
  let progress = mode === 'lost-response' ? {
    state: 'sent', receipt: { messageId: 42, description: 'mock image' },
  } : { state: 'generating' };
  return async (input, options = {}) => {
    const url = new URL(input);
    calls.push({ path: url.pathname, recipient: url.searchParams.get('to'), jobId: url.searchParams.get('job') ?? url.searchParams.get('id'), prompt: url.searchParams.get('prompt'), request: url.searchParams.get('request') });
    if (url.origin !== 'http://127.0.0.1:9528') throw new Error(`unexpected destination: ${url.origin}`);
    if (url.pathname === '/selfie') {
      if (mode === 'lost-response') throw new Error('simulated connection lost after submission');
      if (mode === 'cancel') return new Promise((_, reject) => {
        if (options.signal?.aborted) reject(options.signal.reason ?? new Error('aborted'));
        else options.signal?.addEventListener('abort', () => reject(options.signal.reason ?? new Error('aborted')), { once: true });
      });
      const state = mode;
      return response(200, state === 'sent-missing-id'
        ? { ok: true, state: 'sent', jobId, description: 'mock image' }
        : { ok: state === 'sent' || state === 'skipped', state, jobId,
          ...(state === 'sent' ? { messageId: 42, description: 'mock image' } : {}) });
    }
    if (url.pathname === '/progress') {
      if (url.searchParams.get('to') !== recipient) return response(404, { ok: false });
      return response(200, { ok: true, progress });
    }
    if (url.pathname === '/cancel') {
      progress = { state: mode === 'cancel' ? 'cancelled' : 'sent', ...(mode === 'cancel' ? {} : { receipt: { messageId: 42, description: 'mock image' } }) };
      return response(200, progress);
    }
    return response(404, { ok: false });
  };
}

const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('blocked: offline check must use mockFetch'); };
try {
  check('DSH uses the image client with per-user task cancellation and receipt gating', () => {
    assert.match(source, /import \{ requestImage, getImageJobStatus, cancelImageJob \} from .*image-client\.mjs/);
    assert.match(source, /requestImage\(\{ recipient: userId, prompt, request, jobId, signal/);
    assert.match(source, /result\?\.state === 'sent' && result\.messageId != null/);
    assert.match(source, /result\.description/);
  });

  const successCalls = [];
  const successProgress = [];
  const sent = await requestImage({ recipient, prompt: 'mock prompt', jobId, pollIntervalMs: 0,
    onProgress: status => successProgress.push(status.state) }, { fetchFn: mockFetch('sent', successCalls) });
  check('successful send returns the same job and confirmed message id', () => {
    assert.equal(sent.state, 'sent');
    assert.equal(sent.jobId, jobId);
    assert.equal(sent.messageId, 42);
    assert.ok(successProgress.includes('generating'));
    assert.ok(successCalls.every(call => call.recipient === recipient));
    const submission = successCalls.find(call => call.path === '/selfie');
    assert.equal(submission.prompt, 'mock prompt');
    assert.equal(submission.request, null);
  });

  const galleryCalls = [];
  const missingId = await requestImage({ recipient, request: 'mock gallery request', jobId, pollIntervalMs: 0 },
    { fetchFn: mockFetch('sent-missing-id', galleryCalls) });
  check('sent state without message id is not treated as confirmed delivery', () => {
    assert.equal(missingId.state, 'sent');
    assert.equal(missingId.messageId, undefined);
    assert.equal(missingId.state === 'sent' && missingId.messageId != null, false);
    const submission = galleryCalls.find(call => call.path === '/selfie');
    assert.equal(submission.prompt, null);
    assert.equal(submission.request, 'mock gallery request');
  });

  for (const state of ['failed', 'skipped']) {
    const result = await requestImage({ recipient, prompt: 'mock prompt', jobId, pollIntervalMs: 0 },
      { fetchFn: mockFetch(state) });
    check(`${state} result stays distinguishable`, () => assert.equal(result.state, state));
  }

  const cancelController = new AbortController();
  const cancelCalls = [];
  const cancelTask = requestImage({ recipient, prompt: 'mock prompt', jobId, signal: cancelController.signal, pollIntervalMs: 0 },
    { fetchFn: mockFetch('cancel', cancelCalls) });
  setTimeout(() => cancelController.abort(new Error('simulated superseding turn')), 5);
  const cancelled = await cancelTask;
  check('cancellation uses the same job id and recipient', () => {
    assert.equal(cancelled.state, 'cancelled');
    const cancelCall = cancelCalls.find(call => call.path === '/cancel');
    assert.deepEqual(cancelCall, { path: '/cancel', recipient, jobId, prompt: null, request: null });
  });

  const retryCalls = [];
  const recovered = await requestImage({ recipient, prompt: 'mock prompt', jobId, pollIntervalMs: 0 },
    { fetchFn: mockFetch('lost-response', retryCalls) });
  check('lost response recovers by querying the same job without resubmitting', () => {
    assert.equal(recovered.state, 'sent');
    assert.equal(recovered.messageId, 42);
    assert.equal(retryCalls.filter(call => call.path === '/selfie').length, 1);
    assert.ok(retryCalls.filter(call => call.path === '/progress').every(call => call.jobId === jobId));
  });

  let isolated = false;
  try {
    await getImageJobStatus(jobId, wrongRecipient, { fetchFn: mockFetch('sent') });
  } catch (error) { isolated = /HTTP 404/u.test(error.message); }
  check('another recipient cannot read this task status', () => assert.equal(isolated, true));

  const cancelCall = await cancelImageJob(jobId, recipient, { fetchFn: mockFetch('cancel') });
  check('explicit cancellation targets the supplied recipient', () => assert.equal(cancelCall.state, 'cancelled'));

  console.log(`Offline image check passed: ${passed} checks; no real network calls, QQ sends, model calls, or history writes.`);
} finally {
  globalThis.fetch = realFetch;
}
