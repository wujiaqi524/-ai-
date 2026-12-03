// Song metadata and playable-source resolution only. No audio download or sending.
import { withDeadline } from './deadline.mjs';

const API = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const SEARCH = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
const canonical = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '').trim();
const baseTitle = value => canonical(String(value).replace(/[（(][^()（）]*[)）]/gu, ''));
const validId = value => typeof value === 'string' && /^[A-Za-z0-9]{1,64}$/u.test(value);

function normalizeSong(row) {
  const artists = (Array.isArray(row.singer) ? row.singer : []).map(singer => String(singer.name ?? '').trim()).filter(Boolean);
  return { id: String(row.mid ?? row.songmid ?? ''), title: String(row.name ?? row.title ?? row.songname ?? '').trim(),
    artists, artist: artists.join('/'), mediaId: String(row.file?.strMediaMid ?? row.strMediaMid ?? ''),
    album: String(row.album?.name ?? row.albumname ?? ''), subtitle: String(row.subtitle ?? ''),
    durationSeconds: Number(row.interval) || 0, free: Number(row.pay?.pay_play ?? row.pay?.payplay ?? 1) === 0 };
}

export function matchSongs(songs, { title, artist = '' }) {
  const wanted = canonical(title), singer = canonical(artist);
  const seen = new Set();
  return songs.filter(song => {
    if (!validId(song.id) || seen.has(song.id) || !wanted) return false;
    if (canonical(song.title) !== wanted && baseTitle(song.title) !== wanted) return false;
    if (singer && !song.artists.some(name => canonical(name) === singer)) return false;
    seen.add(song.id);
    return true;
  }).sort((left, right) => Number(canonical(right.title) === wanted) - Number(canonical(left.title) === wanted));
}

export function trustedMusicUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, 'https://dl.stream.qqmusic.qq.com/');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || !/^(?:[a-z0-9-]+\.)*stream\.qqmusic\.qq\.com$/iu.test(url.hostname)) return null;
    url.protocol = 'https:';
    return url.href;
  } catch { return null; }
}

