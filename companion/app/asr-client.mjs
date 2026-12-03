import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { withDeadline } from './deadline.mjs';

export const ASR_VERSION = 'sensevoice-adapter-20261130a';
const settingsFile = fileURLToPath(new URL('./asr-settings.json', import.meta.url));
const workerFile = fileURLToPath(new URL('./asr-worker.py', import.meta.url));
const manifestFile = fileURLToPath(new URL('./asr-tool-manifest.json', import.meta.url));
const failure = (code, name = 'Error') => Object.assign(new Error('Local recognition: ' + code), { code, name });
const number = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const defer = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  // A process can fail before its first request subscribes.
  promise.catch(() => {});
  return { promise, resolve, reject };
};

export async function readAsrSettings(file = settingsFile) {
  let value;
  try { value = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch { throw failure('invalid-settings'); }
  return validateSettings(value);
}

function validateSettings(value) {
  value = { ...value, toolRoot: process.env.NIMU_LOCAL_AUDIO_ROOT || value?.toolRoot };
  if (value?.schemaVersion !== 1 || typeof value.enabled !== 'boolean'
    || typeof value.toolRoot !== 'string' || !path.isAbsolute(value.toolRoot)
    || /^[\\/]{2}/u.test(value.toolRoot)
    || !number(value.maxSeconds, 0.25, 60) || !Number.isSafeInteger(value.maxBytes)
    || !number(value.maxBytes, 1, 15 * 1024 * 1024)
    || !number(value.startupTimeoutMs, 1, 45000) || !number(value.requestTimeoutMs, 1, 45000)
    || !number(value.idleTimeoutMs, 1, 600000) || !Number.isSafeInteger(value.maxWaiting)
    || !number(value.maxWaiting, 0, 10)) throw failure('invalid-settings');
  return value;
}

function normalizeResult(value, maxSeconds) {
  const text = x => typeof x === 'string' && x.length <= 16000;
  const label = x => x === null || (typeof x === 'string' && /^[A-Za-z_]{1,40}$/u.test(x));
  if (!value || !text(value.text) || !number(value.duration, 0.25, maxSeconds)
    || value.hasMoreAudio !== false || value.audioUploaded !== false
    || !['transcribed', 'no-speech', 'unintelligible'].includes(value.status)
    || !['noise-like', 'not-assessed'].includes(value.inputQuality)
    || (value.status === 'unintelligible') !== (value.inputQuality === 'noise-like')
    || (value.status === 'transcribed') !== Boolean(value.text.trim())
    || !Array.isArray(value.segments) || value.segments.length < 1 || value.segments.length > 4) throw failure('invalid-response');
  let previous = 0;
  const segments = value.segments.map(segment => {
    if (!text(segment.text) || !label(segment.language) || !label(segment.audioEvent)
      || segment.start !== previous || !number(segment.end, segment.start, value.duration)
      || segment.end <= segment.start) throw failure('invalid-response');
    previous = segment.end;
    return { text: segment.text, language: segment.language, audioEvent: segment.audioEvent, start: segment.start, end: segment.end };
  });
  if (segments[0].start !== 0 || previous !== value.duration
    || segments.map(s => s.text).filter(Boolean).join(' ').trim() !== value.text.trim()) throw failure('invalid-response');
  return { text: value.text.trim(), duration: value.duration, hasMoreAudio: false, segments,
    status: value.status, inputQuality: value.inputQuality, audioUploaded: false, engine: ASR_VERSION };
}

// Only terminate the child this client created. On Windows /T also reaps FFmpeg.
async function killWorker(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    await new Promise((resolve, reject) => {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      const timer = setTimeout(() => { killer.kill(); reject(failure('cleanup-failed')); }, 2000);
      killer.once('error', () => { clearTimeout(timer); reject(failure('cleanup-failed')); });
      killer.once('exit', code => { clearTimeout(timer); code === 0 || child.exitCode !== null || child.signalCode !== null ? resolve() : reject(failure('cleanup-failed')); });
    });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw failure('cleanup-failed'); }
  }
}

