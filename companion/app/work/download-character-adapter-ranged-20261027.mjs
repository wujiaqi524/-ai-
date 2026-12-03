import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
const root = 'E:/NimuQDock-dsh/companion/app/image-engine/';
const chunkSize = 8 * 1024 * 1024;
const files = [
  { name: 'ip-adapter-plus_sd15.safetensors', remote: 'models/ip-adapter-plus_sd15.safetensors', size: 98183288, sha256: 'a1c250be40455cc61a43da1201ec3f1edaea71214865fb47f57927e06cbe4996' },
  { name: 'clip-vision-h.safetensors', remote: 'models/image_encoder/model.safetensors', size: 2528373448, sha256: '6ca9667da1ca9e0b0f75e46bb030f7e011f44f86cbfb8d5a36590fcd7507b030' },
];
async function digest(file) { const hash = crypto.createHash('sha256'); for await (const part of fs.createReadStream(file)) hash.update(part); return hash.digest('hex'); }
for (const file of files) {
  const target = root + 'models/' + file.name;
  if (fs.existsSync(target)) {
    if (fs.statSync(target).size === file.size && await digest(target) === file.sha256) { console.log(file.name + ': already verified'); continue; }
    throw Error('Existing final file differs and was preserved');
  }
  const folder = root + 'tmp/component-chunks/' + file.name;
  fs.mkdirSync(folder, { recursive: true });
  const count = Math.ceil(file.size / chunkSize), partial = target + '.part';
  let next = 0, completed = 0, lastReport = Date.now();
  const failedChunks = [];
  const pending = [];
  for (let index = 0; index < count; index++) {
    const start = index * chunkSize, end = Math.min(file.size - 1, start + chunkSize - 1), expected = end - start + 1;
    const part = path.join(folder, String(index).padStart(4, '0'));
    if (!fs.existsSync(part) && fs.existsSync(partial) && fs.statSync(partial).size > end) await pipeline(fs.createReadStream(partial, { start, end }), fs.createWriteStream(part, { flags: 'wx' }));
    if (fs.existsSync(part) && fs.statSync(part).size === expected) completed += expected;
    else pending.push({ index, start, end, expected, part });
  }
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < pending.length) {
      const task = pending[next++];
      let done = false;
      for (let attempt = 0; attempt < 4 && !done; attempt++) {
        try {
          const existing = fs.existsSync(task.part) ? fs.statSync(task.part).size : 0;
          if (existing > task.expected) throw Error('Oversized partial preserved for inspection');
          if (existing === task.expected) { done = true; completed += task.expected; break; }
          const rangeStart = task.start + existing;
          const host = attempt < 2 ? 'huggingface.co' : 'hf-mirror.com';
          const response = await fetch('https://' + host + '/h94/IP-Adapter/resolve/main/' + file.remote + '?download=true&chunk=' + task.index + '&fresh=' + Date.now(), { headers: { Range: 'bytes=' + rangeStart + '-' + task.end }, signal: AbortSignal.timeout(240000) });
          if (response.status !== 206 || response.headers.get('content-range') !== 'bytes ' + rangeStart + '-' + task.end + '/' + file.size) { await response.body?.cancel(); throw Error('Range response invalid'); }
          await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(task.part, { flags: existing ? 'a' : 'w' }));
          if (fs.statSync(task.part).size !== task.expected) throw Error('Chunk size mismatch');
          done = true; completed += task.expected;
          if (Date.now() - lastReport > 15000) { console.log(file.name + ': ' + Math.round(completed / 1048576) + '/' + Math.round(file.size / 1048576) + ' MiB'); lastReport = Date.now(); }
        } catch {
          if (attempt === 3) { failedChunks.push(task.index); console.log(file.name + ': chunk ' + task.index + ' failed; other chunks continue, all progress retained'); }
        }
      }
    }
  }));
  if (failedChunks.length) throw Error(failedChunks.length + ' chunks need resuming; no final model was activated');
  const assembled = target + '.assembled';
  const output = fs.createWriteStream(assembled);
  for (let index = 0; index < count; index++) {
    const part = path.join(folder, String(index).padStart(4, '0'));
    for await (const chunk of fs.createReadStream(part)) if (!output.write(chunk)) await new Promise(resolve => output.once('drain', resolve));
  }
  await new Promise((resolve, reject) => { output.once('error', reject); output.end(resolve); });
  if (fs.statSync(assembled).size !== file.size || await digest(assembled) !== file.sha256) throw Error('Final official SHA256 verification failed; not activated');
  fs.renameSync(assembled, target);
  console.log(file.name + ': official size and SHA256 verified');
}
console.log('Both reference components verified. Production activation still requires a valid local preview.');
