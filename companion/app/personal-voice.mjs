import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { readVoiceProfile } from './voice-profile.mjs';

export const PERSONAL_VOICE_VERSION = 'personal-voice-20261202a';
export function personalVoiceKey(scope) {
  if (typeof scope?.accountId !== 'string' || !scope.accountId.trim() || scope.accountId.length > 200
    || typeof scope.histKey !== 'string' || !/^qq:\d{5,15}$/u.test(scope.histKey)) throw Error('Invalid personal voice scope');
  return createHash('sha256').update(JSON.stringify([scope.accountId, scope.histKey])).digest('hex');
}
export function createPersonalVoices({ file = new URL('./personal-voices.json', import.meta.url), getProfile = readVoiceProfile, io = fs } = {}) {
  const load = () => {
    try {
      const data = JSON.parse(io.readFileSync(file, 'utf8'));
      if (data.schemaVersion !== 1 || !data.voices || typeof data.voices !== 'object' || Array.isArray(data.voices)
        || Object.keys(data.voices).length > 1000) throw Error('Invalid personal voices');
      for (const [key, value] of Object.entries(data.voices)) if (!/^[a-f0-9]{64}$/u.test(key) || !/^[A-Za-z0-9_-]{1,64}$/u.test(value?.id ?? '')
        || !Number.isSafeInteger(value.revision) || value.revision < 1 || value.revision > 999999) throw Error('Invalid personal voice entry');
      return data;
    } catch (error) { if (error.code === 'ENOENT') return { schemaVersion: 1, voices: {} }; throw error; }
  };
  function profile(scope) {
    const original = getProfile(), key = personalVoiceKey(scope), row = load().voices[key];
    if (!original || original.schemaVersion !== 2 || !Number.isSafeInteger(original.revision) || original.revision > 1_000_000_000) throw Error('Voice library unavailable');
    const entry = original.voices.find(item => item.id === (row?.id ?? original.voice.id) && item.enabled && item.technicalVerified);
    if (!entry) throw Error('Selected personal voice unavailable');
    return { ...original, personalScope: key, revision: original.revision * 1_000_000 + (row?.revision ?? 0),
      libraryRevision: original.revision, personalRevision: row?.revision ?? 0,
      voice: { id: entry.id, sha256: entry.sha256, label: entry.label } };
  }
  return { profile,
    select(scope, id, { expectedRevision, allowed = () => true } = {}) {
      if (!allowed()) throw Error('Personal voice permission changed');
      const before = profile(scope);
      if (before.revision !== expectedRevision) throw Error('音色已修改，请重新查看音色列表');
      const original = getProfile(), entry = original.voices.find(item => item.id === id && item.enabled && item.technicalVerified);
      if (!entry) throw Error('Voice unavailable');
      const data = load(), key = personalVoiceKey(scope), revision = (data.voices[key]?.revision ?? 0) + 1;
      // An explicit choice of today's default must be pinned too. Otherwise a
      // later global default change silently changes this person's chosen voice.
      if (before.voice.id === id && data.voices[key]?.id === id) return before;
      if (revision > 999999 || (!data.voices[key] && Object.keys(data.voices).length >= 1000)) throw Error('Personal voice limit');
      data.voices[key] = { id, revision, updatedAt: Date.now() };
      const temporary = file instanceof URL ? new URL(file.href + '.' + randomUUID() + '.tmp') : file + '.' + randomUUID() + '.tmp';
      try {
        io.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
        if (!allowed() || profile(scope).revision !== before.revision) throw Error('Personal voice changed before commit');
        io.renameSync(temporary, file);
        const saved = profile(scope);
        if (saved.voice.id !== id || saved.personalRevision !== revision) throw Error('Personal voice save unconfirmed');
        return saved;
      } finally { try { io.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    },
  };
}
export const personalVoices = createPersonalVoices();

// A failed personal readback is not permission to use a global default.
export function readPersonalVoiceProfile(scope, getProfile = personalVoices.profile) {
  try { personalVoiceKey(scope); return getProfile(scope) ?? null; } catch { return null; }
}

export function personalVoiceContext(scope, getProfile = personalVoices.profile) {
  if (!scope) return '';
  try {
    const profile = getProfile(scope);
    const selected = { label: profile.voice.label, personallySelected: profile.personalRevision > 0 };
    return '【本人当前音色，来自已读回的设置】\n' + JSON.stringify(selected)
      + '\n这是现在的选择，不是本轮新执行的动作。本人已保存选择时，不因这轮没有切换命令就说从未切换或仍是旧音色；过去一次失败也不能否定现在已保存的选择。生成和投递成功仍另看本轮回执。';
  } catch { return '【本人当前音色】本轮未能读到设置，不能断言切换成功或失败，不拿全局默认冒充本人选择。'; }
}
