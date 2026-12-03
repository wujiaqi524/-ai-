// Bounded streaming download used by local model preparation. No automatic execution.
import { parseArgs } from 'node:util';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const { values } = parseArgs({ options: { url: { type: 'string' }, output: { type: 'string' }, bytes: { type: 'string' }, sha256: { type: 'string' } } });
const url = new URL(values.url);
if (url.protocol !== 'https:' || !['hf-mirror.com', 'huggingface.co', 'github.com'].includes(url.hostname) || url.username || url.password) throw Error('Untrusted download source');
const expected = Number(values.bytes);
if (!Number.isSafeInteger(expected) || expected < 1 || !/^[0-9a-f]{64}$/.test(values.sha256)) throw Error('Invalid download identity');
const response = await fetch(url, { signal: AbortSignal.timeout(240000) });
if (!response.ok) throw Error(`Download HTTP ${response.status}`);
const file = await open(values.output, 'w');
let bytes = 0, lastNotice = Date.now();
const hash = createHash('sha256');
try {
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > expected) throw Error('Download exceeds expected size');
    hash.update(chunk);
    await file.writeFile(chunk);
    if (Date.now() - lastNotice > 15000) { console.log(`Downloaded ${bytes}/${expected} bytes`); lastNotice = Date.now(); }
  }
  if (bytes !== expected || hash.digest('hex') !== values.sha256) throw Error('Download verification failed');
} finally { await file.close(); }
console.log(JSON.stringify({ verified: true, bytes }));
