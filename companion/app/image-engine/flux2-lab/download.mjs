import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
const ROOT = 'E:/NimuQDock-dsh/companion/app/image-engine/flux2-lab';
const specs = [
  { repo: 'leejet/FLUX.2-klein-4B-GGUF', remote: 'flux-2-klein-4b-Q4_0.gguf', name: 'klein-4b-Q4_0.gguf', size: 2460378560, sha256: 'd1023499ef3f2f82ff7c50e6778495195c1b6cc34835741778868428111f9ff4' },
  { repo: 'unsloth/Qwen3-4B-GGUF', remote: 'Qwen3-4B-Q4_K_M.gguf', name: 'qwen3-4b-Q4_K_M.gguf', size: 2497281312, sha256: 'f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a' },
  { repo: 'Comfy-Org/flux2-dev', remote: 'split_files/vae/flux2-vae.safetensors', name: 'flux2-vae.safetensors', size: 336213556, sha256: 'd64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5' },
];
const manifestPath = path.join(ROOT, 'work/manifest.json');
let files;
if (fs.existsSync(manifestPath)) files = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
else {
  files = [];
  for (const spec of specs) {
    const response = await fetch('https://huggingface.co/api/models/' + spec.repo, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error('Cannot pin model revision: ' + spec.repo);
    const meta = await response.json();
    files.push({ ...spec, revision: meta.sha });
  }
  fs.writeFileSync(manifestPath, JSON.stringify(files, null, 2));
}
async function digest(file) { const hash = crypto.createHash('sha256'); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest('hex'); }
let cooldownUntil = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const chunkSize = 8 * 1024 * 1024;
for (const file of files) {
  const target = path.join(ROOT, 'models', file.name);
  if (fs.existsSync(target)) {
    if (fs.statSync(target).size !== file.size || await digest(target) !== file.sha256) throw Error('Existing model differs; preserved');
    continue;
  }
  const folder = path.join(ROOT, 'work/chunks', file.name);
  fs.mkdirSync(folder, { recursive: true });
  const pending = [], count = Math.ceil(file.size / chunkSize);
  let completed = 0, next = 0;
  for (let index = 0; index < count; index++) {
    const start = index * chunkSize, end = Math.min(file.size - 1, start + chunkSize - 1);
    const part = path.join(folder, String(index).padStart(4, '0'));
    if (fs.existsSync(part) && fs.statSync(part).size === end - start + 1) completed += end - start + 1;
    else pending.push({ index, start, end, part });
  }
  const failures = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < pending.length) {
      const task = pending[next++];
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          if (Date.now() < cooldownUntil) await pause(cooldownUntil - Date.now());
          const existing = fs.existsSync(task.part) ? fs.statSync(task.part).size : 0;
          const size = task.end - task.start + 1;
          if (existing > size) throw Error('Oversized part preserved');
          if (existing === size) { completed += size; break; }
          const start = task.start + existing;
          const host = attempt % 2 ? 'hf-mirror.com' : 'huggingface.co';
          const url = `https://${host}/${file.repo}/resolve/${file.revision}/${file.remote}?download=true&part=${task.index}&fresh=${Date.now()}`;
          const response = await fetch(url, { headers: { Range: `bytes=${start}-${task.end}` }, signal: AbortSignal.timeout(240000) });
          if (response.status === 429) {
            const seconds = Number(response.headers.get('retry-after'));
            cooldownUntil = Date.now() + Math.max(30, Number.isFinite(seconds) && seconds > 0 ? seconds : 120) * 1000;
          }
          if (response.status !== 206 || response.headers.get('content-range') !== `bytes ${start}-${task.end}/${file.size}`) {
            await response.body?.cancel(); throw Error('Range response rejected');
          }
          await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(task.part, { flags: existing ? 'a' : 'w' }));
          if (fs.statSync(task.part).size !== size) throw Error('Incomplete part');
          completed += size;
          fs.writeFileSync(path.join(ROOT, 'download-progress.json'), JSON.stringify({ file: file.name, completedBytes: completed, fileBytes: file.size, updatedAt: new Date().toISOString() }));
          console.log(`${file.name}: ${Math.round(completed / 1048576)}/${Math.round(file.size / 1048576)} MiB`);
          break;
        } catch {
          if (attempt === 5) failures.push(task.index);
          else await pause(Math.min(3000 * (attempt + 1), 15000));
        }
      }
    }
  }));
  if (failures.length) throw Error(`${failures.length} chunks incomplete; preserve files for resume`);
  const assembled = target + '.assembled';
  const output = fs.createWriteStream(assembled);
  for (let index = 0; index < count; index++) {
    for await (const bytes of fs.createReadStream(path.join(folder, String(index).padStart(4, '0')))) {
      if (!output.write(bytes)) await new Promise(resolve => output.once('drain', resolve));
    }
  }
  await new Promise((resolve, reject) => { output.once('error', reject); output.end(resolve); });
  if (fs.statSync(assembled).size !== file.size || await digest(assembled) !== file.sha256) throw Error('Model hash mismatch; not activated');
  fs.renameSync(assembled, target);
  console.log('VERIFIED ' + file.name);
}
fs.writeFileSync(path.join(ROOT, 'work/models-verified.json'), JSON.stringify({ files, verifiedAt: new Date().toISOString(), productionActivated: false }, null, 2));
