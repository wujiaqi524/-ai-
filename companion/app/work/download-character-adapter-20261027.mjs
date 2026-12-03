import fs from 'node:fs';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
const root = 'E:/NimuQDock-dsh/companion/app/image-engine/models/';
const files = [
  { name: 'ip-adapter-plus_sd15.safetensors', remote: 'models/ip-adapter-plus_sd15.safetensors', size: 98183288, sha256: 'a1c250be40455cc61a43da1201ec3f1edaea71214865fb47f57927e06cbe4996' },
  { name: 'clip-vision-h.safetensors', remote: 'models/image_encoder/model.safetensors', size: 2528373448, sha256: '6ca9667da1ca9e0b0f75e46bb030f7e011f44f86cbfb8d5a36590fcd7507b030' },
];
async function digest(file) { const hash = crypto.createHash('sha256'); for await (const part of fs.createReadStream(file)) hash.update(part); return hash.digest('hex'); }
for (const file of files) {
  const target = root + file.name, partial = target + '.part';
  if (fs.existsSync(target)) {
    if (fs.statSync(target).size === file.size && await digest(target) === file.sha256) { console.log(file.name + ': already verified'); continue; }
    throw Error('Existing target differs; preserved without overwrite: ' + file.name);
  }
  if (fs.existsSync(partial)) throw Error('Existing partial preserved; inspect before resuming: ' + file.name);
  const response = await fetch('https://huggingface.co/h94/IP-Adapter/resolve/main/' + file.remote, { signal: AbortSignal.timeout(1800000) });
  if (!response.ok) throw Error('Download HTTP ' + response.status + ': ' + file.name);
  let bytes = 0, reportedAt = Date.now();
  const stream = Readable.fromWeb(response.body);
  stream.on('data', chunk => { bytes += chunk.length; if (Date.now() - reportedAt > 20000) { console.log(file.name + ': ' + Math.round(bytes / 1048576) + '/' + Math.round(file.size / 1048576) + ' MiB'); reportedAt = Date.now(); } });
  await pipeline(stream, fs.createWriteStream(partial, { flags: 'wx' }));
  if (bytes !== file.size || await digest(partial) !== file.sha256) throw Error('Download size/hash mismatch: ' + file.name);
  fs.renameSync(partial, target);
  console.log(file.name + ': size and SHA256 verified');
}
console.log('Reference components downloaded and verified. Not activated in production.');
