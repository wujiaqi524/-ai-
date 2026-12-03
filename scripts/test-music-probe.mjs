import test from 'node:test';
import assert from 'node:assert/strict';
import { audioHeaderInfo, probeMusicSource } from '../companion/app/music-probe.mjs';

const playable = { url: 'https://dl.stream.qqmusic.qq.com/fixture.m4a?token=private-fixture' };

function mp4Header(seconds) {
  const ftyp = Buffer.alloc(16); ftyp.writeUInt32BE(16); ftyp.write('ftyp', 4); ftyp.write('M4A ', 8);
  const mvhd = Buffer.alloc(108); mvhd.writeUInt32BE(108); mvhd.write('mvhd', 4);
  mvhd.writeUInt32BE(1000, 20); mvhd.writeUInt32BE(seconds * 1000, 24);
  return Buffer.concat([ftyp, mvhd]);
}

test('recognizes a synthetic container timeline, rejects error HTML, and does not equate it to song identity', () => {
  const result = audioHeaderInfo(mp4Header(334));
  assert.equal(result.durationSeconds, 334);
  assert.equal(result.format, 'mp4-audio-container');
  assert.equal(audioHeaderInfo(Buffer.from('<html>not audio</html>')).audioHeaderRecognized, false);
  assert.equal(audioHeaderInfo(Buffer.from('ID3fixture')).format, 'mp3');
});

test('reads at most 64KiB then cancels even when the server ignores Range; never sends account cookies', async () => {
  let cancelled = false, calls = 0;
  const result = await probeMusicSource(playable, { fetchFn: async (url, options) => {
    calls++;
    assert.equal(options.headers.Range, 'bytes=0-65535');
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(options.redirect, 'error');
    return { ok: true, status: 200, headers: new Headers(), body: { getReader: () => ({
      read: async () => ({ done: false, value: Buffer.concat([mp4Header(334), Buffer.alloc(100000)]) }),
      cancel: async () => { cancelled = true; },
    }) } };
  }, expectedDurationSeconds: 334 });
  assert.equal(result.bytesInspected, 65536);
  assert.equal(result.durationMatchesMetadata, true);
  assert.equal(result.fullRecordingVerified, false);
  assert.equal(result.recordingSaved, false);
  assert.equal(calls, 1); assert.ok(cancelled);
  assert.ok(!JSON.stringify(result).includes('private-fixture'));
});

test('cannot mistake a shorter timeline for the requested full recording', async () => {
  let read = false;
  const result = await probeMusicSource(playable, { expectedDurationSeconds: 334, fetchFn: async () => ({
    ok: true, status: 206, headers: new Headers({ 'content-range': 'bytes 0-123/1234567' }),
    body: { getReader: () => ({ read: async () => read ? { done: true } : (read = true, { done: false, value: mp4Header(30) }), cancel: async () => {} }) },
  }) });
  assert.equal(result.durationMatchesMetadata, false);
  assert.equal(result.sizeBytes, 1234567);
  assert.equal(result.chorusVerified, false);
});

test('blocks other hosts before transport and bounds an uncooperative body', async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls++;
    return { ok: true, status: 200, headers: new Headers(), body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) } };
  };
  await assert.rejects(probeMusicSource({ url: 'https://invalid.example/audio' }, { fetchFn }), /allowed audio host/);
  assert.equal(calls, 0);
  await assert.rejects(probeMusicSource(playable, { fetchFn, timeoutMs: 20 }), { name: 'TimeoutError' });
});
