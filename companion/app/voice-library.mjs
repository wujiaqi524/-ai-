import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { matchesReviewedVoice } from './voice-profile.mjs';

export const VOICE_LIBRARY_VERSION = 'voice-library-20261130a';
const defaultRoot = fileURLToPath(new URL('./', import.meta.url));
const idValid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(id);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function atomicJson(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp';
  let handle;
  try {
    handle = fs.openSync(temp, 'wx');
    fs.writeFileSync(handle, JSON.stringify(value, null, 2) + '\n');
    fs.fsyncSync(handle); fs.closeSync(handle); handle = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

export function createVoiceLibrary({ root = defaultRoot, profileFile = path.join(root, 'voice-profile.json'), writeJson = atomicJson } = {}) {
  const read = () => {
    const value = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
    if (value.schemaVersion !== 2 || value.mode !== 'selectable' || value.switchingEnabled !== true
      || !Number.isSafeInteger(value.revision) || value.revision < 1 || !Array.isArray(value.voices)
      || value.voices.length < 1 || value.voices.length > 20
      || new Set(value.voices.map(voice => voice.id)).size !== value.voices.length
      || !matchesReviewedVoice(value.voice, 'speech', value)) throw Error('音色配置无效，请检查后重试');
    return value;
  };
  function voiceBytes(entry) {
    if (!idValid(entry?.id) || !/^[a-f0-9]{64}$/u.test(entry.sha256)) throw Error('音色身份无效');
    const directory = fs.realpathSync(path.join(root, 'voice-engine/breeze/voices'));
    const file = fs.realpathSync(path.join(directory, entry.id + '.breeze'));
    if (path.dirname(file) !== directory || fs.statSync(file).size > 5 * 1024 * 1024) throw Error('音色文件位置无效');
    const bytes = fs.readFileSync(file);
    if (bytes.subarray(0, 4).toString() !== 'BRZV' || digest(bytes) !== entry.sha256) throw Error('音色文件已变化或不可用');
    return bytes;
  }
  function sample(entry) {
    if (typeof entry?.sample !== 'string' || path.isAbsolute(entry.sample) || entry.sample.includes('\\')) throw Error('试听未就绪');
    const file = fs.realpathSync(path.resolve(root, entry.sample));
    const allowed = ['output', 'references'].some(name => {
      const base = fs.realpathSync(path.join(root, 'voice-engine/breeze', name));
      const relative = path.relative(base, file);
      return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
    });
    if (!allowed || path.extname(file).toLowerCase() !== '.wav' || fs.statSync(file).size > 5 * 1024 * 1024) throw Error('试听文件位置无效');
    const bytes = fs.readFileSync(file);
    if (bytes.subarray(0, 4).toString() !== 'RIFF' || bytes.subarray(8, 12).toString() !== 'WAVE'
      || !entry.sampleSha256 || digest(bytes) !== entry.sampleSha256) throw Error('试听文件无效或已变化');
    return bytes;
  }
  function list() {
    const profile = read();
    return { version: VOICE_LIBRARY_VERSION, revision: profile.revision, currentId: profile.voice.id, scope: 'shared-bot-voice',
      voices: profile.voices.map(entry => {
        let available = entry.enabled === true && entry.technicalVerified === true, previewAvailable = false;
        try { voiceBytes(entry); } catch { available = false; }
        try { sample(entry); previewAvailable = true; } catch {}
        return { id: entry.id, label: entry.label, description: entry.description, available, previewAvailable,
          listeningReview: entry.listeningReview, timbreReview: entry.timbreReview ?? 'pending', selected: entry.id === profile.voice.id };
      }) };
  }
  return {
    list,
    sample(id) {
      if (!idValid(id)) throw Error('音色不存在');
      const entry = read().voices.find(voice => voice.id === id);
      if (!entry) throw Error('音色不存在');
      return sample(entry);
    },
    async select({ id, expectedRevision }, withIdleChange) {
      if (!idValid(id) || !Number.isSafeInteger(expectedRevision) || typeof withIdleChange !== 'function') throw Error('请选择有效音色并刷新页面');
      return withIdleChange(() => {
        const profile = read();
        if (profile.revision !== expectedRevision) throw Error('音色已在其他页面修改，请刷新后重试');
        const entry = profile.voices.find(voice => voice.id === id);
        if (!entry || !entry.enabled || !entry.technicalVerified) throw Error('此音色尚未就绪');
        voiceBytes(entry);
        if (id === profile.voice.id) return list();
        const next = { ...profile, revision: profile.revision + 1,
          voice: { id: entry.id, sha256: entry.sha256, label: entry.label },
          activeAuthorization: { type: 'owner-selection', at: new Date().toISOString() } };
        writeJson(profileFile, next);
        const saved = read();
        if (saved.voice.id !== id || saved.revision !== next.revision) throw Error('音色保存后核对失败');
        return list();
      });
    },
  };
}
export const voiceLibrary = createVoiceLibrary();
