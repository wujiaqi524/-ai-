// Diagnose automatic song selection without downloading or sending a song.
import { parseArgs } from 'node:util';
import { createMusicSource, summarizeMusicLookup } from './music-source.mjs';
import { readQqMusicAccount, qqMusicAccountStatus } from './music-account.mjs';
import { probeMusicSource } from './music-probe.mjs';

try {
  const { values } = parseArgs({ options: { title: { type: 'string' }, artist: { type: 'string', default: '' }, 'search-only': { type: 'boolean', default: false }, probe: { type: 'boolean', default: false } } });
  if (!values.title?.trim()) throw Error('Usage: node singing-lookup.mjs --title 歌名 [--artist 歌手] [--search-only]');
  const source = createMusicSource({ auth: readQqMusicAccount() });
  const request = { title: values.title, artist: values.artist };
  const result = values['search-only'] ? { status: 'search-completed', songs: await source.search(request) } : await source.lookup(request);
  if (values.probe && result.playable) result.probe = await probeMusicSource(result.playable, { expectedDurationSeconds: result.song.durationSeconds });
  console.log(JSON.stringify({ ...summarizeMusicLookup(result), ...(result.probe ? { probe: result.probe } : {}), account: qqMusicAccountStatus() }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ status: error.code === 'SEARCH_UNAVAILABLE' ? 'search-unavailable' : 'source-check-failed', error: error.message }));
  process.exitCode = 1;
}
