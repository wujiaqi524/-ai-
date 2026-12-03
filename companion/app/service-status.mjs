// Read-only, allowlisted diagnostics shared by the host API and CLI.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withDeadline } from './deadline.mjs';
import { describeFailure, diagnoseFailure, FAILURE_DIAGNOSTICS_VERSION } from './failure-diagnostics.mjs';

export const SERVICE_STATUS_VERSION = 'companion-status-20261202c';
const integer = value => Number.isSafeInteger(value) && value >= 0;
const version = value => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/u.test(value) ? value : null;
const reasonFor = error => error?.name === 'TimeoutError' ? 'timeout'
  : error?.name === 'AbortError' ? 'check-cancelled'
  : error?.code === 401 || error?.code === 403 ? 'authentication-error'
  : error?.code === 404 ? 'needs-reload'
  : error?.code === 'invalid-response' ? 'invalid-response' : 'service-unavailable';
const invalid = () => Object.assign(new Error('Invalid diagnostic response'), { code: 'invalid-response' });

// File checks only: never starts Python, loads a model, or reads recordings.
export function inspectLocalAudioTool({ root = process.env.NIMU_LOCAL_AUDIO_ROOT
  || path.join(os.homedir(), '.codex', 'tools', 'audio-understanding'), exists = fs.existsSync } = {}) {
  const files = ['.venv/Scripts/python.exe', 'server.py',
    'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/model.int8.onnx',
    'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/tokens.txt'];
  const filesReady = files.every(file => exists(path.join(root, file)));
  return { engine: 'sensevoice-small-int8-cpu', filesReady, inferenceVerified: false };
}

