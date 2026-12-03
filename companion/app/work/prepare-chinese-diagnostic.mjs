// Local diagnostic acquisition. Do not print signed URLs or account data.
import { createMusicSource, trustedMusicUrl } from '../music-source.mjs';
import { readQqMusicAccount } from '../music-account.mjs';
import { mkdir, writeFile, rename, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const directory = new URL('../voice-engine/singing/diagnostics/chinese-an-jing/', import.meta.url);
await mkdir(directory, { recursive: true });
const output = new URL('source.m4a', directory);
try { await access(output); console.log('Existing recording retained'); process.exit(0); } catch {}
try {
  const source = createMusicSource({ auth: readQqMusicAccount(), timeoutMs: 15000 });
  const song = { id: '000amRvH3wxv56', title: '安静', artist: '周杰伦', album: '范特西', durationSeconds: 334 };
  const playable = await source.resolve(song);
  if (!playable || !trustedMusicUrl(playable.url)) throw Error('source-unavailable');
  const response = await fetch(playable.url, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error(`Audio HTTP ${response.status}`);
  const expected = Number(response.headers.get('content-length'));
  if (!expected || expected > 30 * 1024 * 1024) throw Error('Unexpected source size');
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length !== expected || data.subarray(4, 8).toString() !== 'ftyp') throw Error('Invalid or incomplete M4A');
  await writeFile(new URL('source.m4a.part', directory), data, { flag: 'wx' });
  await rename(new URL('source.m4a.part', directory), output);
  await writeFile(new URL('download.json', directory), JSON.stringify({ song, provider: 'qqmusic', accountUsed: playable.accountUsed,
    page: 'https://y.qq.com/n/ryqq/songDetail/000amRvH3wxv56', bytes: data.length,
    localSha256: createHash('sha256').update(data).digest('hex'), hashAuthority: 'local-identity-only',
    decodedAudioVerified: false, downloadedAt: new Date().toISOString(), purpose: 'local-diagnostic-only' }, null, 2));
  console.log(JSON.stringify({ downloaded: true, bytes: data.length, decodedAudioVerified: false }));
} catch (error) {
  console.error(JSON.stringify({ downloaded: false, reason: /^(Audio HTTP \d+|source-unavailable|Unexpected source size|Invalid or incomplete M4A)$/.test(error.message) ? error.message : 'Source request or local save failed' }));
  process.exitCode = 1;
}
