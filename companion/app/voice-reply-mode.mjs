import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { typedUserText } from './conversation-input.mjs';

export const CONTINUOUS_VOICE_VERSION = 'continuous-voice-20261203b';
const defaultFile = new URL('./voice-reply-modes.json', import.meta.url);
const empty = () => ({ schemaVersion: 1, modes: {} });
const modeKey = ({ accountId, histKey } = {}) => {
  if (typeof accountId !== 'string' || !accountId || accountId.length > 200 || !/^qq:\d+$/u.test(histKey)) throw new TypeError('Invalid private voice scope');
  return createHash('sha256').update(JSON.stringify([accountId, histKey])).digest('hex');
};

// Direct controls only. Spoken controls use the narrower current-message gate below.
export function voiceModeDirective(value) {
  const text = String(value ?? '').split(/\n【本条/u)[0]
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"|'[^'\n]*'/gu, '');
  let mode = null, override = null, bareVoiceMode = false, beforeBareMode = null;
  for (let clause of text.split('\n').filter(line => !/^\s*(?:>|引用|原话|他说|她说|朋友说|别人说|如果|假如|假设|比如|例如|要是)/u.test(line)).join('\n').split(/[\n，,。；;！!]/u)) {
    clause = clause.trim();
    if (!clause || /^(?:>|引用|原话|他说|她说|朋友说|别人说|如果|假如|假设|比如|例如|要是)/u.test(clause)
      || /怎么|如何|教程|代码|接口|功能|是否|有没有|是什么意思|会不会/u.test(clause)) continue;
    clause = clause.replace(/^(?:(?:那就|那|好的|好|我们|咱们|咱俩|请你|请|你就|你|就)\s*)+/u, '')
      .replace(/^(?:我想(?:跟你|和你)?|能不能|可不可以|可以)(?:我们|咱们)?\s*/u, '')
      .replace(/(?:吗|嘛)[？?\s]*$/u, '')
      .replace(/打字/gu, '文字').replace(/文字聊天/gu, '文字聊');
    if (/^(?:(?:改用|改成|换成|切换成|切换到|切到|换|用)\s*)?语音(?:一起|跟我|和我)?聊(?:天)?(?:吧|呗|呀|啊|好吗|可以吗|了|🈶|[？?\s])*$/u.test(clause)) {
      mode = 'voice'; override = 'voice'; bareVoiceMode = false; continue;
    }
    // Bare requests enable the durable mode. Counted/scoped requests below
    // remain one-shot; never strip their quantity or temporary scope first.
    if (/^(?:给我|帮我)?发(?:给我)?语音(?:吧|呗|呀|啊|哦|啦|就好|就行|了|[？?\s])*$/u.test(clause)) {
      if (!bareVoiceMode) beforeBareMode = mode;
      bareVoiceMode = true;
      mode = 'voice'; override = 'voice'; continue;
    }
    if (bareVoiceMode && /^(?:(?:就|只)(?:发|回|要)?(?:给我)?|(?:这次|这条)(?:就|只)?(?:发|回|要)?)?(?:一(?:条|段|句)|条|段|句)(?:就好|就行|好了|吧|了|[？?\s])*$/u.test(clause)) {
      mode = beforeBareMode; override = 'voice'; bareVoiceMode = false; continue;
    }
    if (/^(?:这次|这句|这条|本次|本轮|这一句|这一条|暂时|先)(?:就|只|请)?(?:用|发|回)?文字(?:回复(?:我)?|回我|回答(?:我)?|聊)?(?:吧|呗|呀|啊|就好|就行|好了|了|[？?\s])*$/u.test(clause)
      || /^(?:这次|这句|这条|本次|本轮|暂时|先)(?:先)?(?:(?:不要|不用|别)(?:用|发)?语音(?:回复(?:我)?|回我)?|不方便听(?:语音)?)(?:吧|了|[？?\s])*$/u.test(clause)) {
      override = 'text'; continue;
    }
    if (/^(?:(?:(?:改回|改用|改|换|切回|切到|切换到|切换成|还是)(?:成|为|用)?|只(?:用|发|回)?|用|发|回)?文字(?:回复(?:我)?|回我|回答(?:我)?|聊)?|(?:关闭|停用|停止|退出|关掉|取消)(?:连续)?语音(?:模式|回复|聊天)?|(?:我现在|现在|我)?不方便听(?:语音|你的声音)?|(?:不要|不用|别)(?:再|一直)?(?:用|发)?语音(?:回复(?:我)?|回我|回答(?:我)?|聊天|聊)?)(?:吧|呗|呀|啊|就好|就行|好了|了|[？?\s])*$/u.test(clause)) {
      mode = 'text'; override = 'text'; bareVoiceMode = false; continue;
    }
    if (/^(?:(?:接下来|以后|之后|从现在起|后面|一直)(?:我们|咱们)?(?:都|就|一直|先)?(?:用|发)?语音(?:(?:跟我|和我)?(?:聊|说|回|回复|回答)(?:天|我)?)?|(?:开启|打开|启用|切换到|改成|改用)(?:连续语音(?:模式)?|语音模式))(?:吧|就好|就行|好吗|可以吗|了|[？?\s])*$/u.test(clause)) {
      mode = 'voice'; override = 'voice'; bareVoiceMode = false; continue;
    }
    if (/^(?:算了|不用了|取消|停止|停下|别回上条|不用回上条)(?:吧|了|[？?\s])*$/u.test(clause)) {
      if (bareVoiceMode) { mode = beforeBareMode; bareVoiceMode = false; }
      override = 'text'; continue;
    }
    // A later explicit one-shot request can override an earlier text choice,
    // while leaving the durable mode untouched.
    if (/^(?:这次|这句|这条|本次|本轮|这一句|这一条)?(?:就|只)?(?:用语音(?:(?:跟我|和我)?(?:说|回|聊|回复|回答)(?:我|一句)?)?|语音(?:回复(?:我)?|回我|跟我说|说句话)|(?:发|来|回)(?:给我)?(?:一(?:条|段|句)|条|段|个|一下)?语音)(?:吧|就好|就行|了|[？?\s])*$/u.test(clause)) {
      override = 'voice';
      if (bareVoiceMode && /^(?:这次|这句|这条|本次|本轮|这一句|这一条)|(?:一(?:条|段|句)|条|段|个|一下)语音/u.test(clause)) {
        mode = beforeBareMode; bareVoiceMode = false;
      }
    }
  }
  return { mode, override };
}

