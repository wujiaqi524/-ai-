// Read a bounded audio header only. Never saves a recording or returns a signed URL.
import { withDeadline } from './deadline.mjs';
import { trustedMusicUrl } from './music-source.mjs';

export function audioHeaderInfo(bytes) {
  const data = Buffer.from(bytes);
  let format = null, durationSeconds = null;
  if (data.length >= 12 && data.toString('ascii', 4, 8) === 'ftyp') format = 'mp4-audio-container';
  else if (data.subarray(0, 3).toString() === 'ID3' || (data[0] === 255 && (data[1] & 224) === 224)) format = 'mp3';
  else if (data.subarray(0, 4).toString() === 'fLaC') format = 'flac';
  else if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') format = 'wav';
  if (format === 'mp4-audio-container') {
    // mvhd describes the container timeline; it does not prove content, song identity or chorus location.
    for (let at = data.indexOf('mvhd'); at >= 4; at = data.indexOf('mvhd', at + 4)) {
      const size = data.readUInt32BE(at - 4), version = data[at + 4];
      if (size < 32 || at - 4 + size > data.length) continue;
      let scale, duration;
      if (version === 0 && at + 24 <= data.length) {
        scale = data.readUInt32BE(at + 16); duration = data.readUInt32BE(at + 20);
      } else if (version === 1 && size >= 40 && at + 36 <= data.length) {
        scale = data.readUInt32BE(at + 24); duration = Number(data.readBigUInt64BE(at + 28));
      }
      if (scale > 0 && duration > 0 && duration / scale < 86400) { durationSeconds = duration / scale; break; }
    }
  }
  return { format, durationSeconds, audioHeaderRecognized: format !== null };
}

export async function probeMusicSource(playable, { fetchFn = globalThis.fetch, signal, timeoutMs = 10000, expectedDurationSeconds = null } = {}) {
  const url = trustedMusicUrl(playable?.url);
  if (!url) throw Error('Music source is not on an allowed audio host');
  const maxBytes = 65536;
  return withDeadline(async requestSignal => {
    let response;
    try {
      response = await fetchFn(url, { headers: { Range: `bytes=0-${maxBytes - 1}`, Referer: 'https://y.qq.com/' },
        redirect: 'error', signal: requestSignal });
    } catch { requestSignal.throwIfAborted(); throw Error('Audio header request failed'); }
    if (!response.ok || !response.body) throw Error('Audio header unavailable');
    const reader = response.body.getReader();
    const chunks = []; let bytes = 0;
    try {
      while (bytes < maxBytes) {
        const item = await reader.read();
        if (item.done) break;
        const chunk = Buffer.from(item.value).subarray(0, maxBytes - bytes);
        chunks.push(chunk); bytes += chunk.length;
      }
    } finally {
      // Terminate even if a server ignored Range and tried to stream the whole recording.
      Promise.resolve(reader.cancel()).catch(() => {});
    }
    const header = audioHeaderInfo(Buffer.concat(chunks));
    const contentRange = response.headers.get('content-range') ?? '';
    const match = /^bytes 0-\d+\/(\d+)$/u.exec(contentRange);
    const size = match ? Number(match[1]) : null;
    const comparable = Number.isFinite(expectedDurationSeconds) && expectedDurationSeconds > 0 && header.durationSeconds !== null;
    return { reachable: true, httpStatus: response.status, bytesInspected: bytes, sizeBytes: Number.isSafeInteger(size) ? size : null,
      ...header, durationMatchesMetadata: comparable ? Math.abs(header.durationSeconds - expectedDurationSeconds) <= 3 : null,
      fullRecordingVerified: false, decodedAudioVerified: false, versionVerified: false, chorusVerified: false,
      recordingSaved: false, singingGenerated: false };
  }, { timeout: timeoutMs, signal, message: 'Audio header check timed out' });
}
