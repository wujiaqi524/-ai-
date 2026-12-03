import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import dns from 'node:dns/promises';
import net from 'node:net';
import https from 'node:https';
import { Readable } from 'node:stream';
import { Worker } from 'node:worker_threads';
import { withDeadline } from './deadline.mjs';
import { createAsrClient, ASR_VERSION } from './asr-client.mjs';

export const QQ_AUDIO_VERSION = 'qq-audio-input-20261130a';
const LIMIT = 15 * 1024 * 1024, JSON_LIMIT = Math.ceil(LIMIT * 4 / 3) + 65536;
const settingsUrl = new URL('./asr-settings.json', import.meta.url);
const nativeFetch = globalThis.fetch;
const fail = code => Object.assign(new Error('QQ audio: ' + code), { code });
const escaped = text => String(text ?? '').replace(/&#44;/gu, ',').replace(/&#91;/gu, '[').replace(/&#93;/gu, ']').replace(/&amp;/gu, '&');

export function qqRecords(message) {
  const all = Array.isArray(message) ? message.filter(s => s?.type === 'record').map(s => s.data)
    : [...String(message ?? '').matchAll(/\[CQ:record,([^\]]*)\]/gu)].map(m => Object.fromEntries(m[1].split(',').map(kv => {
      const at = kv.indexOf('='); return [kv.slice(0, at), escaped(kv.slice(at + 1))];
    })));
  // Preserve presence even when malformed; otherwise a voice-only input disappears.
  return { records: all.slice(0, 3).map(item => ({ file: typeof item?.file === 'string' ? item.file.slice(0, 1025) : '',
    ...(Number.isFinite(Number(item?.file_size)) ? { size: Number(item.file_size) } : {}) })), overflow: all.length > 3 };
}

async function boundedBody(response, limit, signal) {
  if (!response.ok || !response.body) { try { await response.body?.cancel(); } catch {} throw fail('audio-fetch-failed'); }
  const declared = Number(response.headers.get('content-length'));
  if (declared > limit) { try { await response.body.cancel(); } catch {} throw fail('audio-too-large'); }
  const parts = []; let size = 0;
  try {
    for await (const part of response.body) {
      signal?.throwIfAborted(); size += part.length;
      if (size > limit) throw fail('audio-too-large');
      parts.push(part);
    }
  } catch (error) { try { await response.body.cancel(); } catch {} throw error; }
  signal?.throwIfAborted();
  return Buffer.concat(parts);
}

function base64Bytes(encoded) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > Math.ceil(LIMIT * 4 / 3)
    || !/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded) || encoded.length % 4 !== 0) throw fail('invalid-audio-data');
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > LIMIT || bytes.toString('base64') !== encoded) throw fail('invalid-audio-data');
  return bytes;
}

const inside = (root, file) => { const rel = path.relative(root, file); return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep); };
const localRoots = () => [path.join(os.homedir(), 'Documents/Tencent Files'), path.join(os.homedir(), 'AppData/Roaming/Tencent/QQ'),
  'F:/QQ/HuanCun/Tencent Files',
  'C:/ProgramData/NapCatQQ Desktop/components/NapCatQQ/cache'];
async function readTrustedFile(file, roots, signal) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /^[\\/]{2}/u.test(file) || /:/u.test(file.slice(2))) throw fail('audio-source-denied');
  const real = await fs.realpath(file);
  const allowed = await Promise.all(roots.map(async root => { try { return await fs.realpath(root); } catch { return null; } }));
  if (!allowed.some(root => root && inside(root, real))) throw fail('audio-source-denied');
  const handle = await fs.open(real, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > LIMIT) throw fail('audio-too-large');
    return await boundedBody(new Response(handle.readableWebStream()), LIMIT, signal);
  } finally { await handle.close().catch(() => {}); }
}

function publicAddress(address) {
  if (net.isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return a !== 0 && a !== 10 && a !== 127 && a < 224 && !(a === 169 && b === 254)
      && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && (b === 168 || b === 0))
      && !(a === 100 && b >= 64 && b <= 127) && !(a === 198 && (b === 18 || b === 19));
  }
  // IPv6 names can also resolve to IPv4-mapped local addresses; reject that form.
  return net.isIP(address) === 6 && /^(?:2|3)/iu.test(address) && !address.includes('.');
}

async function pinnedDownload(url, addresses, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { signal, lookup: (_host, options, callback) => {
      const verified = addresses.map(a => ({ address: a.address, family: a.family || net.isIP(a.address) }));
      if (options.all) callback(null, verified);
      else callback(null, verified[0].address, verified[0].family);
    } }, response => {
      if (response.statusCode !== 200) { response.destroy(); reject(fail('audio-fetch-failed')); return; }
      resolve(new Response(Readable.toWeb(response), { status: 200, headers: response.headers }));
    });
    request.once('error', () => reject(fail('audio-fetch-failed')));
  });
}

