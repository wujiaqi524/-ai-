// Deterministic spoken copy. Never summarizes, truncates or invents a response.
export const VOICE_TEXT_VERSION = 'voice-text-20261202b';
export const voiceTextNormalizationEnabled = () => process.env.NIMU_VOICE_TEXT_NORMALIZE !== '0';
export const VOICE_SPOKEN_POLICY = '这轮像当面接话，普通闲聊先用一两句接住当前意思，内容简单时一小句就够，不为凑长度加反问或重复解释。不先说“以下是”“首先其次”或播报处理流程。按完整意群组织句子，用逗号连接自然连续的短分句，不把每几个字都切成独立句，也不在词中间换行。语气跟着这句话的意思走，不为显得活泼硬加“嘿嘿、嘻嘻”、拖尾词或重复昵称；已经确认能听见后正常聊当前话题，不再反复试音。认真解释需要长内容、精确引用、代码、链接或表格时保留完整文字，不为发语音删关键条件。不要写舞台说明、SSML、emoji或表演指令，不额外补笑声、固定昵称或语气词。';
const digits = '零一二三四五六七八九';
const length = value => [...value].length;
const stage = '(?:微笑|轻笑|大笑|笑|笑着|叹气|轻声|低声|小声|压低声音|温柔地|开心地|停顿(?:一下|片刻|\\d+(?:\\.\\d+)?(?:秒|毫秒))?)';
const stagePrefix = new RegExp('^[（(]\\s*' + stage + '\\s*[）)]\\s*', 'u');
const stageAnywhere = new RegExp('[（(]\\s*' + stage + '\\s*[）)]', 'u');
const stageSuffix = new RegExp('([。！？!?])[（(]\\s*' + stage + '\\s*[）)]$', 'u');
const sentenceSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'sentence' });

function integerWords(value) {
  const str = value.replace(/^0+(?=\d)/u, '');
  if (str.length > 8) throw Error('number-too-complex');
  const small = n => {
    const units = ['', '十', '百', '千']; let out = '', zero = false;
    const chars = String(n);
    for (let i = 0; i < chars.length; i++) {
      const d = Number(chars[i]), place = chars.length - i - 1;
      if (d === 0) { if (out) zero = true; continue; }
      if (zero) { out += '零'; zero = false; }
      out += digits[d] + units[place];
    }
    return out || '零';
  };
  const n = Number(str), high = Math.floor(n / 10000), low = n % 10000;
  let out = high ? small(high) + '万' + (low ? (low < 1000 ? '零' : '') + small(low) : '') : small(low);
  if (out.startsWith('一十')) out = out.slice(1);
  return out;
}

function numberWords(raw) {
  const negative = raw.startsWith('-'), value = negative ? raw.slice(1) : raw;
  if (!/^\d{1,8}(?:\.\d{1,6})?$/u.test(value)) throw Error('number-too-complex');
  const [whole, decimal] = value.split('.');
  return (negative ? '负' : '') + integerWords(whole) + (decimal === undefined ? '' : '点' + [...decimal].map(d => digits[Number(d)]).join(''));
}

