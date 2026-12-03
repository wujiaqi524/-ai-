// One owned local process tree; no network service is started until requested.
import { spawn } from 'node:child_process';

export const VOICE_WORKER_VERSION = 'voice-resident-20261130a';
export function createVoiceWorker({ engineDir, python, worker, killTree, idleTimeoutMs = 90000, spawnProcess = spawn }) {
  if (!Number.isInteger(idleTimeoutMs) || idleTimeoutMs < 1 || idleTimeoutMs > 600000) throw new RangeError('Invalid voice idle timeout');
  let current, idleTimer, stopping, cleanupFailed = false;
  const state = { starts: 0, completed: 0, lastElapsedMs: null, lastFailure: null };
  async function stop() {
    clearTimeout(idleTimer);
    if (stopping) return stopping;
    const w = current;
    if (!w) return;
    current = null;
    w.pending?.reject(Error('Voice worker stopped'));
    stopping = (async () => {
      await killTree(w.child);
      await Promise.race([w.ended, new Promise((_, reject) => {
        const timer = setTimeout(() => reject(Error('Voice worker cleanup timed out')), 4000);
        w.ended.finally(() => clearTimeout(timer));
      })]);
    })();
    try { await stopping; }
    catch (error) { cleanupFailed = true; throw error; }
    finally { stopping = null; }
  }
  function ensure() {
    if (current) return current;
    const child = spawnProcess(python, ['-u', worker], { cwd: engineDir, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    let ended;
    const w = current = { child, pending: null, buffer: '', ended: new Promise(resolve => { ended = resolve; }) };
    state.starts++;
    function broken(message) {
      if (current !== w) return;
      state.lastFailure = message;
      w.pending?.reject(Error(message));
      w.pending = null;
      // Keep this instance until request() has reaped its whole process tree.
      w.broken = true;
    }
    child.stderr.on('data', () => {}); // Never expose native diagnostics/private paths.
    child.stdin.on('error', () => broken('Voice worker pipe failed'));
    child.once('error', () => { broken('Voice worker unavailable'); ended(); });
    child.once('close', () => { broken('Voice worker exited'); ended(); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (w.broken) return;
      w.buffer += chunk;
      if (w.buffer.length > 65536) return broken('Invalid voice worker response');
      let end;
      while ((end = w.buffer.indexOf('\n')) >= 0 && !w.broken) {
        const line = w.buffer.slice(0, end); w.buffer = w.buffer.slice(end + 1);
        try {
          const result = JSON.parse(line), pending = w.pending;
          if (!pending || result.jobId !== pending.id || typeof result.ok !== 'boolean') throw Error();
          w.pending = null;
          pending.resolve(result);
        } catch { broken('Invalid voice worker response'); }
      }
    });
    return w;
  }
  return {
    status: () => ({ version: VOICE_WORKER_VERSION, running: Boolean(current && !current.broken),
      idleTimeoutMs, ...state }),
    stop,
    async request(request) {
      clearTimeout(idleTimer);
      if (stopping) await stopping;
      if (cleanupFailed) throw Error('Voice worker cleanup failed; restart required');
      if (current?.broken) await stop();
      const w = ensure();
      if (w.pending) throw Error('Voice worker is busy');
      const started = Date.now();
      try {
        const result = await new Promise((resolve, reject) => {
          w.pending = { id: request.jobId, resolve, reject };
          w.child.stdin.write(JSON.stringify(request) + '\n', error => { if (error) reject(Error('Voice worker pipe failed')); });
        });
        if (w.broken) throw Error('Invalid voice worker response');
        if (!result.ok) throw Error(result.error || 'Voice generation failed');
        state.completed++;
        state.lastElapsedMs = Date.now() - started;
        state.lastFailure = null;
        return result;
      } catch (error) {
        state.lastFailure = 'generation-failed';
        await stop();
        throw error;
      } finally {
        if (current === w) {
          idleTimer = setTimeout(() => { stop().catch(() => { state.lastFailure = 'cleanup-failed'; }); }, idleTimeoutMs);
          idleTimer.unref();
        }
      }
    },
  };
}