export async function fetchQqAudio(record, account, { fetchFn = globalThis.fetch, lookup = dns.lookup, roots = localRoots(), signal } = {}) {
  signal?.throwIfAborted();
  if (!record || typeof record.file !== 'string' || !/^[^\\/:\s\u0000-\u001f]{1,1024}$/u.test(record.file)
    || record.file === '.' || record.file === '..') throw fail('audio-source-denied');
  if (record.size > LIMIT) throw fail('audio-too-large');
  const base = new URL(account.apiBase);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw fail('invalid-account');
  // The bound NapCat supports an empty format: retrieve the original without
  // launching conversion inside the separately managed QQ service.
  const response = await fetchFn(base.href.replace(/\/$/u, '') + '/get_record', { method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json', ...(account.accessToken ? { authorization: 'Bearer ' + account.accessToken } : {}) },
    body: JSON.stringify({ file: record.file, out_format: '' }), signal });
  let result;
  try { result = JSON.parse((await boundedBody(response, JSON_LIMIT, signal)).toString('utf8')); }
  catch (error) { if (error.code) throw error; throw fail('audio-fetch-failed'); }
  if (result?.retcode !== 0 || (result.status !== undefined && result.status !== 'ok') || !result.data) throw fail('audio-fetch-failed');
  if (Number(result.data.file_size) > LIMIT) throw fail('audio-too-large');
  if (result.data.base64) return base64Bytes(result.data.base64);
  const file = result.data.file;
  if (file && path.isAbsolute(file) && !/^[\\/]{2}/u.test(file)) return readTrustedFile(file, roots, signal);
  let url;
  try { url = new URL(result.data.url); } catch { throw fail('audio-source-denied'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')
    || !/(^|\.)(qq\.com|qq\.com\.cn|qpic\.cn|gtimg\.cn)$/iu.test(url.hostname)) throw fail('audio-source-denied');
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(a => !publicAddress(a.address))) throw fail('audio-source-denied');
  signal?.throwIfAborted();
  // No account credentials are forwarded to the CDN. Redirects are rejected.
  return boundedBody(await (fetchFn === nativeFetch ? pinnedDownload(url, addresses, signal)
    : fetchFn(url, { redirect: 'error', signal })), LIMIT, signal);
}

export async function normalizeQqAudio(bytes, { signal, timeoutMs = 5000 } = {}) {
  if (!bytes?.length || bytes.length > LIMIT) throw fail('audio-too-large');
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./qq-audio-codec.mjs', import.meta.url), { workerData: bytes });
  try {
    return await withDeadline(() => new Promise((resolve, reject) => {
      worker.once('message', value => {
        if (!value?.ok) return reject(fail(value?.code === 'audio-too-long' ? value.code : 'decode-failed'));
        const output = Buffer.from(value.bytes ?? []);
        if (!output.length || output.length > LIMIT) return reject(fail('decode-failed'));
        resolve({ bytes: output, format: value.format === 'silk-to-wav' ? value.format : 'original' });
      });
      worker.once('error', () => reject(fail('decode-failed')));
      worker.once('exit', code => { if (code !== 0) reject(fail('decode-failed')); });
    }), { timeout: timeoutMs, signal });
  } finally { await worker.terminate(); }
}

const knownCodes = new Set(['audio-too-large', 'audio-too-long', 'audio-too-short', 'audio-source-denied', 'audio-fetch-failed',
  'decode-failed', 'decode-timeout', 'queue-full', 'disabled', 'invalid-audio-data', 'permission-changed']);
const errorCode = error => error?.name === 'AbortError' ? 'cancelled' : error?.name === 'TimeoutError' || error?.code === 'timeout' ? 'timeout'
  : knownCodes.has(error?.code) ? error.code : 'recognition-unavailable';

export function audioAttachmentContext(items = []) {
  if (!items.length) return '';
  return '【本条语音附件：自动转写可能有误，最新文字纠正优先；按内容自然接话，不照读识别说明】\n'
    + items.map((item, i) => JSON.stringify({ part: i + 1, status: item.status,
      ...(item.status === 'transcribed' ? { text: item.text, duration: item.duration, segments: item.segments }
        : { reason: item.code ?? item.status, ...(item.segments?.length ? { events: item.segments.map(s => s.audioEvent).filter(Boolean) } : {}) }) })).join('\n')
    + '\n【语音接话边界】只依据有正文的转写理解；听不清、失败或取消不代表对方说了什么。若缺少可理解内容，简短请重说或发文字；对方已用文字补充时直接接最新意思。语音不自动要求语音回复，不从标签判断真实情绪或身份。';
}

export function audioTurnText(original, items = []) {
  const text = original === '[语音]' ? '' : String(original ?? '');
  const spoken = items.filter(i => i.status === 'transcribed').map(i => i.text).join('\n');
  return [spoken, text].filter(Boolean).join('\n') || '[语音未能听清]';
}

