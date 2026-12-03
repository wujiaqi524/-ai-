import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
const evidence = 'docs/review-20261129/i-03';
const candidateRoot = 'companion/app/work/i03-candidates';
const references = 'companion/app/image-engine/references';
const read = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const blobSha = bytes => hash(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]), 'sha1');
async function fetchCandidate(url, destination) {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    if (!/^image\//iu.test(response.headers.get('content-type') ?? '')) throw Error('Not an image response');
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error.name !== 'TimeoutError' && !['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(error.cause?.code)) throw error;
    // A different transport after a transient Node fetch failure; bounded and no shell interpolation.
    const temporary = destination + '.' + randomUUID() + '.part';
    try {
      const { stdout } = await promisify(execFile)('curl.exe', ['--silent', '--show-error', '--fail', '--location', '--connect-timeout', '10', '--max-time', '35',
        '--output', temporary, '--write-out', '%{content_type}', url], { windowsHide: true, timeout: 40000 });
      if (!/^image\//iu.test(stdout.trim())) throw Error('Fallback response is not an image');
      return await fs.readFile(temporary);
    } finally { await fs.rm(temporary, { force: true }); }
  }
}
const sources = await read(`${references}/90_管理/asset-index.json`);
const sourceSurvey = await read(`${evidence}/source-survey/Henryang777.json`);
const policies = await read(`${evidence}/source-survey/Henryang777-policy-check.json`);
await fs.mkdir(candidateRoot, { recursive: true });
await fs.copyFile(`${evidence}/source-survey/Henryang777-NOTICE.md`, `${candidateRoot}/NOTICE.md`);
const requested = [
  { id: 'AATINF-C70', match: item => /AATINF-C70\./u.test(item.file) },
  { id: 'AATINF-C76', match: item => /AATINF-C76\./u.test(item.file) },
  ...['whale-girl/idle', 'whale-girl-office/idle', 'whale-girl-sport/idle', 'whale-girl-sakura/idle', 'whale-girl-sakura/reading']
    .map(name => ({ id: 'HY-' + name.replace('whale-girl', 'base').replace('/', '-'), remote: `.dsh-plugin/assets/characters/${name}.png` })),
];
let downloaded = 0;
const rows = [];
for (const request of requested) {
  const local = request.match ? sources.find(request.match) : sources.find(item => item.sourceUrl?.endsWith('/' + request.remote));
  if (local) {
    const file = path.join(references, local.file);
    const bytes = await fs.readFile(file);
    const metadata = await sharp(bytes).metadata();
    rows.push({ id: request.id, file: path.resolve(file), reused: true, bytes: bytes.length, sha256: hash(bytes), gitBlobSha: blobSha(bytes),
      width: metadata.width, height: metadata.height, sourceUrl: local.sourceUrl, license: local.license, licenseUrl: local.licenseUrl });
    continue;
  }
  const upstream = sourceSurvey.allImages.find(item => item.path === request.remote);
  if (!upstream) throw Error('Candidate absent from verified upstream tree');
  const url = `https://raw.githubusercontent.com/${policies.repository}/${policies.commit}/${request.remote}`;
  const destination = path.join(candidateRoot, request.id + '.png');
  let bytes;
  try { bytes = await fs.readFile(destination); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    bytes = await fetchCandidate(url, destination);
    if (bytes.length !== upstream.bytes || blobSha(bytes) !== upstream.gitBlobSha) throw Error('Upstream image bytes differ from recorded git blob');
    const metadata = await sharp(bytes).metadata();
    if (metadata.format !== 'png' || !metadata.width || !metadata.height) throw Error('Invalid PNG image');
    const partial = destination + '.' + randomUUID() + '.part';
    await fs.writeFile(partial, bytes, { flag: 'wx' });
    await fs.rename(partial, destination);
    downloaded++;
  }
  if (bytes.length !== upstream.bytes || blobSha(bytes) !== upstream.gitBlobSha) throw Error('Stored candidate differs from source');
  const metadata = await sharp(bytes).metadata();
  rows.push({ id: request.id, file: path.resolve(destination), reused: false, bytes: bytes.length, sha256: hash(bytes),
    gitBlobSha: blobSha(bytes), width: metadata.width, height: metadata.height, sourceUrl: url,
    sourcePage: `https://github.com/${policies.repository}/blob/${policies.commit}/${request.remote}`,
    license: 'Noncommercial character/art use only; retain upstream NOTICE. Enhanced sprites rights belong to the enhancer; code MIT does not make art commercial.',
    licenseUrl: `https://github.com/${policies.repository}/blob/${policies.commit}/NOTICE.md`, commit: policies.commit });
}
const cellWidth = 380, cellHeight = 420, columns = 3;
const sheet = sharp({ create: { width: columns * cellWidth, height: Math.ceil(rows.length / columns) * cellHeight, channels: 4, background: '#f3f6fa' } });
const layers = [];
for (const [index, row] of rows.entries()) {
  const left = index % columns * cellWidth, top = Math.floor(index / columns) * cellHeight;
  layers.push({ input: await sharp(row.file).resize(360, 360, { fit: 'contain', background: '#ffffff' }).png().toBuffer(), left: left + 10, top: top + 10 });
  const text = `<svg width="380" height="40"><text x="12" y="24" font-family="Arial" font-size="16">${row.id} (${row.width}x${row.height})</text></svg>`;
  layers.push({ input: Buffer.from(text), left, top: top + 374 });
}
await sheet.composite(layers).png().toFile(`${evidence}/supplement-candidates.png`);
await fs.writeFile(`${evidence}/supplement-candidates.json`, JSON.stringify({ checkedAt: new Date().toISOString(), state: 'experimental-not-approved', downloaded, reused: rows.filter(item => item.reused).length, assets: rows }, null, 2) + '\n');
console.log(JSON.stringify({ candidates: rows.length, downloaded, reused: rows.filter(item => item.reused).length, formalAssetsAdded: 0, approved: 0, imagesGenerated: 0, qqSends: 0 }));
