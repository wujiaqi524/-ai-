import crypto from 'node:crypto';
import { IMAGE_REQUEST_TIMEOUT_MS } from './image-timeouts.mjs';
export { IMAGE_REQUEST_TIMEOUT_MS } from './image-timeouts.mjs';

export const IMAGE_SERVICE_URL = 'http://127.0.0.1:9528';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function getImageJobStatus(jobId, recipient, { fetchFn = globalThis.fetch, accountId } = {}) {
  const url = new URL('/progress', IMAGE_SERVICE_URL);
  url.searchParams.set('id', String(jobId));
  url.searchParams.set('to', String(recipient));
  if (accountId != null) url.searchParams.set('account', String(accountId));
  const response = await fetchFn(url, { signal: AbortSignal.timeout(3000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(`Image status HTTP ${response.status}`);
  return body.progress ?? null;
}

export async function cancelImageJob(jobId, recipient, { fetchFn = globalThis.fetch, accountId } = {}) {
  const url = new URL('/cancel', IMAGE_SERVICE_URL);
  url.searchParams.set('job', String(jobId));
  url.searchParams.set('to', String(recipient));
  if (accountId != null) url.searchParams.set('account', String(accountId));
  const response = await fetchFn(url, { method: 'POST', signal: AbortSignal.timeout(3000) });
  const body = await response.json().catch(() => ({}));
  return { httpStatus: response.status, ...body };
}

// Starts the synchronous image request and polls its task status concurrently.
// onProgress is informational only; only the final sent receipt confirms delivery.
export async function requestImage({ recipient, prompt, request, jobId = crypto.randomUUID(), signal, accountId, onProgress = () => {}, pollIntervalMs = 2500, timeoutMs = IMAGE_REQUEST_TIMEOUT_MS }, { fetchFn = globalThis.fetch } = {}) {
  if (!/^\d{5,15}$/u.test(String(recipient))) throw Error('Invalid image recipient');
  if (!prompt && !request) throw Error('Image request needs prompt or gallery-selection request');
  if (!/^[a-f0-9-]{36}$/iu.test(String(jobId))) throw Error('Invalid image job id');

  const url = new URL('/selfie', IMAGE_SERVICE_URL);
  url.searchParams.set('to', String(recipient));
  url.searchParams.set('job', String(jobId));
  if (accountId != null) url.searchParams.set('account', String(accountId));
  url.searchParams.set('maxAgeMs', String(timeoutMs));
  if (prompt) url.searchParams.set('prompt', String(prompt).slice(0, 4000));
  else url.searchParams.set('request', String(request).slice(0, 2000));
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  let settled = false;
  let lastNotice = '';
  const notifyProgress = (status) => {
    if (!status) return;
    const fingerprint = JSON.stringify([status.state, status.stage, status.failureStage, status.error, status.failureDetail]);
    if (fingerprint === lastNotice) return;
    lastNotice = fingerprint;
    try { onProgress(status); } catch {}
  };
  const poll = (async () => {
    while (!settled && !requestSignal.aborted) {
      try {
        const status = await getImageJobStatus(jobId, recipient, { fetchFn, accountId });
        notifyProgress(status);
      } catch {}
      if (!settled && !requestSignal.aborted) await wait(pollIntervalMs);
    }
  })();

  try {
    const response = await fetchFn(url, { signal: requestSignal });
    const body = await response.json().catch(() => ({}));
    settled = true;
    await poll;
    notifyProgress(body);
    return { httpStatus: response.status, ...body, jobId: body.jobId ?? jobId };
  } catch (error) {
    settled = true;
    if (requestSignal.aborted) {
      const cancelled = await cancelImageJob(jobId, recipient, { fetchFn, accountId }).catch(() => null);
      notifyProgress(cancelled);
      if (cancelled?.state === 'sent' && cancelled.receipt) return { ok: true, jobId, state: 'sent', ...cancelled.receipt };
    }
    await poll;
    let finalStatus = await getImageJobStatus(jobId, recipient, { fetchFn, accountId }).catch(() => null);
    notifyProgress(finalStatus);
    const deliveryDeadline = Date.now() + (finalStatus?.state === 'delivering' ? 50_000 : 0);
    while (finalStatus?.state === 'delivering' && Date.now() < deliveryDeadline) {
      await wait(1000);
      finalStatus = await getImageJobStatus(jobId, recipient, { fetchFn, accountId }).catch(() => finalStatus);
      notifyProgress(finalStatus);
    }
    if (finalStatus?.state === 'sent' && finalStatus.receipt) return { ok: true, jobId, state: 'sent', ...finalStatus.receipt };
    if (finalStatus && ['failed', 'skipped', 'cancelled', 'unconfirmed'].includes(finalStatus.state)) return { ok: finalStatus.state === 'skipped', jobId, ...finalStatus };
    const retryable = Error(error?.message ?? 'Image request failed', { cause: error });
    retryable.name = error?.name ?? 'Error';
    retryable.jobId = jobId;
    throw retryable;
  }
}