export function createQqAudioInput({ asr = createAsrClient(), fetchAudio = fetchQqAudio, normalize = normalizeQqAudio,
  enabled = () => { try { return JSON.parse(readFileSync(settingsUrl, 'utf8')).enabled === true; } catch { return false; } } } = {}) {
  const pending = new Map(); let completed = 0, outputChecksActive = 0, outputChecksCompleted = 0;
  return {
    cancel(key) { for (const controller of pending.get(key) ?? []) controller.abort(); },
    async checkOutput(file, { signal, timeoutMs = 15000 } = {}) {
      signal?.throwIfAborted();
      const state = asr.status();
      if (!enabled() || pending.size || outputChecksActive || state.active || state.waiting)
        throw fail('output-check-unavailable');
      outputChecksActive++;
      try {
        const result = await withDeadline(async checkSignal => {
          const value = await asr.transcribe(file, { signal: checkSignal, timeoutMs });
          checkSignal.throwIfAborted(); return value;
        }, { signal, timeout: timeoutMs });
        outputChecksCompleted++; return result;
      } finally { outputChecksActive--; }
    },
    async prepare(key, { records, overflow = false, account, budget, allowed = () => true }) {
      const controller = new AbortController(), set = pending.get(key) ?? new Set();
      set.add(controller); pending.set(key, set);
      const results = [];
      let expired = false;
      const authorized = () => { controller.signal.throwIfAborted(); if (!enabled()) throw fail('disabled'); if (!allowed()) throw fail('permission-changed'); };
      const timer = setInterval(() => {
        try { authorized(); } catch { controller.abort(new DOMException('Audio authorization changed', 'AbortError')); }
      }, 250); timer.unref?.();
      try {
        await budget.run('audio', async signal => {
          for (const record of records) {
            let temp;
            try {
              authorized(); signal.throwIfAborted(); if (expired) throw fail('timeout');
              const bytes = await fetchAudio(record, account, { signal });
              authorized(); signal.throwIfAborted();
              const normalized = await normalize(bytes, { signal });
              authorized(); signal.throwIfAborted();
              temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nimu-qq-audio-'));
              const file = path.join(temp, 'input.audio');
              await fs.writeFile(file, normalized.bytes, { flag: 'wx' });
              authorized(); signal.throwIfAborted();
              const value = await asr.transcribe(file, { signal, timeoutMs: Math.max(1, Math.min(30000, budget.remainingMs())) });
              authorized(); signal.throwIfAborted();
              results.push({ status: value.status, text: value.text, duration: value.duration, segments: value.segments,
                engine: value.engine, inputQuality: value.inputQuality, format: normalized.format });
            } catch (error) {
              if (signal.aborted || controller.signal.aborted) throw error;
              results.push({ status: 'failed', code: errorCode(error) });
            } finally { if (temp) await fs.rm(temp, { recursive: true, force: true }); }
          }
        }, { capMs: 30000, signal: controller.signal });
        if (overflow) results.push({ status: 'failed', code: 'too-many-records' });
        completed++;
      } catch (error) {
        expired = true;
        // A late provider must never mutate this returned snapshot or persist text.
        return records.map(() => ({ status: controller.signal.aborted ? 'cancelled' : 'failed', code: errorCode(error) }));
      } finally { clearInterval(timer); set.delete(controller); if (!set.size) pending.delete(key); }
      return structuredClone(results);
    },
    status() { return { version: QQ_AUDIO_VERSION, adapterVersion: ASR_VERSION, integrated: true,
      active: Math.max([...pending.values()].reduce((n, s) => n + s.size, 0) + outputChecksActive, Number(asr.status().active === true)),
      completed, outputChecks: { active: outputChecksActive, completed: outputChecksCompleted }, asr: asr.status(),
      maxSeconds: 60, maxBytes: LIMIT, maxRecords: 3, preparationLimitMs: 30000, realQQInputVerified: false }; },
    async close() { for (const key of pending.keys()) this.cancel(key); await asr.close(); },
  };
}

export const qqAudioInput = createQqAudioInput();
export function recognitionInputStatus() {
  let enabled = false, filesReady = false;
  try {
    const config = JSON.parse(readFileSync(settingsUrl, 'utf8'));
    enabled = config.enabled === true;
    const root = process.env.NIMU_LOCAL_AUDIO_ROOT || config.toolRoot;
    filesReady = ['.venv/Scripts/python.exe', 'server.py', 'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/model.int8.onnx',
      'models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17/tokens.txt'].every(f => existsSync(path.join(root, f)));
  } catch {}
  const runtime = qqAudioInput.status();
  const severe = ['cleanup-failed', 'integrity-mismatch', 'incompatible-tool', 'incompatible-environment', 'environment-unavailable',
    'worker-unavailable', 'model-missing', 'tool-missing'].includes(runtime.asr.lastFailure);
  return { ...runtime, enabled, filesReady, available: enabled && filesReady && !severe,
    inferenceVerified: runtime.asr.completed > 0, reason: !enabled ? 'disabled' : !filesReady ? 'tool-files-missing' : severe ? 'adapter-failed' : 'input-integrated-not-real-qq-verified' };
}
