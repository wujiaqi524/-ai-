import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const settingsFile = new URL('./voice-chat-settings.json', import.meta.url);
const defaults = { enabled: false, delivery: 'chat', maxChars: 120, timeoutMs: 120000 };
const deliveries = ['chat', 'playful', 'caring'];

export function readVoiceChatSettings(file = settingsFile) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return {
      enabled: value.enabled === true,
      delivery: deliveries.includes(value.delivery) ? value.delivery : defaults.delivery,
      maxChars: Number.isInteger(value.maxChars) && value.maxChars >= 1 && value.maxChars <= 120 ? value.maxChars : defaults.maxChars,
      timeoutMs: Number.isInteger(value.timeoutMs) && value.timeoutMs >= 1000 && value.timeoutMs <= 180000 ? value.timeoutMs : defaults.timeoutMs,
    };
  } catch { return { ...defaults }; }
}

export function saveVoiceChatSettings(patch, file = settingsFile) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.keys(patch).some(key => !Object.hasOwn(defaults, key))) throw new TypeError('语音设置包含不支持的字段');
  if (Object.hasOwn(patch, 'enabled') && typeof patch.enabled !== 'boolean') throw new TypeError('语音开关必须为布尔值');
  if (Object.hasOwn(patch, 'delivery') && !deliveries.includes(patch.delivery)) throw new TypeError('请选择有效的说话语气');
  if (Object.hasOwn(patch, 'maxChars') && (!Number.isInteger(patch.maxChars) || patch.maxChars < 1 || patch.maxChars > 120)) throw new RangeError('语音字数上限应为1～120');
  if (Object.hasOwn(patch, 'timeoutMs') && (!Number.isInteger(patch.timeoutMs) || patch.timeoutMs < 1000 || patch.timeoutMs > 180000)) throw new RangeError('语音超时应为1000～180000毫秒');
  const next = { ...readVoiceChatSettings(file), ...patch };
  const temporary = file instanceof URL ? new URL(file.href + '.' + randomUUID() + '.tmp') : file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
    renameSync(temporary, file);
    const saved = readVoiceChatSettings(file);
    if (Object.keys(next).some(key => saved[key] !== next[key])) throw new Error('语音设置保存后未能回读确认');
  } finally {
    try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return next;
}