// This is a reversible reply-mode control, never a route to voice selection,
// permissions or general persistent preferences. ASR provides no calibrated
// confidence score; require one fully transcribed part and explicit clauses.
export function spokenVoiceModeControl(message, { hasImages = false, hasQuote = false } = {}) {
  if (message?.role !== 'user' || message.authorizationRevoked || typedUserText(message) || hasImages || hasQuote
      || message.audio?.overflow || message.audio?.parts?.length !== 1) return null;
  const part = message.audio.parts[0];
  if (part.status !== 'transcribed' || part.inputQuality !== 'not-assessed' || typeof part.text !== 'string'
      || !part.text.trim() || part.text.length > 16000 || /[“”‘’「」『』`"'<>]/u.test(part.text)) return null;
  const text = part.text.trim(), clauses = text.split(/[\n，,。；;！!？?]/u).map(s => s.trim()).filter(Boolean);
  if (!clauses.length || clauses.length > 4 || clauses.some(clause => !voiceModeDirective(clause).mode)) return null;
  return voiceModeDirective(text).mode ? text : null;
}

export function createVoiceReplyModes({ file = defaultFile, io = fs, now = Date.now } = {}) {
  function load() {
    try {
      const data = JSON.parse(io.readFileSync(file, 'utf8'));
      if (!data || data.schemaVersion !== 1 || !data.modes || typeof data.modes !== 'object' || Array.isArray(data.modes)
        || Object.keys(data.modes).length > 1000) throw Error('Invalid modes');
      for (const [key, row] of Object.entries(data.modes)) {
        if (!/^[a-f0-9]{64}$/u.test(key) || !row || !['text', 'voice'].includes(row.mode)
          || !Number.isSafeInteger(row.revision) || row.revision < 1 || !Number.isSafeInteger(row.updatedAt) || row.updatedAt < 0) throw Error('Invalid mode entry');
      }
      return { ready: true, data };
    } catch (error) {
      return error.code === 'ENOENT' ? { ready: true, data: empty() } : { ready: false, data: empty() };
    }
  }
  function get(scope) {
    const key = modeKey(scope), loaded = load();
    const row = loaded.data.modes[key];
    return { ready: loaded.ready, mode: loaded.ready ? row?.mode ?? 'text' : 'text', revision: loaded.ready ? row?.revision ?? 0 : null };
  }
  function set(scope, mode) {
    if (!['text', 'voice'].includes(mode)) throw new TypeError('Invalid voice reply mode');
    const key = modeKey(scope), loaded = load();
    if (!loaded.ready) throw Error('Voice mode settings unreadable; preserved');
    const previous = loaded.data.modes[key];
    if (previous?.mode === mode) return get(scope);
    if (!previous && Object.keys(loaded.data.modes).length >= 1000) throw Error('Voice mode limit reached');
    loaded.data.modes[key] = { mode, revision: (previous?.revision ?? 0) + 1, updatedAt: now() };
    const temporary = file instanceof URL ? new URL(file.href + '.' + randomUUID() + '.tmp') : file + '.' + randomUUID() + '.tmp';
    try {
      io.writeFileSync(temporary, JSON.stringify(loaded.data, null, 2) + '\n', { flag: 'wx' });
      io.renameSync(temporary, file);
      const saved = get(scope);
      if (!saved.ready || saved.mode !== mode || saved.revision !== loaded.data.modes[key].revision) throw Error('Voice mode save unconfirmed');
      return saved;
    } finally {
      try { io.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  function apply(scope, controlText, { canEnable = true } = {}) {
    const directive = voiceModeDirective(controlText), previous = get(scope);
    if (!directive.mode) return { ...previous, changed: false, note: previous.ready ? '' : '个人语音设置暂时无法读取，本轮使用文字，不声称已修改设置。' };
    if (directive.mode === 'voice' && !canEnable) return { ...previous, changed: false, blocked: true,
      note: '本次没有开启连续语音：当前语音输出能力或权限不可用。用文字如实说明，不承诺稍后补发。' };
    try {
      const saved = set(scope, directive.mode);
      return { ...saved, changed: previous.mode !== saved.mode,
        note: saved.mode === 'voice' ? '本人连续语音模式已保存；后续适合朗读的短回复尝试语音，失败保留文字。不把设置保存说成语音已发送。'
          : '本人文字回复模式已保存；本轮使用文字，不影响识音或其他朋友。' };
    } catch {
      return { ...previous, changed: false, failed: true,
        note: '本次语音模式保存未确认，本轮使用文字；明确说明设置未确认保存，不声称已经永久切换。' };
    }
  }
  return { get, set, apply,
    matches(scope, snapshot) { const current = get(scope); return current.ready && snapshot?.ready && current.revision === snapshot.revision && current.mode === snapshot.mode; },
    status() { const loaded = load(); return { version: CONTINUOUS_VOICE_VERSION, ready: loaded.ready,
      scope: 'bot-account-and-private-peer', defaultMode: 'text', typedControlsOnly: false,
      spokenModeControls: true, singleAudioPartOnly: true, persistsAcrossRestart: true,
      bareVoiceRequest: 'continuous', countedVoiceRequest: 'single-turn',
      configuredScopes: Object.keys(loaded.data.modes).length, realInteractionVerified: false }; },
  };
}

export const voiceReplyModes = createVoiceReplyModes();
