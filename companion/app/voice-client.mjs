// Local generation only. Reuse one client per application process to serialize GPU work.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withDeadline } from './deadline.mjs';
import { readVoiceEngineFiles } from './voice-engine-status.mjs';
import { createVoiceWorker } from './voice-worker-client.mjs';
import { readVoiceProfile, currentVoiceRevision, matchesReviewedVoice } from './voice-profile.mjs';

const engine = fileURLToPath(new URL('./voice-engine/', import.meta.url));
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

function killTree(child) {
  if (!child.pid) return Promise.resolve();
  if (process.platform === 'win32') return new Promise(resolve => {
    const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.once('error', () => { child.kill(); resolve(); });
    killer.once('close', resolve);
  });
  try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  return Promise.resolve();
}

export function createVoiceClient({ engineDir = engine, python = path.join(engineDir, 'env', 'python.exe'),
  worker = path.join(engineDir, 'breeze_job.py'), maxPending = 3, cancelGraceMs = 3000,
  resident = engineDir === engine && process.env.NIMU_VOICE_RESIDENT !== '0',
  residentWorker = path.join(engineDir, 'breeze_worker.py'), idleTimeoutMs = 90000 } = {}) {
  if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 20 || !Number.isInteger(cancelGraceMs) || cancelGraceMs < 0 || cancelGraceMs > 10000) throw new RangeError('Invalid voice queue limits');
  const queue = [];
  let active = null, changingVoice = false;
  const session = resident ? createVoiceWorker({ engineDir, python, worker: residentWorker, killTree, idleTimeoutMs }) : null;

  async function run(job) {
    let child, hardStop, killing, stderr = '';
    const folder = path.join(engineDir, 'breeze', 'jobs', job.id);
    try {
      if (job.beforeStart) await withDeadline(signal => job.beforeStart(signal),
        { timeout: Math.max(1, job.expiresAt - Date.now()), signal: job.signal });
      if (job.cancelled) return;
      await mkdir(folder, { recursive: true });
      if (job.cancelled) return;
      job.stop = () => {
        try { writeFileSync(path.join(folder, 'cancel'), 'cancelled'); } catch { /* Hard stop below is the fallback. */ }
        hardStop ??= setTimeout(() => { killing = session ? session.stop() : killTree(child); }, cancelGraceMs);
      };
      let result;
      const started = Date.now();
      if (session) {
        result = await session.request({ jobId: job.id, text: job.text, delivery: job.delivery, expectedVoice: job.expectedVoice });
      } else {
        child = spawn(python, ['-u', worker], { cwd: engineDir, windowsHide: true,
          detached: process.platform !== 'win32', stdio: ['pipe', 'ignore', 'pipe'],
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8192); });
        const closed = new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', code => resolve(code));
        });
        child.stdin.on('error', () => {}); // A process that exits early may close stdin first.
        child.stdin.end(JSON.stringify({ jobId: job.id, text: job.text, delivery: job.delivery, expectedVoice: job.expectedVoice }));
        const code = await closed;
        clearTimeout(hardStop);
        if (killing) await killing;
        if (job.cancelled) return; // Never return an old result after timeout/cancellation.
        const rawResult = await readFile(path.join(folder, 'result.json'), 'utf8').catch(error => {
          throw new Error(stderr || `Voice worker exited with ${code} without a result`, { cause: error });
        });
        result = JSON.parse(rawResult);
        if (code !== 0 || !result.ok || result.jobId !== job.id) throw new Error(result.error || stderr || 'Voice generation failed');
      }
      clearTimeout(hardStop);
      if (killing) await killing;
      if (job.cancelled) return;
      if (result.record?.text !== job.text) throw new Error('Voice worker returned a different spoken text');
      if (job.expectedVoice && (result.record?.savedVoice?.id !== job.expectedVoice.id
        || result.record?.savedVoice?.sha256 !== job.expectedVoice.sha256
        || result.record?.selectionRevision !== job.expectedVoice.revision)) throw Error('Voice selection changed during generation');
      const audio = await realpath(result.record.audio);
      const output = await realpath(path.join(engineDir, 'breeze', 'output', 'app-job-' + job.id));
      if (!inside(output, audio) || path.extname(audio).toLowerCase() !== '.wav' || result.record.voiceMode !== 'saved-reference') throw new Error('Invalid voice result');
      job.resolve({ ...result.record, audio, jobId: job.id, workerElapsedMs: Date.now() - started,
        queueWaitMs: started - job.receivedAt });
    } catch (error) {
      if (session) {
        try { await session.stop(); } catch (cleanup) { error = cleanup; }
      }
      if (!job.cancelled) job.reject(error);
    } finally {
      clearTimeout(hardStop);
      job.finish();
    }
  }

  function pump() {
    if (active || !queue.length) return;
    active = queue.shift();
    const job = active;
    run(job).finally(() => { active = null; pump(); });
  }

  return {
    status() {
      return { active: Boolean(active), waiting: queue.length, capacity: maxPending,
        ...(session ? { worker: session.status() } : {}) };
    },
    async close() {
      if (active || queue.length) throw Error('Voice queue is busy');
      await session?.stop();
    },
    async withIdleChange(commit) {
      if (changingVoice || active || queue.length) throw Error('语音正在生成或排队，请结束后再切换音色');
      changingVoice = true;
      try { await session?.stop(); return await commit(); }
      finally { changingVoice = false; }
    },
    async synthesize(text, { delivery = 'chat', signal, timeoutMs = 120000, beforeStart, voiceProfile } = {}) {
      if (changingVoice) throw Error('正在切换音色，请稍后再试');
      if (engineDir === engine && !readVoiceEngineFiles().ready) throw new Error('Local voice runtime files are missing or unavailable');
      if (typeof text !== 'string' || !text.trim() || [...text].length > 300) throw new TypeError('Voice text must contain 1-300 characters');
      if (!['chat', 'playful', 'caring'].includes(delivery)) throw new TypeError('Invalid voice delivery');
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) throw new RangeError('Invalid voice timeout');
      signal?.throwIfAborted();
      if (queue.length + Number(Boolean(active)) >= maxPending) throw new Error('Voice queue is full');
      return new Promise((resolve, reject) => {
        const profile = engineDir === engine ? voiceProfile ?? readVoiceProfile() : voiceProfile ?? null;
        if (voiceProfile && !matchesReviewedVoice(profile?.voice, 'speech', profile)) { reject(Error('Invalid selected voice')); return; }
        const job = { id: randomUUID(), text, delivery, resolve, reject, cancelled: false, beforeStart, signal,
          expectedVoice: profile?.voice ? { id: profile.voice.id, sha256: profile.voice.sha256, revision: currentVoiceRevision(profile),
            ...(profile.personalScope ? { scope: profile.personalScope } : {}) } : undefined,
          receivedAt: Date.now(), expiresAt: Date.now() + timeoutMs };
        const cancel = reason => {
          if (job.cancelled) return;
          job.cancelled = true;
          reject(reason);
          job.finish();
          const index = queue.indexOf(job);
          if (index !== -1) queue.splice(index, 1);
          job.stop?.();
        };
        const aborted = () => cancel(signal.reason ?? new DOMException('Voice cancelled', 'AbortError'));
        const timer = setTimeout(() => cancel(new DOMException('Voice generation timed out', 'TimeoutError')), timeoutMs);
        job.finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', aborted); };
        signal?.addEventListener('abort', aborted, { once: true });
        queue.push(job);
        pump();
      });
    },
  };
}

// Import this shared instance in the chat adapter; it has no startup side effects.
export const voiceClient = createVoiceClient();
