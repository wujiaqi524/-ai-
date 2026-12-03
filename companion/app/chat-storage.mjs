import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const errorCode = error => ['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'ENOENT', 'EMFILE', 'ENFILE', 'EIO', 'SQLITE_FULL', 'SQLITE_BUSY', 'storage-unavailable', 'mirror-write-failed', 'snapshot-invalid'].includes(error?.code) ? error.code : 'write-failed';
const fresh = () => ({ pending: 0, requestedRevision: 0, savedRevision: 0, attempts: 0, failures: 0,
  consecutiveFailures: 0, lastAttemptAt: null, lastSuccessAt: null, lastFailureAt: null, error: null });

export function writeMemoryMirror(dir, data, io = fs) {
  const target = path.join(dir, 'memory.json');
  const temporary = path.join(dir, '.memory-' + randomUUID() + '.tmp');
  let handle, ownsTemporary = false;
  try {
    io.mkdirSync(dir, { recursive: true });
    handle = io.openSync(temporary, 'wx'); ownsTemporary = true;
    io.writeFileSync(handle, JSON.stringify(data, null, 2), { encoding: 'utf8' });
    io.fsyncSync(handle);
    io.closeSync(handle); handle = undefined;
    io.renameSync(temporary, target);
    return { ok: true };
  } catch (error) {
    return { ok: false, code: errorCode(error) };
  } finally {
    if (handle !== undefined) { try { io.closeSync(handle); } catch {} }
    if (ownsTemporary) { try { io.unlinkSync(temporary); } catch {} }
  }
}

export function shouldRestoreMemoryMirror(primary, mirror) {
  if (!mirror || !Array.isArray(mirror.agents)) return false;
  const primaryAt = Number(primary?.__chatStorage?.capturedAt) || 0;
  const mirrorAt = Number(mirror.histories?.__chatStorage?.capturedAt) || Date.parse(mirror.savedAt) || 0;
  // Keep the legacy restoration rule until the primary carries a watermark.
  return !primaryAt || mirrorAt >= primaryAt;
}

// Observe durable completion, isolate snapshots and serialize writes per destination.
// Failures retain the live histories; the next save/retry writes a full fresh snapshot.
export function createChatStorage({ histories, getDomain, mirrorEnabled, writeMirror, now = Date.now, log = console.log }) {
  const channels = { primary: fresh(), mirror: fresh() };
  const tails = { primary: Promise.resolve(), mirror: Promise.resolve() };
  let revision = 0, lastCapturedAt = 0;
  const emit = value => { try { log('[self] chat storage ' + JSON.stringify(value)); } catch {} };
  const fail = (name, rev, key, error) => {
    const channel = channels[name], code = errorCode(error), at = now();
    const previous = channel.error;
    channel.failures++; channel.consecutiveFailures++; channel.lastFailureAt = at;
    channel.error = { code, stage: code === 'snapshot-invalid' ? 'snapshot' : name + '-write',
      conversationRef: createHash('sha256').update(String(key)).digest('hex').slice(0, 12), at, revision: rev };
    if (!previous || previous.code !== code || at - previous.at >= 30000) emit({ event: 'failed', channel: name, ...channel.error });
  };
  const channelStatus = name => {
    const channel = channels[name];
    const state = name === 'mirror' && !mirrorEnabled() ? 'disabled'
      : channel.error ? 'failed' : channel.pending ? 'saving' : channel.savedRevision ? 'saved' : 'idle';
    return { ...channel, error: channel.error ? { ...channel.error } : null, state };
  };
  const status = () => {
    const primary = channelStatus('primary'), mirror = channelStatus('mirror');
    const primaryFailed = primary.state === 'failed', mirrorFailed = mirror.state === 'failed';
    let warning = '';
    if (primaryFailed) warning = mirror.state === 'saved' && mirror.savedRevision >= primary.requestedRevision
      ? '默认存储保存失败，额外备份已保存。请重试保存。'
      : '聊天记录尚未完整保存，重启可能丢失未保存内容。请重试保存。';
    else if (mirrorFailed) warning = primary.state === 'saved' && primary.savedRevision >= mirror.requestedRevision
      ? '聊天记录已保存，但额外备份失败。请重试保存。'
      : '额外备份失败，默认存储尚未确认保存完成。请稍后检查或重试。';
    return { primary, mirror, warning, revision };
  };
  const enqueue = (name, rev, key, snapshot) => {
    const channel = channels[name];
    channel.pending++; channel.requestedRevision = rev;
    const task = tails[name].then(async () => {
      channel.attempts++; channel.lastAttemptAt = now();
      try {
        if (name === 'primary') {
          const domain = getDomain();
          if (!domain) throw Object.assign(new Error(), { code: 'storage-unavailable' });
          await domain.table('chat_hist').put('all', snapshot);
        } else {
          const result = await writeMirror(snapshot);
          if (result === false || result?.ok === false) throw Object.assign(new Error(), { code: result?.code ?? 'mirror-write-failed' });
        }
        channel.savedRevision = rev; channel.lastSuccessAt = now();
        if (channel.error) emit({ event: 'recovered', channel: name, revision: rev, at: channel.lastSuccessAt });
        channel.error = null; channel.consecutiveFailures = 0;
      } catch (error) { fail(name, rev, key, error); }
      finally { channel.pending--; }
    });
    tails[name] = task;
    return task;
  };
  return {
    status,
    restoreWatermark(snapshot) {
      const capturedAt = snapshot?.__chatStorage?.capturedAt;
      if (Number.isSafeInteger(capturedAt) && capturedAt > lastCapturedAt) lastCapturedAt = capturedAt;
    },
    persist(key = 'manual-retry') {
      const rev = ++revision;
      const names = mirrorEnabled() ? ['primary', 'mirror'] : ['primary'];
      let snapshot;
      try {
        lastCapturedAt = Math.max(now(), lastCapturedAt + 1);
        snapshot = structuredClone({ ...Object.fromEntries(histories), __chatStorage: { version: 1, capturedAt: lastCapturedAt } });
      }
      catch {
        for (const name of names) {
          channels[name].requestedRevision = rev; channels[name].pending++;
          // Queue the failure so older writes cannot clear a newer snapshot error.
          const task = tails[name].then(() => {
            try { fail(name, rev, key, { code: 'snapshot-invalid' }); }
            finally { channels[name].pending--; }
          });
          tails[name] = task;
        }
        return Promise.all(names.map(name => tails[name])).then(status);
      }
      return Promise.all(names.map(name => enqueue(name, rev, key, snapshot))).then(status);
    },
  };
}
