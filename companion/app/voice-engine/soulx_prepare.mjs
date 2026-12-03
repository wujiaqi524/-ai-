// Fixed-source SVS experiment. Only fetch verified source files and the SVS weight.
import { readFile, writeFile, mkdir, rename, open, unlink, rmdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const engine = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(engine, 'singing', 'soulx');
const revision = '81aeb3ae772c70093c3de74dc23c92d983801ae4';
const modelRevision = '40493ad90286056c7a9095035164434a79daa8c9';
const modelSize = 2818092278;
const modelHash = '447eaf41f91a6b6659d55e9ec3c9b809221724fb8592aebaec35a23751a5b500';
const runtime = path.join(root, 'runtime', revision);
await mkdir(runtime, { recursive: true });
const status = async data => { const file = path.join(root, 'setup-status.json'); await writeFile(file + '.tmp', JSON.stringify(data, null, 2)); await rename(file + '.tmp', file); };
async function request(url, options = {}) {
  let error;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { const response = await fetch(url, { signal: AbortSignal.timeout(90000), ...options }); if (!response.ok) throw Error(`HTTP ${response.status}`); return response; }
    catch (e) { error = e; }
  }
  throw error;
}
const sha = (buffer, algorithm = 'sha256') => createHash(algorithm).update(buffer).digest('hex');
const tree = JSON.parse(await readFile(path.join(engine, 'singing/cache/soulx-source-tree.json'), 'utf8'));
const files = tree.tree.filter(x => x.type === 'blob' && (x.path.startsWith('soulxsinger/') || ['cli/inference.py', 'LICENSE', 'README.md', 'requirements.txt', 'example/audio/zh_prompt.json'].includes(x.path)));
const records = [];
await status({ stage: 'source', complete: false, sourceRevision: revision, modelRevision, auditoryReview: 'pending' });
try {
  for (const entry of files) {
    const destination = path.join(runtime, entry.path);
    if (!destination.startsWith(runtime + path.sep) || entry.path.includes('..')) throw Error('Invalid source path');
    await mkdir(path.dirname(destination), { recursive: true });
    let bytes;
    try { bytes = await readFile(destination); } catch {}
    const valid = data => data?.length === entry.size && sha(Buffer.concat([Buffer.from(`blob ${entry.size}\0`), data]), 'sha1') === entry.sha;
    if (!valid(bytes)) {
      bytes = Buffer.from(await (await request(`https://raw.githubusercontent.com/Soul-AILab/SoulX-Singer/${revision}/${entry.path}`)).arrayBuffer());
      if (!valid(bytes)) throw Error(`Source checksum mismatch: ${entry.path}`);
      await writeFile(destination + '.part', bytes); await rename(destination + '.part', destination);
    }
    records.push({ path: entry.path, size: entry.size, gitBlobSha1: entry.sha, sha256: sha(bytes) });
  }
  await writeFile(path.join(root, 'source-manifest.json'), JSON.stringify({ repository: 'https://github.com/Soul-AILab/SoulX-Singer', revision, files: records }, null, 2));
  console.log(`Verified ${records.length} source files`);
  const directory = path.join(root, 'models'); await mkdir(directory, { recursive: true });
  const destination = path.join(directory, 'model.pt');
  const fileHash = async file => { const handle = await open(file, 'r'); const hash = createHash('sha256'); try { for await (const chunk of handle.createReadStream()) hash.update(chunk); } finally { await handle.close(); } return hash.digest('hex'); };
  let verified = false;
  try { verified = await fileHash(destination) === modelHash; } catch {}
  if (!verified) {
    const ranges = destination + '.ranges'; await mkdir(ranges, { recursive: true });
    const identity = { modelRevision, modelSize, modelHash };
    try { if (JSON.stringify(JSON.parse(await readFile(path.join(ranges, 'identity.json'), 'utf8'))) !== JSON.stringify(identity)) throw Error('Download identity mismatch'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; await writeFile(path.join(ranges, 'identity.json'), JSON.stringify(identity)); }
    await status({ stage: 'model-download', complete: false, ...identity, auditoryReview: 'pending' });
    const size = 16 * 1024 * 1024;
    const starts = Array.from({ length: Math.ceil(modelSize / size) }, (_, i) => i * size);
    let cursor = 0, done = 0, lastNotice = Date.now();
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (cursor < starts.length) {
        const start = starts[cursor++], end = Math.min(modelSize, start + size) - 1;
        const file = path.join(ranges, `${start}.chunk`);
        let data;
        try { data = await readFile(file); } catch {}
        if (data?.length !== end - start + 1) {
          let error;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const response = await request(`https://hf-mirror.com/Soul-AILab/SoulX-Singer/resolve/${modelRevision}/model.pt?download=true&part=${start}`,
                { headers: { Range: `bytes=${start}-${end}` } });
              if (response.status !== 206 || response.headers.get('content-range') !== `bytes ${start}-${end}/${modelSize}`) { await response.body.cancel(); throw Error('Server refused precise range'); }
              data = Buffer.from(await response.arrayBuffer());
              if (data.length !== end - start + 1) throw Error('Incomplete model range');
              await writeFile(file + '.part', data); await rename(file + '.part', file); error = null; break;
            } catch (e) { error = e; }
          }
          if (error) throw error;
        }
        done += data.length;
        if (Date.now() - lastNotice > 15000) { console.log(`Model ${done}/${modelSize} bytes`); lastNotice = Date.now(); }
      }
    }));
    const output = await open(destination + '.part', 'w'); const hash = createHash('sha256');
    try { for (const start of starts) { const data = await readFile(path.join(ranges, `${start}.chunk`)); hash.update(data); await output.writeFile(data); } }
    finally { await output.close(); }
    if (hash.digest('hex') !== modelHash) throw Error('Assembled model checksum mismatch');
    await rename(destination + '.part', destination);
    for (const start of starts) await unlink(path.join(ranges, `${start}.chunk`));
    await unlink(path.join(ranges, 'identity.json')); await rmdir(ranges);
  }
  await writeFile(path.join(root, 'model-manifest.json'), JSON.stringify({ repository: 'Soul-AILab/SoulX-Singer', revision: modelRevision, file: 'model.pt', size: modelSize, sha256: modelHash, license: 'Apache-2.0' }, null, 2));
  await status({ stage: 'files-verified', complete: true, sourceRevision: revision, modelRevision, auditoryReview: 'pending', generationVerified: false });
  console.log('SVS source and model verified; inference has not yet been tested');
} catch (e) { await status({ stage: 'failed', complete: false, error: e.message, sourceRevision: revision, modelRevision, auditoryReview: 'pending' }); throw e; }