export function createMusicSource({ fetchFn = globalThis.fetch, timeoutMs = 8000, auth = null } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new RangeError('Invalid music-source timeout');
  if (auth && (!/^\d{1,20}$/u.test(String(auth.uin)) || typeof auth.cookie !== 'string' || /[\r\n]/u.test(auth.cookie)
      || (auth.key !== undefined && (typeof auth.key !== 'string' || /[\r\n]/u.test(auth.key))))) throw new TypeError('Invalid supplied music account');
  const comm = { uin: auth ? Number(auth.uin) : 0, format: 'json', ct: 24, cv: 0, platform: 'yqq.json',
    ...(auth?.key ? { authst: auth.key } : {}) };
  const headers = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://y.qq.com/', ...(auth ? { Cookie: auth.cookie } : {}) };

  async function json(url, body, signal) {
    return withDeadline(async requestSignal => {
      const response = await fetchFn(url, { method: body ? 'POST' : 'GET', headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: requestSignal });
      if (!response.ok) throw Error(`Music source HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > 2 * 1024 * 1024) throw Error('Music metadata response too large');
      try { return JSON.parse(text); } catch { throw Error('Music provider returned invalid JSON'); }
    }, { timeout: timeoutMs, signal, message: 'Music source timed out' });
  }

  async function search({ title, artist = '' }, { signal } = {}) {
    if (typeof title !== 'string' || !title.trim() || title.length > 100 || typeof artist !== 'string' || artist.length > 100) throw new TypeError('Use a song title and optional artist');
    const query = [artist.trim(), title.trim()].filter(Boolean).join(' ');
    let list, primaryEmpty = false;
    try {
      // The public web search uses a module-named envelope in the GET data parameter.
      // A desktop-style POST can return code 0 with an empty list for the same query.
      const module = 'music.search.SearchCgiService';
      const url = API + '?data=' + encodeURIComponent(JSON.stringify({ [module]: { module, method: 'DoSearchForQQMusicDesktop',
        param: { query, num_per_page: 5, page_num: 1, search_type: 0 } } }));
      const response = await json(url, null, signal);
      const result = response[module];
      if ((response.code != null && response.code !== 0) || (result?.code != null && result.code !== 0)) throw Error('Music search provider rejected request');
      list = result?.data?.body?.song?.list;
      if (!Array.isArray(list)) throw Error('Invalid music search response');
      if (list.length === 0) {
        primaryEmpty = true;
        throw Error('Primary search returned no rows');
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (error.name === 'TimeoutError') throw error;
      const url = new URL(SEARCH);
      for (const [key, value] of Object.entries({ w: query, format: 'json', n: '20', p: '1', new_json: '1', t: '0' })) url.searchParams.set(key, value);
      let response;
      try { response = await json(url.href, null, signal); }
      catch (fallbackError) {
        signal?.throwIfAborted();
        if (fallbackError.name === 'TimeoutError') throw fallbackError;
        const unavailable = Error(primaryEmpty ? '主搜索返回空列表，备用接口不可用，暂不能确认是否找到歌曲' : '歌曲搜索服务暂时不可用');
        unavailable.code = 'SEARCH_UNAVAILABLE';
        throw unavailable;
      }
      if (response.code != null && response.code !== 0) {
        const rejected = Error('备用搜索接口拒绝请求'); rejected.code = 'SEARCH_UNAVAILABLE'; throw rejected;
      }
      list = response.data?.song?.list;
      if (!Array.isArray(list)) throw Error('Music search unavailable');
    }
    return matchSongs(list.filter(row => row && typeof row === 'object').map(normalizeSong), { title, artist });
  }

  async function resolve(song, { signal } = {}) {
    if (!validId(song?.id)) throw new TypeError('Invalid song identity');
    const filenames = validId(song.mediaId) ? [`M500${song.mediaId}.mp3`, ''] : [''];
    for (const filename of filenames) {
      const param = { guid: '10000', songmid: [song.id], songtype: [0], uin: auth ? String(auth.uin) : '0', loginflag: auth ? 1 : 0, platform: '20' };
      if (filename) param.filename = [filename];
      const response = await json(API, { comm, req_0: { module: 'vkey.GetVkeyServer', method: 'CgiGetVkey', param } }, signal);
      if ((response.code != null && response.code !== 0) || (response.req_0?.code != null && response.req_0.code !== 0)) continue;
      const url = trustedMusicUrl(response.req_0?.data?.midurlinfo?.[0]?.purl);
      if (url) {
        const suffix = new URL(url).pathname.toLowerCase();
        const format = suffix.endsWith('.mp3') ? 'mp3' : suffix.endsWith('.m4a') ? 'm4a' : 'unknown';
        return { url, format, accountUsed: Boolean(auth) };
      }
    }
    return null;
  }

  async function lookup(request, { signal } = {}) {
    const songs = await search(request, { signal });
    if (!songs.length) return { status: 'not-found', songs: [] };
    if (!request.artist && new Set(songs.map(song => canonical(song.artist))).size > 1) return { status: 'needs-selection', songs };
    for (const song of songs.slice(0, 3)) {
      const playable = await resolve(song, { signal });
      if (playable) return { status: 'source-resolved', song, playable,
        versionVerified: false, chorusVerified: false };
    }
    return { status: 'source-unavailable', songs, reason: auth ? 'platform-did-not-provide-source' : 'no-anonymous-source-account-may-be-required' };
  }
  return { search, resolve, lookup };
}

export function summarizeMusicLookup(result) {
  return { status: result.status, ...(result.song ? { song: result.song } : { songs: result.songs ?? [] }),
    ...(result.reason ? { reason: result.reason } : {}), sourceUrlResolved: result.status === 'source-resolved',
    audioHeaderRecognized: result.probe?.audioHeaderRecognized === true,
    hasUsableSource: result.probe?.decodedAudioVerified === true,
    ...(result.playable ? { format: result.playable.format, accountUsed: result.playable.accountUsed } : {}),
    versionVerified: result.versionVerified === true, chorusVerified: result.chorusVerified === true,
    audioDownloaded: false, singingGenerated: false };
}
