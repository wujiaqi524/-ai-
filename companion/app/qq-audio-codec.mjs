// Isolate native/WASM decoding from the host event loop so cancellation can stop it.
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../dsh-home/profiles/web/node_modules/dsh-self/package.json', import.meta.url));
try {
  const codec = require('silk-wasm'), input = Buffer.from(workerData);
  if (!codec.isSilk(input)) {
    parentPort.postMessage({ ok: true, bytes: input, format: 'original' });
  } else {
    const duration = codec.getDuration(input);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 60000) throw Object.assign(new Error(), { code: 'audio-too-long' });
    const decoded = await codec.decode(input, 16000), pcm = Buffer.from(decoded.data);
    if (!pcm.length || pcm.length > 16000 * 2 * 60 || decoded.duration > 60000) throw Object.assign(new Error(), { code: 'audio-too-long' });
    const wav = Buffer.alloc(44 + pcm.length);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
    parentPort.postMessage({ ok: true, bytes: wav, format: 'silk-to-wav' });
  }
} catch (error) { parentPort.postMessage({ ok: false, code: error?.code === 'audio-too-long' ? error.code : 'decode-failed' }); }
