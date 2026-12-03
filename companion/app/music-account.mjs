// QQ Music credentials stay in a local ignored file. Never serialize auth into diagnostics.
import { readFileSync } from 'node:fs';

export const QQ_MUSIC_ACCOUNT_FILE = new URL('./voice-engine/singing/private/qqmusic-account.json', import.meta.url);
const allowedCookies = new Set(['uin', 'qqmusic_uin', 'loginuin', 'qqmusic_key', 'qm_keyst', 'tmeLoginType']);

export function parseQqMusicCookies(cookies, { now = Date.now() } = {}) {
  if (!Array.isArray(cookies)) throw new TypeError('QQ Music browser cookies must be an array');
  const accepted = new Map();
  for (const item of cookies) {
    if (!item || !allowedCookies.has(item.name) || typeof item.value !== 'string' || /[\r\n;]/u.test(item.value)) continue;
    const domain = String(item.domain ?? '').replace(/^\./u, '').toLowerCase();
    if (domain !== 'y.qq.com' && domain !== 'qq.com') continue;
    if (Number(item.expires) > 0 && Number(item.expires) * 1000 <= now) continue;
    accepted.set(item.name, item.value);
  }
  const rawUin = accepted.get('qqmusic_uin') || accepted.get('uin') || accepted.get('loginuin') || '';
  const uin = rawUin.replace(/^o0*/u, '');
  const key = accepted.get('qqmusic_key') || accepted.get('qm_keyst');
  if (!/^\d{1,20}$/u.test(uin) || !key) return null;
  return { uin, key, cookie: [...accepted].map(([name, value]) => `${name}=${value}`).join('; ') };
}

export function readQqMusicAccount(file = QQ_MUSIC_ACCOUNT_FILE) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return parseQqMusicCookies(data.cookies);
  } catch { return null; }
}

export function qqMusicAccountStatus(file = QQ_MUSIC_ACCOUNT_FILE) {
  return { provider: 'qqmusic', localLoginConfigured: readQqMusicAccount(file) !== null,
    membership: 'user-reported-active', platformEntitlementVerified: false };
}