export function createAsrClient({ config, configFile = settingsFile, spawnProcess = spawn,
  workerPath = workerFile, manifestPath = manifestFile } = {}) {
  let settings, worker, running = false, closed = false, cleanupFailed = false, idleTimer;
  const queue = [];
  let active = null;
  const state = { loaded: false, starts: 0, completed: 0, lastFailure: null, loadMs: null, peakWorkingSetBytes: null };
  const getSettings = async () => settings ??= config ? validateSettings(config) : await readAsrSettings(configFile);

  function protocolError(w, code = 'invalid-response') {
    w.broken = true;
    const error = failure(code);
    w.ready.reject(error);
    w.current?.reject(error);
  }
  function onMessage(w, message) {
    if (message?.type === 'fatal') {
      const codes = ['incompatible-tool', 'incompatible-environment', 'model-missing', 'tool-missing',
        'integrity-mismatch', 'environment-unavailable', 'network-disabled'];
      protocolError(w, codes.includes(message.code) ? message.code : 'worker-unavailable');
    } else if (message?.type === 'ready' && !w.isReady) {
      if (message.version !== ASR_VERSION || !number(message.loadMs, 0, 45000)
        || message.dependenciesVerified !== true || message.modelLoadVerified !== true
        || message.decoderVerified !== true || message.networkDisabled !== true) return protocolError(w);
      w.isReady = true;
      state.loaded = true;
      state.loadMs = message.loadMs;
      state.peakWorkingSetBytes = number(message.peakWorkingSetBytes, 0, Number.MAX_SAFE_INTEGER) ? message.peakWorkingSetBytes : null;
      w.ready.resolve();
    } else if (w.isReady && w.current && message?.id === w.current.id && ['error', 'result'].includes(message.type)) {
      const pending = w.current;
      w.current = null;
      if (message.type === 'error') {
        const codes = ['invalid-path', 'file-missing', 'audio-too-large', 'invalid-duration', 'decode-timeout',
          'decode-failed', 'audio-too-long', 'audio-too-short', 'recognition-failed'];
        pending.reject(failure(codes.includes(message.code) ? message.code : 'recognition-failed'));
      } else {
        try {
          const result = normalizeResult(message.value, settings.maxSeconds);
          if (!number(message.processingMs, 0, 45000)) throw failure('invalid-response');
          state.peakWorkingSetBytes = number(message.peakWorkingSetBytes, 0, Number.MAX_SAFE_INTEGER)
            ? message.peakWorkingSetBytes : state.peakWorkingSetBytes;
          pending.resolve({ ...result, processingMs: message.processingMs });
        } catch (error) { w.broken = true; pending.reject(error); }
      }
    } else protocolError(w);
  }
  async function stop(w = worker) {
    if (!w) return;
    clearTimeout(idleTimer);
    if (!w.stopping) w.stopping = (async () => {
      try {
        await killWorker(w.child);
        await withDeadline(() => w.ended.promise, { timeout: 2500 });
      } catch { cleanupFailed = true; throw failure('cleanup-failed'); }
      finally { if (worker === w) worker = null; state.loaded = false; }
    })();
    return w.stopping;
  }
  async function ensureWorker(signal) {
    if (worker?.stopping) await stop(worker);
    if (worker && !worker.broken) return worker;
    if (worker) await stop();
    signal.throwIfAborted();
    const python = path.join(settings.toolRoot, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    let child;
    try {
      child = spawnProcess(python, ['-u', workerPath, '--root', settings.toolRoot, '--manifest', manifestPath], {
        windowsHide: true, detached: process.platform !== 'win32', shell: false,
        stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1',
          HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', LOCAL_AUDIO_DEBUG: '0' },
      });
    } catch { throw failure('worker-unavailable'); }
    const w = worker = { child, ready: defer(), ended: defer(), current: null, buffer: '', broken: false, isReady: false };
    state.starts++;
    child.stderr.on('data', () => {}); // Never expose native diagnostics containing input paths.
    child.stdin.on('error', () => protocolError(w, 'worker-exited'));
    child.once('error', () => protocolError(w, 'worker-unavailable'));
    child.once('close', () => { w.ended.resolve(); if (worker === w) state.loaded = false; protocolError(w, 'worker-exited'); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (w.broken) return;
      w.buffer += chunk;
      if (w.buffer.length > 262144) return protocolError(w);
      let end;
      while ((end = w.buffer.indexOf('\n')) >= 0 && !w.broken) {
        const line = w.buffer.slice(0, end); w.buffer = w.buffer.slice(end + 1);
        try { onMessage(w, JSON.parse(line)); } catch { protocolError(w); }
      }
    });
    try {
      await withDeadline(() => w.ready.promise, { timeout: settings.startupTimeoutMs, signal });
      return w;
    } catch (error) { await stop(w); throw error; }
  }
  function finish(job, error, value) {
    if (job.done) return;
    job.done = true;
    clearTimeout(job.timer);
    job.external?.removeEventListener('abort', job.cancel);
    error ? job.reject(error) : job.resolve(value);
  }
  async function pump() {
    if (running || closed) return;
    running = true;
    try {
      while (queue.length && !closed) {
        const job = queue.shift();
        if (job.done) continue;
        job.startedAt = Date.now();
        active = job;
        try {
          if (cleanupFailed) throw failure('cleanup-failed');
          const remaining = job.deadline - Date.now();
          if (remaining <= 0) throw failure('timeout', 'TimeoutError');
          const result = await withDeadline(async signal => {
            if (!path.isAbsolute(job.file) || /^[\\/]{2}/u.test(job.file) || /:/u.test(job.file.slice(2))) throw failure('invalid-path');
            let real, stat;
            try { real = await fs.realpath(job.file); stat = await fs.stat(real); }
            catch { throw failure('file-missing'); }
            signal.throwIfAborted();
            if (/^[\\/]{2}/u.test(real) || !stat.isFile()) throw failure('invalid-path');
            if (stat.size > settings.maxBytes) throw failure('audio-too-large');
            const w = await ensureWorker(signal);
            signal.throwIfAborted();
            const pending = { ...defer(), id: randomUUID() };
            w.current = pending;
            w.child.stdin.write(JSON.stringify({ id: pending.id, path: real, maxSeconds: settings.maxSeconds }) + '\n', error => {
              if (error) protocolError(w, 'worker-exited');
            });
            return pending.promise;
          }, { timeout: remaining, signal: job.controller.signal });
          job.controller.signal.throwIfAborted();
          state.completed++;
          state.lastFailure = null;
          finish(job, null, { ...result, elapsedMs: Date.now() - job.receivedAt, queueMs: job.startedAt - job.receivedAt });
        } catch (original) {
          let error = original?.name === 'TimeoutError' ? failure('timeout', 'TimeoutError')
            : original?.name === 'AbortError' ? failure('cancelled', 'AbortError') : original;
          if (worker && (worker.broken || ['timeout', 'cancelled'].includes(error?.code))) {
            try { await stop(); } catch (cleanup) { error = cleanup; }
          }
          state.lastFailure = error?.code || 'recognition-failed';
          finish(job, error?.code ? error : failure('recognition-failed'));
        } finally { active = null; }
      }
    } finally {
      running = false;
      if (worker && !closed) {
        idleTimer = setTimeout(() => { stop().catch(() => {}); }, settings.idleTimeoutMs);
        idleTimer.unref();
      }
    }
  }
  return {
    async transcribe(file, { signal, timeoutMs } = {}) {
      if (closed) throw failure('client-closed');
      const config = await getSettings();
      if (!config.enabled) throw failure('disabled');
      if (typeof file !== 'string' || !file || (timeoutMs !== undefined && !number(timeoutMs, 1, 45000))) throw failure('invalid-request');
      if (signal?.aborted) throw failure('cancelled', 'AbortError');
      if (closed) throw failure('client-closed');
      if (cleanupFailed) throw failure('cleanup-failed');
      if ((running || queue.length) && queue.filter(j => !j.done).length >= config.maxWaiting) throw failure('queue-full');
      clearTimeout(idleTimer);
      return new Promise((resolve, reject) => {
        const receivedAt = Date.now(), controller = new AbortController();
        const job = { file, external: signal, controller, receivedAt, deadline: receivedAt + (timeoutMs ?? config.requestTimeoutMs),
          startedAt: receivedAt, resolve, reject, done: false };
        const abort = error => {
          controller.abort(error);
          if (active !== job) {
            const index = queue.indexOf(job);
            if (index >= 0) queue.splice(index, 1);
            finish(job, error);
          }
        };
        job.cancel = () => abort(failure('cancelled', 'AbortError'));
        signal?.addEventListener('abort', job.cancel, { once: true });
        job.timer = setTimeout(() => abort(failure('timeout', 'TimeoutError')), job.deadline - receivedAt);
        queue.push(job);
        pump();
      });
    },
    status() {
      return { version: ASR_VERSION, state: cleanupFailed ? 'faulted' : closed ? 'closed' : active ? 'busy' : state.loaded ? 'ready' : 'idle',
        active: Boolean(active), waiting: queue.filter(j => !j.done).length, ...state,
        qqInputIntegrated: false, audioUploaded: false };
    },
    async close() {
      closed = true;
      clearTimeout(idleTimer);
      for (const job of queue.splice(0)) finish(job, failure('client-closed'));
      active?.controller.abort(failure('cancelled', 'AbortError'));
      await stop();
    },
  };
}