export async function collectServiceStatus({ baseUrl = 'http://127.0.0.1:3081', imageUrl = 'http://127.0.0.1:9528',
  fetchFn = globalThis.fetch, timeoutMs = 3000, totalTimeoutMs = 5000, now = Date.now,
  getRuntime, getAccounts, getScheduler, getStorage, getReception, getMetrics, getRecognitionTool = inspectLocalAudioTool } = {}) {
  if (!integer(timeoutMs) || !timeoutMs || !integer(totalTimeoutMs) || !totalTimeoutMs) throw new RangeError('Invalid diagnostic deadline');
  const checkedAt = new Date(now()).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Diagnostic deadline exceeded', 'TimeoutError')), totalTimeoutMs);
  const item = (state, reason, details = {}) => ({ state, reason, checkedAt, loadedVersion: null, ...details });
  const bounded = fn => withDeadline(fn, { timeout: timeoutMs, signal: controller.signal });
  async function request(url, { headers = {}, post = true, signal } = {}) {
    const response = await fetchFn(url, { method: post ? 'POST' : 'GET', redirect: 'error', headers: { 'content-type': 'application/json', ...headers },
      ...(post ? { body: '{}' } : {}), signal });
    if (!response.ok) throw Object.assign(new Error('Diagnostic HTTP error'), { code: response.status });
    try { return await response.json(); } catch (error) {
      if (error instanceof SyntaxError) throw invalid();
      throw error;
    }
  }
  async function host(path, getter) {
    return bounded(async signal => {
      if (getter) return getter(signal);
      const data = await request(baseUrl.replace(/\/$/u, '') + '/self/api/' + path, { signal });
      if (data?.ok !== true || !data.value || typeof data.value !== 'object') throw invalid();
      return data.value;
    });
  }
  const safely = async fn => { try { return { value: await fn() }; } catch (error) { return { reason: reasonFor(error) }; } };

  async function accountStatus(account, index) {
    const ref = createHash('sha256').update(String(account.id ?? index)).digest('hex').slice(0, 12);
    const reception = { state: 'unknown', reason: 'event-delivery-not-verified' };
    // The legacy "connected" phase only probes HTTP login, not inbound events.
    if (['connected', 'error', 'off'].includes(account.state?.phase)) reception.legacyProbePhase = account.state.phase;
    if (account.enabled !== true) return item('disabled', 'account-disabled', { ref, reception });
    let url;
    try {
      url = new URL(account.apiBase);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw invalid();
    } catch { return item('not-configured', 'invalid-api-address', { ref, reception }); }
    const headers = account.accessToken ? { authorization: 'Bearer ' + account.accessToken } : {};
    const call = path => safely(() => bounded(signal => request(url.href.replace(/\/$/u, '') + path, { headers, signal })));
    const [login, status] = await Promise.all([call('/get_login_info'), call('/get_status')]);
    if (login.reason) return item(login.reason === 'authentication-error' ? 'not-configured' : 'offline', login.reason, { ref, reception });
    const data = login.value;
    if (data?.retcode !== 0 || (data.status != null && data.status !== 'ok') || !/^\d{5,15}$/u.test(String(data.data?.user_id ?? ''))) {
      return item('offline', 'not-logged-in', { ref, reception, httpReachable: true, loggedIn: false });
    }
    if (status.reason || status.value?.retcode !== 0 || typeof status.value.data?.online !== 'boolean'
      || (status.value.data.good !== undefined && typeof status.value.data.good !== 'boolean')
      || (status.value.status != null && status.value.status !== 'ok')) {
      return item('degraded', status.reason ?? 'online-status-unconfirmed', { ref, reception, httpReachable: true, loggedIn: true });
    }
    const online = status.value.data.online === true && status.value.data.good !== false;
    return item(online ? 'ready' : 'offline', online ? 'http-online-events-unverified' : 'qq-offline',
      { ref, reception, httpReachable: true, loggedIn: true, online });
  }

  async function transportStatus() {
    const accounts = await safely(() => host('qq-get', getAccounts ? async signal => ({ accounts: await getAccounts(signal) }) : null));
    if (accounts.reason) return item('unknown', accounts.reason, { accounts: [] });
    if (!Array.isArray(accounts.value?.accounts)
      || accounts.value.accounts.some(a => !a || typeof a !== 'object' || Array.isArray(a))) {
      return item('unknown', 'invalid-response', { accounts: [] });
    }
    const rows = await Promise.all(accounts.value.accounts.map(accountStatus));
    const enabled = rows.filter(a => a.state !== 'disabled'), ready = enabled.filter(a => a.state === 'ready').length;
    const state = !rows.length ? 'not-configured' : !enabled.length ? 'disabled' : ready === enabled.length ? 'ready' : ready ? 'degraded'
      : enabled.some(a => a.state === 'degraded') ? 'degraded' : enabled.every(a => a.state === 'not-configured') ? 'not-configured' : 'offline';
    return item(state, !rows.length ? 'no-accounts' : !enabled.length ? 'accounts-disabled' : ready ? 'http-online-events-unverified' : 'no-ready-account',
      { accounts: rows, readyAccounts: ready, eventDeliveryVerified: false });
  }

  try {
    const [runtime, transport, scheduler, storage, image, recognitionTool, reception, metrics] = await Promise.all([
      safely(() => host('voice-status', getRuntime)),
      transportStatus(),
      safely(() => host('chat-scheduler-status', getScheduler)),
      safely(() => host('chat-storage-status', getStorage)),
      safely(() => bounded(signal => request(imageUrl.replace(/\/$/u, '') + '/health', { post: false, signal }))),
      safely(() => bounded(signal => getRecognitionTool(signal))),
      safely(() => host('reception-status', getReception)),
      safely(() => host('turn-metrics-status', getMetrics)),
    ]);
    const components = { transport };
    const rx = reception.value;
    const validRx = rx && version(rx.version) && ['ready', 'degraded', 'unknown', 'disabled', 'not-configured'].includes(rx.state)
      && integer(rx.observedMessages) && integer(rx.observedMetaEvents) && integer(rx.rejectedEvents)
      && integer(rx.readyAccounts) && Array.isArray(rx.accounts)
      && rx.accounts.every(row => /^[a-f0-9]{12}$/u.test(row.ref) && typeof row.eventDeliveryVerified === 'boolean');
    const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
    components.reception = reception.reason ? item('unknown', reception.reason) : !validRx ? item('unknown', 'invalid-response')
      : item(rx.state, version(rx.reason) ?? 'invalid-response', { loadedVersion: version(rx.version),
        configurationSource: 'napcat-persisted-config', runtimeConfigVerified: false,
        readyAccounts: rx.readyAccounts, observedMessages: rx.observedMessages, observedMetaEvents: rx.observedMetaEvents,
        lastMessageAt: stamp(rx.lastMessageAt), rejectedEvents: rx.rejectedEvents,
        lastRejectedAt: stamp(rx.lastRejectedAt), lastRejectedReason: version(rx.lastRejectedReason),
        eventDeliveryVerified: rx.accounts.some(row => row.state === 'ready' && row.eventDeliveryVerified) });
    if (validRx) components.transport.eventDeliveryVerified = components.transport.accounts.some(account => account.state === 'ready'
      && rx.accounts.some(row => row.ref === account.ref && row.state === 'ready' && row.eventDeliveryVerified));
    const sched = scheduler.value;
    components.scheduler = scheduler.reason ? item('offline', scheduler.reason)
      : !sched || !integer(sched.active) || !integer(sched.pending) || !integer(sched.concurrency) || !sched.concurrency || !version(sched.version)
        ? item('unknown', 'invalid-response')
        : item('ready', 'scheduler-loaded', { loadedVersion: version(sched.version), active: sched.active, pending: sched.pending,
          concurrency: sched.concurrency, busy: sched.active > 0, ...(integer(sched.busyAgents) ? { busyAgents: sched.busyAgents } : {}) });
    components.chat = item(components.scheduler.state === 'ready' ? 'ready' : components.scheduler.state,
      components.scheduler.state === 'ready' ? 'runtime-loaded-model-not-probed' : components.scheduler.reason,
      { loadedVersion: components.scheduler.loadedVersion, modelResponseVerified: false });
    const met = metrics.value;
    const validMetric = met && version(met.version) && integer(met.samples) && typeof met.modelResponseObserved === 'boolean'
      && typeof met.qqDeliveryObserved === 'boolean' && typeof met.realReplyObserved === 'boolean';
    if (validMetric) {
      const observedFailure = met.lastFailure?.failures?.at(-1);
      const sample = value => ({ samples: integer(value?.samples) ? value.samples : 0,
        medianMs: Number.isFinite(value?.medianMs) && value.medianMs >= 0 ? value.medianMs : null, p95Ms: integer(value?.p95Ms) ? value.p95Ms : null,
        sufficientSamples: value?.sufficientSamples === true });
      Object.assign(components.chat, { modelResponseVerified: met.modelResponseObserved, qqDeliveryObserved: met.qqDeliveryObserved,
        realReplyObserved: met.realReplyObserved, metricsVersion: version(met.version), metricsSamples: met.samples,
        metricsScope: 'current-process-window', textLatency: sample(met.text), voiceLatency: sample(met.voice),
        lastModelAt: stamp(met.lastModelAt), lastConfirmedSendAt: stamp(met.lastConfirmedSendAt),
        lastFailureStage: version(met.lastFailure?.failureStage), lastFailureAt: stamp(met.lastFailure?.completedAt),
        lastFailure: describeFailure(observedFailure?.code, observedFailure?.stage) });
    } else components.chat.metricsReason = metrics.reason ?? 'invalid-response';

    const store = storage.value;
    const channel = source => {
      if (!source || !['idle', 'saved', 'saving', 'failed', 'disabled'].includes(source.state) || !integer(source.pending)) return null;
      if ((source.state === 'saving' && source.pending === 0)
        || (['idle', 'saved', 'disabled'].includes(source.state) && source.pending > 0)) return null;
      return { state: source.state, pending: source.pending, ...(integer(source.savedRevision) ? { savedRevision: source.savedRevision } : {}),
        ...(source.error ? { hasError: true, diagnosis: diagnoseFailure('storage', { code: source.error.code }) } : {}) };
    };
    const primary = channel(store?.primary), mirror = channel(store?.mirror);
    components.storage = storage.reason ? item('unknown', storage.reason) : !primary || !mirror ? item('unknown', 'invalid-response')
      : item(primary.state === 'failed' || mirror.state === 'failed' ? 'degraded' : primary.state === 'disabled' ? 'not-configured'
        : primary.pending || mirror.pending ? 'loading' : 'ready',
      primary.state === 'failed' ? 'primary-save-failed' : mirror.state === 'failed' ? 'mirror-save-failed'
        : primary.state === 'disabled' ? 'primary-storage-disabled' : primary.pending || mirror.pending ? 'saving' : 'storage-observed',
      { primary, mirror, canReload: ['idle', 'saved'].includes(primary.state) && ['idle', 'saved', 'disabled'].includes(mirror.state) && !primary.pending && !mirror.pending });

    const voice = runtime.value;
    const validVoice = voice && typeof voice.loadedAt === 'string' && Number.isFinite(Date.parse(voice.loadedAt))
      && typeof voice.enabled === 'boolean' && typeof voice.speech?.reviewed === 'boolean' && typeof voice.speech?.identityVerified === 'boolean'
      && typeof voice.recognitionAvailable === 'boolean';
    components.speech = runtime.reason ? item('unknown', runtime.reason) : !validVoice ? item('unknown', 'needs-reload')
      : item(!voice.enabled ? 'disabled' : !(voice.speech.authorized ?? voice.speech.reviewed) || !voice.speech.identityVerified || voice.speech.engineFiles?.ready === false ? 'not-configured' : 'ready',
        !voice.enabled ? 'speech-disabled' : !(voice.speech.authorized ?? voice.speech.reviewed) ? 'voice-not-reviewed' : !voice.speech.identityVerified ? 'voice-identity-mismatch'
          : voice.speech.engineFiles?.ready === false ? 'voice-runtime-files-unavailable' : 'reviewed-voice-loaded',
        { loadedVersion: version(voice.engine), mediaTransportVersion: version(voice.mediaTransportVersion), loadedAt: voice.loadedAt, identityVerified: voice.speech.identityVerified,
          reviewed: voice.speech.reviewed, authorized: voice.speech.authorized ?? voice.speech.reviewed,
          ...(typeof voice.queue?.active === 'boolean' && integer(voice.queue.waiting)
            ? { busy: voice.queue.active, waiting: voice.queue.waiting } : {}) });
    const tool = recognitionTool.value;
    const toolState = recognitionTool.reason ? item('unknown', recognitionTool.reason)
      : typeof tool?.filesReady !== 'boolean' || !version(tool.engine) ? item('unknown', 'invalid-response')
        : item(tool.filesReady ? 'ready' : 'not-configured', tool.filesReady ? 'files-present-not-load-probed' : 'tool-files-missing',
          { engine: version(tool.engine), filesReady: tool.filesReady, inferenceVerified: false });
    const integration = runtime.reason ? item('unknown', runtime.reason) : !validVoice ? item('unknown', 'needs-reload')
      : item(voice.recognitionAvailable ? 'ready' : 'not-configured', voice.recognitionAvailable ? 'recognition-reported-available' : 'recognition-not-integrated');
    components.recognition = { ...integration, integrationAvailable: validVoice ? voice.recognitionAvailable : false, tool: toolState,
      ...(version(voice?.recognition?.version) ? { loadedVersion: version(voice.recognition.version),
        realQQInputVerified: voice.recognition.realQQInputVerified === true,
        inferenceVerified: voice.recognition.inferenceVerified === true } : {}) };

    const img = image.value, generation = img?.imageGeneration;
    components.image = image.reason ? item('offline', image.reason)
      : img?.ok !== true || !integer(img.portraits) || !integer(img.imageUnderstanding?.understood)
        || !generation || typeof generation.available !== 'boolean' || typeof generation.busy !== 'boolean' ? item('unknown', 'invalid-response')
        : item(generation.available || img.portraits > 0 ? 'ready' : 'not-configured', generation.available ? 'routes-ready-quality-not-probed' : 'gallery-only',
          { loadedVersion: version(img.gallerySelection?.version), mediaTransportVersion: version(img.mediaTransportVersion), busy: generation.busy, portraits: img.portraits, understood: img.imageUnderstanding.understood,
            generationAvailable: generation.available, characterAvailable: generation.referenceGenerationAvailable === true,
            landscapeAvailable: generation.landscapeGenerationAvailable === true, newImageQualityVerified: false,
            lastFailure: describeFailure(img.lastFailure?.code, img.lastFailure?.stage) });
    const online = (components.transport.accounts ?? []).some(a => a.state === 'ready' && validRx
      && rx.accounts.some(row => row.ref === a.ref && row.state === 'ready'));
    const text = online && components.chat.state === 'ready';
    const saveHealthy = ['ready', 'loading'].includes(components.storage.state);
    return { schemaVersion: 1, version: SERVICE_STATUS_VERSION, diagnosticsVersion: FAILURE_DIAGNOSTICS_VERSION, checkedAt, timeZone: 'Asia/Shanghai', components,
      readiness: { text: { canAttempt: text && saveHealthy }, speech: { canAttempt: text && saveHealthy && components.speech.state === 'ready' },
        image: { canAttempt: text && saveHealthy && components.image.state === 'ready' }, recognition: { available: components.recognition.state === 'ready' },
        realDeliveryVerified: components.transport.eventDeliveryVerified && components.chat.realReplyObserved === true },
      state: !text ? 'offline' : !saveHealthy ? 'degraded' : 'ready' };
  } finally { clearTimeout(timer); controller.abort(); }
}