function normalizeNumbers(text) {
  // Invalid dates/times are not silently reinterpreted as something else.
  text = text.replace(/(?<![\dA-Za-z])((?:19|20)\d{2})(?:年(\d{1,2})月(\d{1,2})日|-(\d{2})-(\d{2})(?!\d))/gu,
    (_all, y, month, day, isoMonth, isoDay) => {
      const m = Number(month ?? isoMonth), d = Number(day ?? isoDay), date = new Date(Date.UTC(Number(y), m - 1, d));
      if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) throw Error('invalid-date');
      return [...y].map(n => digits[Number(n)]).join('') + '年' + integerWords(String(m)) + '月' + integerWords(String(d)) + '日';
    });
  text = text.replace(/(?<![\dA-Za-z:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])/gu, (_all, hour, minute, second) => {
    const h = Number(hour), m = Number(minute), s = second === undefined ? null : Number(second);
    if (h > 23 || m > 59 || (s !== null && s > 59)) throw Error('invalid-time');
    const minutes = m === 0 ? s === null ? '整' : '零分' : (m < 10 ? '零' : '') + integerWords(String(m)) + '分';
    return integerWords(String(h)) + '点' + minutes + (s === null ? '' : (s > 0 && s < 10 ? '零' : '') + integerWords(String(s)) + '秒');
  });
  text = text.replace(/(?<![\dA-Za-z.])(-?\d+(?:\.\d+)?)[%％]/gu,
    (_all, value) => (value.startsWith('-') ? '负' : '') + '百分之' + numberWords(value.replace(/^-/, '')));
  text = text.replace(/(-?)[¥￥](-?\d+(?:\.\d+)?)(?:元)?/gu, (_all, before, value) => {
    if (before && value.startsWith('-')) throw Error('ambiguous-number');
    return numberWords(before + value) + '元';
  });
  const units = { kg: '千克', km: '千米', cm: '厘米', mm: '毫米', mL: '毫升', 元: '元', 万元: '万元' };
  text = text.replace(/(?<![\dA-Za-z.])(-?\d+(?:\.\d+)?)[ \t]*(kg|km|cm|mm|mL|℃|°C|万元|元)(?![A-Za-z])/gu,
    (_all, value, unit) => ['℃', '°C'].includes(unit) ? '摄氏' + numberWords(value) + '度' : numberWords(value) + units[unit]);
  text = text.replace(/(?<![\dA-Za-z.])-(\d+(?:\.\d+)?)(?![\dA-Za-z.])/gu, (_all, value) => '负' + numberWords(value));
  return text;
}

