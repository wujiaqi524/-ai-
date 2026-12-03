import test from 'node:test';
import assert from 'node:assert/strict';
import { createMusicSource, matchSongs, summarizeMusicLookup } from '../companion/app/music-source.mjs';

const song = (mid, name = '安静', artist = '周杰伦') => ({ mid, name, singer: [{ name: artist }], file: { strMediaMid: 'media1' }, interval: 300, pay: { pay_play: 1 } });
const search = rows => ({ 'music.search.SearchCgiService': { data: { body: { song: { list: rows } } } } });
const playable = purl => ({ req_0: { data: { midurlinfo: [{ purl }] } } });
function fixture(responses, options = {}) {
  const requests = [];
  const client = createMusicSource({ ...options, fetchFn: async (url, init) => {
    requests.push({ url, init });
    assert.ok(['u.y.qq.com', 'c.y.qq.com'].includes(new URL(url).hostname));
    assert.ok(responses.length, 'Unexpected additional request');
    const data = responses.shift();
    if (data instanceof Error) throw data;
    return { ok: true, text: async () => JSON.stringify(data) };
  } });
  return { client, requests };
}

test('filters unrelated titles and other singers, and prefers exact studio title', async () => {
  const { client } = fixture([search([song('wrong', '安静了'), song('cover', '安静', '其他歌手'),
    song('live', '安静 (Live)'), song('original'), song('original')])]);
  const songs = await client.search({ title: '安静', artist: '周杰伦' });
  assert.deepEqual(songs.map(row => row.id), ['original', 'live']);
  assert.equal(matchSongs(songs, { title: '不存在' }).length, 0);
});

test('resolves available source but does not expose its token or fetch audio', async () => {
  const { client, requests } = fixture([search([song('original')]), playable('M500media1.mp3?vkey=private-fixture')]);
  const result = await client.lookup({ title: '安静', artist: '周杰伦' });
  assert.equal(result.status, 'source-resolved');
  assert.equal(requests.length, 2);
  const summary = summarizeMusicLookup(result);
  assert.equal(summary.sourceUrlResolved, true);
  assert.equal(summary.hasUsableSource, false);
  assert.equal(summary.audioDownloaded, false);
  assert.ok(!JSON.stringify(summary).includes('private-fixture'));
});

test('ambiguity requires selection and does not select an arbitrary singer', async () => {
  const { client, requests } = fixture([search([song('a', '安静', '歌手甲'), song('b', '安静', '歌手乙')])]);
  assert.equal((await client.lookup({ title: '安静' })).status, 'needs-selection');
  assert.equal(requests.length, 1);
});

test('unavailable source is explicit, and hostile returned hosts are not accepted', async () => {
  for (const first of ['', 'https://invalid.example/audio.mp3', '//invalid.example/audio.mp3']) {
    const { client, requests } = fixture([search([song('original')]), playable(first), playable('')]);
    const result = await client.lookup({ title: '安静', artist: '周杰伦' });
    assert.equal(result.status, 'source-unavailable');
    assert.equal(requests.length, 3);
  }
});

test('uses the alternate metadata endpoint after a provider failure', async () => {
  const { client, requests } = fixture([Error('HTTP failure'), { data: { song: { list: [song('original')] } } }]);
  assert.equal((await client.search({ title: '安静', artist: '周杰伦' }))[0].id, 'original');
  assert.equal(new URL(requests[1].url).hostname, 'c.y.qq.com');
});

test('empty primary results try the alternate search before declaring a song missing', async () => {
  const { client, requests } = fixture([search([]), { code: 0, data: { song: { list: [song('original')] } } }]);
  assert.equal((await client.search({ title: '安静', artist: '周杰伦' }))[0].id, 'original');
  assert.equal(requests.length, 2);
});

test('empty primary plus failed alternate is unavailable, never song not-found', async () => {
  const { client } = fixture([search([]), Error('HTTP 500')]);
  await assert.rejects(client.lookup({ title: '安静', artist: '周杰伦' }), { code: 'SEARCH_UNAVAILABLE' });
});

test('provider rejection cannot be mistaken for a successful list', async () => {
  const { client } = fixture([{ code: 0, 'music.search.SearchCgiService': { code: 500, data: { body: { song: { list: [song('wrong')] } } } } },
    { code: 0, data: { song: { list: [song('original')] } } }]);
  assert.equal((await client.search({ title: '安静', artist: '周杰伦' }))[0].id, 'original');
});

test('cancelled requests never start; a stuck response body is bounded without retry', async () => {
  let calls = 0;
  const client = createMusicSource({ timeoutMs: 20, fetchFn: async () => {
    calls++;
    return { ok: true, text: () => new Promise(() => {}) };
  } });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(client.lookup({ title: '安静' }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls, 0);
  await assert.rejects(client.lookup({ title: '安静' }), { name: 'TimeoutError' });
  assert.equal(calls, 1);
});
