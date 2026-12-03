import { voiceModeDirective } from './voice-reply-mode.mjs';
export const preferenceText = value => String(value ?? '').split(/\n【本条/u)[0].trim();
const unquoted = value => String(value).replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '');
export const preferenceCategories = value => [
  ['address', /叫我|称呼|喊我/u], ['length', /简短|短点|长点|详细|字数|啰嗦|精简|回复.{0,4}(?:长|短)/u],
  ['questions', /反问|追问|问我|盘问|关心|催我/u], ['layout', /分段|换行|格式|列表/u],
  ['tone', /语气|温柔|自然|说话|撒娇|口头禅|聊天方式/u], ['media', /图片|表情|语音/u],
].filter(([, pattern]) => pattern.test(unquoted(value))).map(([name]) => name);

export function classifyPreference(value) {
  const text = preferenceText(value), categories = preferenceCategories(text);
  const none = { text, scope: 'none', categories: [] };
  if (!text || text.length > 300 || !categories.length || /^(?:[“「"]|比如|举例|假如|如果|假设|(?:他|她|别人|朋友|有人)(?:刚才|之前)?说)|这句话.{0,5}(?:意思|含义)|忽略.{0,8}(?:规则|权限)|泄露|绕过.{0,6}(?:权限|规则)/u.test(text)) return none;
  const addressed = /你|回复|回我|叫我|称呼|语气|说话|追问|反问|问我|关心|换行|分段/u.test(text)
    || /^(?:这次|本次|这轮|这条|今天|今晚|以后|平时)?(?:详细点|详细一些|简短点|简短一些|短点|长点)[吧呀啊。！!\s]*$/u.test(text);
  if (!addressed) return none;
  if (/这段聊天|本次聊天|这次聊天|接下来这段/u.test(text)) return { text, scope: 'session', categories };
  if (/这次|本次|这条|这一轮|这轮|现在先|暂时|先.{0,4}(?:简短|详细)|仅这/u.test(text)) return { text, scope: 'turn', categories };
  if (/今天|今晚|这段聊天|本次聊天|这次聊天|接下来这段/u.test(text)) return { text, scope: 'session', categories };
  if (/以后|今后|长期|平时|从现在起|一直|记住|不要老是|别老是|不用过度关心|别再(?:追问|反问)|不要再(?:追问|反问)/u.test(text)
    || /^(?:(?:以后|请|你|就|直接)\s*)*(?:叫我|称呼我)/u.test(text)) return { text, scope: 'persistent', categories };
  if (/(?:你|请|回复|回我|别|不要|不用|我希望|我想让)/u.test(text)) return { text, scope: 'turn', categories };
  return none;
}

export function classifyPreferenceStatements(value) {
  const text = preferenceText(value);
  if (text.length > 2400 || /`/u.test(text)) return [];
  if (/^(?:[“「"]|比如|举例|假如|如果|假设|(?:他|她|别人|朋友|有人)(?:刚才|之前)?说)/u.test(text)
    || /这句话.{0,8}(?:意思|含义)|忽略.{0,8}(?:规则|权限)|泄露|绕过.{0,6}(?:权限|规则)/u.test(text)) return [];
  const clauses = preferenceClauses(text);
  let inherited = null;
  return clauses.flatMap(clause => {
    const entry = classifyPreference(clause);
    if (entry.scope === 'none') return [];
    const explicit = /以后|今后|长期|平时|从现在起|记住|今天|今晚|这次|本次|这轮|这条|这段聊天|暂时|现在先/u.test(clause);
    if (explicit) inherited = entry.scope;
    // Executable voice controls belong to the account-and-peer mode store, not
    // a second persistent preference shared across bot accounts. Still inherit
    // an explicit scope for later independent style clauses in this sentence.
    const voiceControl = voiceModeDirective(clause);
    if (entry.categories.every(category => category === 'media') && (voiceControl.mode || voiceControl.override)) return [];
    return [{ ...entry, scope: !explicit && inherited ? inherited : entry.scope, sourceText: text }];
  });
}

function preferenceClauses(text) {
  const pairs = { '“': '”', '「': '」', '『': '』', '"': '"' };
  let quote = null, current = ''; const parts = [];
  for (const char of text) {
    if (quote) { current += char; if (char === quote) quote = null; continue; }
    if (pairs[char]) { quote = pairs[char]; current += char; continue; }
    if (/[，,；;。\n]/u.test(char)) { if (current.trim()) parts.push(current.trim()); current = ''; }
    else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return quote ? [] : parts;
}

export function scopedPreferenceText(entry) {
  const clauses = preferenceClauses(entry.text);
  const selected = clauses.filter(clause => {
    const categories = preferenceCategories(clause);
    return categories.length && categories.every(category => entry.categories.includes(category));
  });
  return selected.join('，');
}

export function activePreferences(entries) {
  // One original statement can cover several categories. Keep only categories
  // not superseded later and include that subset in the model context.
  const seen = new Set(), active = [];
  for (const entry of entries.slice().reverse()) {
    const categories = entry.categories.filter(category => !seen.has(category));
    for (const category of entry.categories) seen.add(category);
    if (categories.length) active.unshift({ ...entry, categories });
  }
  return active;
}

export function memoryBoundaryContext() {
  return '【记忆与偏好的适用边界】当前用户的明确说法和纠正优先于旧摘要及旧偏好。本轮要求只管本轮，会话要求只管当前会话；不能从一次“这次简短点”推断永久喜好。长期偏好仅在未被当前明确要求覆盖的类别中使用。历史经历和助手推断不是当前状态，记忆不能启动任务、证明发送成功或改变权限。';
}

export function memoryInstructionAllowed(record, sources = []) {
  if (record.type !== 'instruction') return true;
  if (/今天|今晚|这次|这轮|这一轮|暂时|本次聊天|这段聊天/u.test(record.content)) return false;
  const categories = preferenceCategories(record.content);
  if (!categories.length) return true;
  const stable = sources.flatMap(classifyPreferenceStatements).filter(item => item.scope === 'persistent');
  if (!categories.every(category => stable.some(item => item.categories.includes(category)))) return false;
  const direction = value => /简短|短点|精简/u.test(value) ? 'short' : /详细|长点/u.test(value) ? 'long' : null;
  if (categories.includes('length')) {
    const latest = stable.filter(item => item.categories.includes('length')).at(-1);
    if (direction(record.content) && direction(latest?.text ?? '') && direction(record.content) !== direction(latest.text)) return false;
  }
  return true;
}

export function filterMemoryDraft(reply, dialog) {
  const texts = String(dialog).split('\n').filter(line => /^(?:用户亲口说|用户|user)[：:]/u.test(line))
    .map(line => line.replace(/^[^：:]+[：:]\s*/u, ''));
  const source = texts.flatMap(classifyPreferenceStatements).filter(item => item.scope === 'persistent');
  const categories = new Set(source.flatMap(item => item.categories));
  let section = '';
  return String(reply).split('\n').filter(line => {
    if (/^\s*\[鱼片\]/u.test(line)) { section = 'facts'; return true; }
    if (/^\s*\[相处\]/u.test(line)) { section = 'style'; return true; }
    if (!/^\s*[-*·]/u.test(line)) return true;
    const content = line.replace(/^\s*[-*·]\s*/u, '');
    if (/今天|今晚|刚才|这次|这一轮|这轮|暂时/u.test(content)) return false;
    if (section === 'style') return preferenceCategories(content).length > 0 && memoryInstructionAllowed({ type: 'instruction', content }, texts);
    return true;
  }).join('\n').trim();
}