export function prepareVoiceText(value, { maxChars = 120, exact = false, normalize = true, maxSentences = 3, maxSentenceChars = 70 } = {}) {
  const originalText = typeof value === 'string' ? value : '';
  const reject = reason => ({ eligible: false, reason, originalText, spokenText: '', version: VOICE_TEXT_VERSION });
  if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 120) return reject('invalid-limit');
  if (!originalText.trim()) return reject('empty');
  if (exact) return reject('exact-reading');
  if (length(originalText.trim()) > maxChars) return reject('too-long');
  // These cases need precision or visual structure; preserve the full text reply.
  if (/https?:\/\/|www\.|\[[^\]]*\]\(|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu.test(originalText)) return reject('link-or-address');
  // A colon is not always a clock. Do not turn a score, ratio, port or address
  // into a meeting time; preserve precision in the complete written reply.
  if (/(?:比分|比例|配比|赔率|长宽比|宽高比|端口|IPv6|冒号)/iu.test(originalText)
    && /\d\s*[:：]\s*\d/u.test(originalText)) return reject('ambiguous-numeric-context');
  if (/\b(?:[a-z0-9-]+\.)+(?:com|cn|org|net|io|dev|app|edu|gov)\b/iu.test(originalText)) return reject('link-or-address');
  if (/`|\[\[|<\/?[A-Za-z][^>]*>|\\(?:frac|sum|begin|sqrt)|\$[^$]+\$/u.test(originalText)) return reject('code-or-markup');
  if (/^\s*(?:\|.*\||\d+[.)、]\s|[-*•]\s)/mu.test(originalText)) return reject('structured-content');
  if (/\p{Extended_Pictographic}|[\^=<>\\{}]/u.test(originalText)) return reject('symbolic-content');
  if (/(?:验证码|身份证|银行卡|账号|单号|密码|邮编|工号|学号|编号|QQ号|端口)[^，。\n]{0,12}\d{4,}|\d{7,}|\d(?:\.\d+)?[eE][+-]?\d/u.test(originalText)) return reject('precise-identifier');
  const withoutDates = originalText.replace(/(?<!\d)(?:19|20)\d{2}-\d{2}-\d{2}(?!\d)/gu, '');
  if (/-?\d+(?:\.\d+)?\s*[-–—~～至到]\s*-?\d/u.test(withoutDates)) return reject('ambiguous-number-range');
  if (/[¥￥]/u.test(originalText) && /日元|円|JPY/iu.test(originalText)) return reject('ambiguous-currency');
  if (/¥/u.test(originalText) && !/人民币|CNY|RMB|元/iu.test(originalText)) return reject('ambiguous-currency');
  if (/[$€£]/u.test(originalText)) return reject('ambiguous-currency');
  let text = originalText.trim();
  if (normalize) {
    let ambiguousStage = false;
    const lines = text.replace(/\r\n?/gu, '\n').split('\n').map(line => {
      line = line.trim().replace(/^#{1,6}[ \t]+/u, '');
      if (stagePrefix.test(line)) {
        const next = line.replace(stagePrefix, '');
        if (/^(?:这个词|这个说法|的意思|表示|指的是|是指|是一个)/u.test(next)) ambiguousStage = true;
        line = next;
      }
      return line.replace(stageSuffix, '$1');
    });
    if (ambiguousStage) return reject('ambiguous-stage');
    text = lines.filter(Boolean).reduce((out, line) => out ? out + (/[。！？!?…]$/u.test(out) ? ' ' : '，') + line : line, '');
    text = text.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/gu, (_all, a, b) => a ?? b)
      .replace(/(?<![\w*])\*([^*\n]+)\*(?!\*)/gu, '$1')
      .replace(/[!！]{2,}/gu, '！').replace(/[?？]{2,}[!！]*/gu, '？')
      .replace(/\.{3,}|…+/gu, '……').replace(/[，,]{2,}/gu, '，').replace(/[ \t]{2,}/gu, ' ');
    try { text = normalizeNumbers(text); } catch (error) { return reject(error.message); }
  }
  if (stageAnywhere.test(text)) return reject('unresolved-stage');
  if (/[*_#+/%％]|\d{1,2}:\d|[¥￥]|\d{4}[-/]\d|\d\s*[-–—~～]\s*\d/u.test(text)) return reject('ambiguous-notation');
  if (/[-–—]/u.test(text.replace(/[A-Za-z]+(?:-[A-Za-z]+)+/gu, ''))) return reject('ambiguous-notation');
  if (!/[\p{L}\p{N}]/u.test(text)) return reject('no-spoken-content');
  if (normalize && /[\p{L}\p{N}]$/u.test(text) && length(text) < maxChars) text += '。';
  if (length(text) > maxChars) return reject('spoken-too-long');
  const sentences = [...sentenceSegmenter.segment(text)].map(s => s.segment.trim()).filter(Boolean);
  if (sentences.length > maxSentences) return reject('too-many-sentences');
  if (sentences.some(s => length(s) > maxSentenceChars)) return reject('long-sentence');
  return { eligible: true, originalText, spokenText: text, changed: text !== originalText,
    sentences, version: VOICE_TEXT_VERSION, exact };
}

export function requestsExactVoice(text) {
  const value = String(text ?? '').split(/\n【本条/u)[0].replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '');
  return /逐字(?:地)?(?:读|念|朗读|复述|说)|原样(?:读|朗读|念|说|复述)|一字不差|(?:不要|不许)改(?:动)?(?:文字|字|原文|内容|句子)|照着读|按原文|原文朗读/u.test(value);
}

export function voiceTextFallbackNotice(reason) {
  if (['link-or-address', 'code-or-markup', 'structured-content', 'symbolic-content'].includes(reason)) return '这段内容用文字更清楚，完整发给你。';
  if (reason === 'exact-reading') return '这次保留原文发文字，避免朗读时改动。';
  if (['too-long', 'spoken-too-long', 'too-many-sentences', 'long-sentence'].includes(reason)) return '这段内容比较长，先发完整文字，不截掉后面的意思。';
  if (['precise-identifier', 'ambiguous-numeric-context', 'ambiguous-number-range', 'ambiguous-currency', 'ambiguous-notation', 'invalid-date', 'invalid-time'].includes(reason)) return '这里的数字或格式需要准确，先发完整文字。';
  return '';
}
