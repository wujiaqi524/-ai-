import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { IMAGE_GENERATION_TIMEOUT_MS } from './image-timeouts.mjs';

export const RENDERER_KILL_GRACE_MS = 5000;
let rendererActive = false;

function cancelled() {
  const error = Error('Image generation cancelled');
  error.name = 'AbortError';
  return error;
}

// Keep the generator occupied until close confirms process and stream cleanup.
// Rejecting at kill() would let the next render overlap the old process.
export async function runImageRenderer({ exe, args, cwd, env, file, signal, timeoutMs = IMAGE_GENERATION_TIMEOUT_MS, onOutput = () => {} },
  { spawnFn = spawn, existsFn = fs.existsSync } = {}) {
  if (signal?.aborted) throw cancelled();
  if (rendererActive) throw Object.assign(Error('Local image generator is busy'), { code: 'image_busy' });
  rendererActive = true;
  try {
    return await new Promise((resolve, reject) => {
    const child = spawnFn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let stopError;
    let processError;
    let killTimer;
    const kill = force => {
      try { child.kill(force ? 'SIGKILL' : 'SIGTERM'); }
      catch (error) { processError ??= error; }
    };
    const stop = error => {
      if (stopError) return;
      stopError = error;
      clearTimeout(timer);
      killTimer = setTimeout(() => kill(true), RENDERER_KILL_GRACE_MS);
      kill(false);
    };
    const timer = setTimeout(() => {
      const error = Error(`Image rendering timed out after ${timeoutMs} ms`);
      error.code = 'image_render_timeout';
      stop(error);
    }, timeoutMs);
    const abort = () => stop(cancelled());
    const report = (stream, chunk) => { try { onOutput({ stream, text: chunk.toString() }); } catch {} };
    child.stdout?.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-2000); report('stdout', chunk); });
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2000); report('stderr', chunk); });
    // Spawn errors also lead to close; a failed kill may leave the child alive.
    child.on('error', error => { processError ??= error; });
    child.once('close', code => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', abort);
      const diagnostic = [stdout && `renderer stdout: ${stdout}`, stderr && `renderer stderr: ${stderr}`].filter(Boolean).join('; ');
      if (stopError) {
        if (diagnostic) stopError.message += `; ${diagnostic}`;
        return reject(stopError);
      }
      if (processError) return reject(processError);
      if (code !== 0 || !existsFn(file)) return reject(Error(`Image renderer failed: ${code}; ${diagnostic || 'output missing or no diagnostics'}`));
      resolve();
    });
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    });
  } finally { rendererActive = false; }
}
